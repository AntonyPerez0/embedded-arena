import { describe, expect, test } from "vitest";
import { Simulation } from "../../src/emulator/simulation.ts";
import { bench, print } from "./help.ts";

describe("SPI", () => {
  const code = (mode: number) => `
    #include <stdio.h>
    #include "pico/stdlib.h"
    #include "hardware/spi.h"
    static void transfer(uint8_t *data, int count) {
        gpio_put(17, 0);
        spi_write_read_blocking(spi0, data, data, count);
        gpio_put(17, 1);
    }
    int main(void) {
        stdio_init_all();
        spi_init(spi0, 1000000);
        spi_set_format(spi0, 8, ${mode >> 1}, ${mode & 1}, SPI_MSB_FIRST);
        for (int pin = 16; pin < 20; pin++) if (pin != 17) gpio_set_function(pin, GPIO_FUNC_SPI);
        gpio_init(17);
        gpio_put(17, 1);
        gpio_set_dir(17, GPIO_OUT);
        sleep_ms(2);
        uint8_t id[2] = {0x80, 0};
        transfer(id, 2);
        uint8_t on[2] = {0x2D, 8};
        transfer(on, 2);
        uint8_t xyz[7] = {0xC0 | 0x32};
        transfer(xyz, 7);
        printf("%02x %d %d %d\\n", id[1], (int16_t)(xyz[1] | xyz[2] << 8), (int16_t)(xyz[3] | xyz[4] << 8), (int16_t)(xyz[5] | xyz[6] << 8));
        while (true) tight_loop_contents();
    }`;
  const holes = Array.from({ length: 8 }, (_, i) => `a${40 + i}`);
  const board = (tilt: [number, number]) => bench([[{ kind: "accelerometer", tilt }, holes]],
    [["GND", "b40"], ["3V3", "b41"], ["GP17", "b42"], ["GP16", "b45"], ["GP19", "b46"], ["GP18", "b47"]],
    { "logic.0": "accel1 scl", "logic.1": "accel1 sda", "logic.2": "accel1 sdo", "logic.3": "accel1 cs" });

  test("the accelerometer gives its name and feels which way is down", () => {
    const sim = new Simulation(board([0, 0]));
    expect(print(sim, code(3), 8)).toBe("e5 0 0 256\n");
    const { decoded } = sim.lookLogic({ seconds: 0.0005, trigger: { channel: 3, rising: false }, decoder: { kind: "spi", clock: 0, out: 1, in: 2, select: 3, mode: 3 }, running: true });
    expect(decoded.slice(0, 4).map(({ text }) => text)).toEqual(["out 0x80, in 0x00", "out 0x00, in 0xE5", "out 0x2D, in 0x00", "out 0x08, in 0x00"]);
    expect(print(new Simulation(board([10, -5])), code(3), 8)).toBe("e5 44 -22 251\n");
  });

  test("in the wrong mode every bit is read at the wrong moment", () => {
    expect(print(new Simulation(board([0, 0])), code(0), 8)).not.toMatch(/^e5/);
  });
});

test("the analyzer reads the console's UART at its baud rate", () => {
  const sim = new Simulation(bench([], [["GP0", "a50"]], { "logic.0": "a50" }));
  print(sim, `
    #include <stdio.h>
    #include "pico/stdlib.h"
    int main(void) { stdio_init_all(); sleep_ms(2); printf("Hi"); while (true) tight_loop_contents(); }`, 8);
  const look = (baud: number) => sim.lookLogic({ seconds: 0.0005, trigger: { channel: 0, rising: false }, decoder: { kind: "uart", channel: 0, baud }, running: true }).decoded.map(({ text }) => text);
  expect(look(115200)).toEqual(["0x48 'H'", "0x69 'i'"]);
  expect(look(9600)).not.toEqual(["0x48 'H'", "0x69 'i'"]);
});
