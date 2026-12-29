import { beforeAll, describe, expect, test } from "vitest";
import { addPart, addWire, emptyBoard, findHole, type Board, type Hole } from "../../src/circuit/board.ts";
import { Simulation } from "../../src/emulator/simulation.ts";
import { EXAMPLE } from "../../src/worker/example.ts";
import { buildFirmware, type Toolchain } from "../../src/toolchain/build.ts";
import { loadToolchain } from "../../src/toolchain/node.ts";

let tc: Toolchain;
beforeAll(() => void (tc = loadToolchain()));

function build(code: string) {
  const { ok, image, messages } = buildFirmware(tc, { "main.c": code });
  expect(ok, messages).toBe(true);
  return image;
}

const wire = (board: Board, from: string, to: Hole) => addWire(board, "red", [findHole(board, from), to]);

/** `pin` through 330 ohm and a red LED to ground. */
function ledBoard(pin: string): Board {
  let board = addPart(emptyBoard(), { kind: "resistor", ohms: 330 }, ["e25", "e29"]);
  board = addPart(board, { kind: "led", color: "red" }, ["c29", "c30"]);
  return wire(wire(board, pin, "a25"), "GND", "a30");
}

function runFor(sim: Simulation, ms: number, each: () => void = () => {}) {
  for (let i = 0; i < ms; i++) {
    sim.step();
    each();
  }
}

test("the blink example blinks an LED that is wired to GP15, through the solver", () => {
  const sim = new Simulation(ledBoard("GP15"));
  let serial = "";
  sim.onSerial = (byte) => void (serial += String.fromCharCode(byte));
  sim.load(build(EXAMPLE));
  const lit: boolean[] = [];
  let peak = 0;
  let onboard = 0;
  runFor(sim, 2200, () => {
    const { led1, pico } = sim.readings().leds;
    peak = Math.max(peak, led1);
    lit.push(led1 > 0.002);
    onboard = Math.max(onboard, pico);
  });
  const changes = lit.filter((now, i) => i > 0 && now !== lit[i - 1]).length;
  expect(changes).toBe(5);
  expect(peak).toBeGreaterThan(0.004);
  expect(peak).toBeLessThan(0.005);
  expect(onboard).toBeGreaterThan(0.002);
  expect(sim.readings().faults).toEqual([]);
  expect(serial).toBe("on\r\noff\r\non\r\noff\r\non\r\n");

  sim.load(null);
  runFor(sim, 500);
  expect(sim.readings().leds.led1).toBeLessThan(1e-6);
  expect(sim.settled).toBe(true);
});

test("firmware reads a button, bounces included, and the console goes both ways", () => {
  const image = build(`
    #include <stdio.h>
    #include "pico/stdlib.h"
    int main(void) {
        stdio_init_all();
        gpio_init(14);
        gpio_pull_up(14);
        bool was = true;
        int falls = 0;
        while (true) {
            bool now = gpio_get(14);
            if (was && !now) falls++;
            was = now;
            int c = getchar_timeout_us(0);
            if (c == '?') printf("%d %d\\n", now, falls);
            else if (c >= 0) putchar(c);
        }
    }`);
  const run = () => {
    let board = addPart(emptyBoard(), { kind: "button" }, ["e40", "f40", "e42", "f42"]);
    board = wire(wire(board, "GP14", "a40"), "GND", "j42");
    const sim = new Simulation(board);
    let serial = "";
    sim.onSerial = (byte) => void (serial += String.fromCharCode(byte));
    sim.load(image);
    runFor(sim, 20);
    sim.send("?");
    runFor(sim, 10);
    sim.press("button1", true);
    runFor(sim, 20);
    sim.send("?");
    runFor(sim, 10);
    sim.press("button1", false);
    runFor(sim, 20);
    sim.send("?" + "a long line that does not fit in the chip's buffer at once ".repeat(3));
    runFor(sim, 60);
    return serial;
  };
  const serial = run();
  const [before, held, after, echo] = serial.split("\r\n");
  expect(before).toBe("1 0");
  expect(held).toMatch(/^0 [3-9]$/);
  expect(after).toMatch(/^1 \d+$/);
  expect(echo).toBe("a long line that does not fit in the chip's buffer at once ".repeat(3));
  expect(run()).toBe(serial);
});

describe("PWM", () => {
  const pwm = (wrap: number, level: number) => `
    #include "pico/stdlib.h"
    #include "hardware/pwm.h"
    int main(void) {
        gpio_set_function(15, GPIO_FUNC_PWM);
        uint slice = pwm_gpio_to_slice_num(15);
        pwm_set_wrap(slice, ${wrap});
        pwm_set_gpio_level(15, ${level});
        pwm_set_enabled(slice, true);
        while (true) tight_loop_contents();
    }`;

  test("dims an LED in proportion to its duty, without flicker", () => {
    const current = (duty: number) => {
      const sim = new Simulation(ledBoard("GP15"));
      sim.load(build(pwm(999, duty * 10)));
      runFor(sim, 250);
      const seen: number[] = [];
      runFor(sim, 20, () => seen.push(sim.readings().leds.led1));
      expect(Math.max(...seen) - Math.min(...seen)).toBeLessThan(0.0001);
      return seen[0];
    };
    const full = current(100);
    expect(current(50) / full).toBeCloseTo(0.5, 1);
    expect(current(10) / full).toBeCloseTo(0.1, 1);
  });
});

test("the converter reads the voltage of a divider", () => {
  let board = addPart(emptyBoard(), { kind: "resistor", ohms: 10000 }, ["e25", "e29"]);
  board = addPart(board, { kind: "resistor", ohms: 22000 }, ["d29", "d33"]);
  board = wire(wire(wire(board, "3V3", "a25"), "GND", "a33"), "GP26", "a29");
  const sim = new Simulation(board);
  let serial = "";
  sim.onSerial = (byte) => void (serial += String.fromCharCode(byte));
  sim.load(build(`
    #include <stdio.h>
    #include "pico/stdlib.h"
    #include "hardware/adc.h"
    int main(void) {
        stdio_init_all();
        adc_init();
        adc_gpio_init(26);
        adc_select_input(0);
        printf("%d\\n", adc_read());
        while (true) tight_loop_contents();
    }`));
  runFor(sim, 20);
  expect(Math.abs(Number(serial) - (4096 * 22) / 32)).toBeLessThan(5);
});
