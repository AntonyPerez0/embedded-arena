import { describe, expect, test } from "vitest";
import { Simulation } from "../../src/emulator/simulation.ts";
import { addWire, type Board } from "../../src/circuit/board.ts";
import { bench, print, runFor } from "./help.ts";

/** Reads the temperature at `hertz`, with or without the pins' own pull-ups. */
const thermometer = (hertz: number, pulls: boolean) => `
  #include <stdio.h>
  #include "pico/stdlib.h"
  #include "hardware/i2c.h"
  int main(void) {
      stdio_init_all();
      i2c_init(i2c0, ${hertz});
      gpio_set_function(4, GPIO_FUNC_I2C);
      gpio_set_function(5, GPIO_FUNC_I2C);
      gpio_set_pulls(4, ${pulls}, false);
      gpio_set_pulls(5, ${pulls}, false);
      sleep_ms(2);
      uint8_t reg = 0, data[2];
      int sent = i2c_write_blocking(i2c0, 0x48, &reg, 1, true);
      int got = i2c_read_blocking(i2c0, 0x48, data, 2, false);
      if (sent < 0 || got < 0) printf("no answer\\n");
      else printf("%d\\n", ((data[0] << 4) | (data[1] >> 4)) * 625 / 100);
      while (true) tight_loop_contents();
  }`;
const thermometerBoard = (): Board => bench([[{ kind: "thermometer" }, ["a40", "a41", "a42", "a43"]]], [["3V3", "b40"], ["GND", "b41"], ["GP5", "b42"], ["GP4", "b43"]], { "logic.0": "temp1 sda", "logic.1": "temp1 scl", "scope.1": "temp1 sda" });
const withPullUps = (board: Board): Board => {
  for (const [id, row] of [["r1", 42], ["r2", 43]] as const) board = { ...board, parts: [...board.parts, { kind: "resistor", ohms: 4700, id, at: [`c${row}`, `d${row + 8}`] }] };
  return addWire(addWire(addWire(board, "red", ["c40", "a50"]), "red", ["b50", "a51"]), "red", ["b51", "a52"]);
};

describe("I2C", () => {
  test("the temperature sensor answers on short wires with the pins' own pull-ups, and the analyzer reads along", () => {
    const sim = new Simulation(thermometerBoard());
    expect(print(sim, thermometer(100_000, true), 8)).toBe("2100\n");
    expect(sim.readings().faults).toEqual([]);
    const { decoded, triggered } = sim.lookLogic({ seconds: 0.001, trigger: { channel: 0, rising: false }, decoder: { kind: "i2c", data: 0, clock: 1 }, running: true });
    expect(triggered).toBe(true);
    expect(decoded.map(({ text }) => text)).toEqual(["start", "address 0x48 write, ok", "0x00, ok", "start again", "address 0x48 read, ok", "0x15, ok", "0x00, no answer", "stop"]);
  });

  test("without any pull-up, or too fast for a weak one, nothing arrives, and the page says why", () => {
    const loose = new Simulation(thermometerBoard());
    expect(print(loose, thermometer(100_000, false), 8)).toBe("no answer\n");
    expect(loose.readings().faults.join()).toMatch(/Nothing pulls the I2C line on GP4 up/);
    const fast = new Simulation(thermometerBoard());
    expect(print(fast, thermometer(400_000, true), 8)).toBe("no answer\n");
    expect(fast.readings().faults.join()).toMatch(/GP4 needs \d\.\d µs to rise, which is too slow for 4\d\d kHz/);
  });

  test("long wires fail with the weak pull-ups at 100 kHz, and work with 4.7 kilohm ones at 400 kHz", () => {
    const board = thermometerBoard();
    const long = { ...board, wires: board.wires.map((wire) => ({ ...wire, length: 200 })) };
    // Two more lengths in a row for each line.
    const longer = addWire(addWire(long, "blue", ["c42", "a60"]), "blue", ["c43", "a61"]);
    const longest = { ...longer, wires: longer.wires.map((wire) => ({ ...wire, length: 200 })) };
    const weak = new Simulation(longest);
    expect(print(weak, thermometer(100_000, true), 8)).toBe("no answer\n");
    expect(weak.readings().faults.join()).toMatch(/Long wires have to be charged/);
    const strong = new Simulation(withPullUps({ ...long, parts: longest.parts }));
    expect(print(strong, thermometer(400_000, false), 8)).toBe("2100\n");
    expect(strong.readings().faults).toEqual([]);
  });

  test("a chip without power, or with its lines swapped, does not answer", () => {
    const board = thermometerBoard();
    expect(print(new Simulation({ ...board, wires: board.wires.slice(1) }), thermometer(100_000, true), 8)).toBe("no answer\n");
    const swapped = bench([[{ kind: "thermometer" }, ["a40", "a41", "a42", "a43"]]], [["3V3", "b40"], ["GND", "b41"], ["GP4", "b42"], ["GP5", "b43"]]);
    expect(print(new Simulation(swapped), thermometer(100_000, true), 8)).toBe("no answer\n");
  });

  test("a finger warms the sensor", () => {
    const sim = new Simulation(thermometerBoard());
    sim.press("temp1", true);
    runFor(sim, 5000);
    expect(sim.readings().values.temp1).toBeGreaterThan(26);
    expect(sim.readings().values.temp1).toBeLessThan(33);
    expect(Number(print(sim, thermometer(100_000, true), 8))).toBeGreaterThan(2600);
  });

  test("the display shows the pixels that the firmware sends", () => {
    const board = bench([[{ kind: "oled" }, ["a40", "a41", "a42", "a43"]]], [["GND", "b40"], ["3V3", "b41"], ["GP5", "b42"], ["GP4", "b43"]]);
    const sim = new Simulation(board);
    expect(sim.screens()[0].picture()).toBeNull();
    const out = print(sim, `
      #include <stdio.h>
      #include "pico/stdlib.h"
      #include "hardware/i2c.h"
      int main(void) {
          stdio_init_all();
          i2c_init(i2c0, 100000);
          gpio_set_function(4, GPIO_FUNC_I2C);
          gpio_set_function(5, GPIO_FUNC_I2C);
          gpio_pull_up(4);
          gpio_pull_up(5);
          sleep_ms(2);
          uint8_t init[] = {0x00, 0xAE, 0x20, 0x00, 0x8D, 0x14, 0xA1, 0xC8, 0xAF, 0x21, 0, 127, 0x22, 0, 7};
          int sent = i2c_write_blocking(i2c0, 0x3C, init, sizeof init, false);
          uint8_t data[1 + 1024] = {0x40};
          for (int x = 0; x < 128; x++) data[1 + x] = 0x01;
          data[1 + 3 * 128 + 5] = 0xF0;
          i2c_write_blocking(i2c0, 0x3C, data, sizeof data, false);
          printf("%d\\n", sent);
          while (true) tight_loop_contents();
      }`, 130);
    expect(out).toBe("15\n");
    const pixels = sim.screens()[0].picture()!;
    expect([...pixels.slice(0, 128)].every((byte) => byte === 1)).toBe(true);
    expect(pixels[3 * 128 + 5]).toBe(0xf0);
    expect(pixels.reduce((sum, byte) => sum + (byte ? 1 : 0), 0)).toBe(129);
  });
});
