import { expect, test } from "vitest";
import { Simulation } from "../../src/emulator/simulation.ts";
import type { Spec } from "../../src/circuit/board.ts";
import { bench, build, print, runFor } from "./help.ts";

const pwm = (pin: number, divider: number, wrap: number, level: number) => `
  #include "pico/stdlib.h"
  #include "hardware/pwm.h"
  int main(void) {
      gpio_set_function(${pin}, GPIO_FUNC_PWM);
      uint slice = pwm_gpio_to_slice_num(${pin});
      pwm_set_clkdiv(slice, ${divider});
      pwm_set_wrap(slice, ${wrap});
      pwm_set_gpio_level(${pin}, ${level});
      pwm_set_enabled(slice, true);
      while (true) tight_loop_contents();
  }`;

test("a buzzer sounds at the frequency that the pin makes, and stops with it", () => {
  const sim = new Simulation(bench([[{ kind: "piezo" }, ["a40", "a43"]]], [["GP15", "e40"], ["GND", "e43"]]));
  // 24 MHz / 24 / 1000 = 1 kHz.
  sim.load(build(pwm(15, 24, 999, 500)));
  runFor(sim, 40);
  expect(sim.readings().values.piezo1).toBe(1000);
  sim.load(null);
  runFor(sim, 40);
  expect(sim.readings().values.piezo1).toBe(0);
});

test("a servo goes to the angle that its pulses give, at its rated speed", () => {
  const sim = new Simulation(bench([[{ kind: "servo" }, ["a40", "a41", "a42"]]], [["GND", "b40"], ["VBUS", "b41"], ["GP15", "b42"]]));
  expect(sim.readings().values.servo1).toBe(90);
  // Pulses of 2.4 ms every 20 ms: the end of its travel, 90 degrees away.
  sim.load(build(pwm(15, 24, 19999, 2400)));
  let started = 0;
  let arrived = 0;
  let ms = 0;
  runFor(sim, 260, () => {
    ms++;
    const angle = sim.readings().values.servo1;
    if (!started && angle > 91) started = ms;
    if (!arrived && angle > 179) arrived = ms;
  });
  // 60 degrees in a tenth of a second.
  expect(arrived - started).toBeGreaterThan(125);
  expect(arrived - started).toBeLessThan(160);
});

test("a motor on a MOSFET spins up and coasts down, and without a diode it makes a spike", () => {
  const parts = (diode: boolean): [Spec, string[]][] => [
    [{ kind: "mosfet" }, ["a40", "a41", "a42"]],
    [{ kind: "motor" }, ["a45", "a46"]],
    ...(diode ? [[{ kind: "diode", model: "1N4007" }, ["c46", "c45"]] as [Spec, string[]]] : []),
  ];
  const wires: [string, string][] = [["GP15", "b40"], ["b41", "b46"], ["GND", "b42"], ["VBUS", "b45"]];
  const code = `
    #include "pico/stdlib.h"
    int main(void) {
        gpio_init(15);
        gpio_set_dir(15, GPIO_OUT);
        gpio_put(15, 1);
        sleep_ms(300);
        gpio_put(15, 0);
        while (true) tight_loop_contents();
    }`;
  const run = (diode: boolean) => {
    const sim = new Simulation(bench(parts(diode), wires, { "scope.1": "q1 drain" }));
    sim.load(build(code));
    runFor(sim, 290);
    const spinning = sim.readings().values.motor1;
    runFor(sim, 30);
    const { measures } = sim.lookScope({ secondsPerDivision: 0.005, source: 1, rising: true, level: 2, mode: "auto", running: true });
    const coasting = sim.readings().values.motor1;
    runFor(sim, 200);
    return { spinning, coasting, slower: sim.readings().values.motor1, peak: measures[0]!.high };
  };
  const bare = run(false);
  expect(bare.spinning).toBeGreaterThan(50);
  expect(bare.coasting).toBeGreaterThan(0.8 * bare.spinning);
  expect(bare.slower).toBeLessThan(bare.coasting);
  expect(bare.slower).toBeGreaterThan(0);
  expect(bare.peak).toBeGreaterThan(50);
  expect(run(true).peak).toBeLessThan(7);
});

test("a loose input reads noise, and one with a pull-down does not", () => {
  const code = (pull: string) => `
    #include <stdio.h>
    #include "pico/stdlib.h"
    #include "hardware/adc.h"
    int main(void) {
        stdio_init_all();
        gpio_init(14);
        ${pull}(14);
        adc_init();
        adc_gpio_init(26);
        adc_select_input(0);
        int changes = 0, low = 4096, high = 0;
        bool was = gpio_get(14);
        for (int i = 0; i < 100; i++) {
            bool now = gpio_get(14);
            changes += now != was;
            was = now;
            int volts = adc_read();
            if (volts < low) low = volts;
            if (volts > high) high = volts;
            sleep_ms(1);
        }
        printf("%d %d\\n", changes, high - low);
        while (true) tight_loop_contents();
    }`;
  // The mains goes up and down 50 times a second: ten changes in 100 ms, and some more from hiss.
  const [changes, swing] = print(new Simulation(bench([])), code("gpio_disable_pulls"), 130).trim().split(" ").map(Number);
  expect(changes).toBeGreaterThanOrEqual(8);
  expect(swing).toBeGreaterThan(3000);
  const grounded = bench([], [["GP26", "GND"]]);
  expect(print(new Simulation(grounded), code("gpio_pull_down"), 130)).toBe("0 0\n");
});

test("5 V on a pin destroys that pin only, and a new Pico has it back", () => {
  const board = bench([], [["VBUS", "GP14"], ["GP13", "3V3"]]);
  const code = `
    #include <stdio.h>
    #include "pico/stdlib.h"
    int main(void) { stdio_init_all(); gpio_init(14); gpio_init(13); while (true) { printf("%d%d\\n", gpio_get(14), gpio_get(13)); sleep_ms(20); } }`;
  const sim = new Simulation(board);
  const damage: { id: string; pin?: number; why: string }[] = [];
  sim.onDamage = (event) => damage.push(event);
  const lines = print(sim, code, 100).trim().split("\n");
  expect(damage).toEqual([{ id: "pico", pin: 14, why: expect.stringMatching(/^Pin GP14 of the Pico got more than 3\.3 V/) }]);
  expect(lines[0]).toBe("11");
  // The wire still brings 5 V, but nothing behind the pin works. Taken away, the leak holds the pin down.
  sim.setBoard({ ...board, wires: board.wires.slice(1) });
  let serial = "";
  sim.onSerial = (byte) => void (serial += String.fromCharCode(byte));
  runFor(sim, 50);
  expect(serial.trim().split("\r\n").pop()).toBe("01");
});
