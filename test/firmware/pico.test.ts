import { beforeAll, describe, expect, test } from "vitest";
import { GPIOPinState } from "rp2040js";
import { Pico } from "../../src/emulator/pico.ts";
import { buildFirmware, type Toolchain } from "../../src/toolchain/build.ts";
import { loadToolchain } from "../../src/toolchain/node.ts";

const LED = 25;
const MS = 1e6;
let tc: Toolchain;
beforeAll(() => void (tc = loadToolchain()));

/** Build a program and run it for some simulated milliseconds. */
function run(sources: Record<string, string>, ms: number) {
  const build = buildFirmware(tc, sources);
  expect(build.ok, build.messages).toBe(true);
  const pico = new Pico(build.image);
  const edges: { ms: number; high: boolean }[] = [];
  let serial = "";
  pico.onSerial = (byte) => void (serial += String.fromCharCode(byte));
  pico.onPin = (pin, state, nanos) => {
    if (pin === LED && (state === GPIOPinState.High || state === GPIOPinState.Low)) edges.push({ ms: nanos / MS, high: state === GPIOPinState.High });
  };
  pico.runUntil(ms * MS);
  return { build, pico, serial, rises: edges.filter((e) => e.high).map((e) => e.ms) };
}

describe("C firmware", () => {
  test("a blinking LED keeps time and the console prints", () => {
    const { build, serial, rises } = run({
      "main.c": `
        #include <stdio.h>
        #include "pico/stdlib.h"
        #include "board.h"
        int main(void) {
            stdio_init_all();
            gpio_init(LED_PIN);
            gpio_set_dir(LED_PIN, GPIO_OUT);
            printf("pi is %.2f\\n", 3.14159);
            while (true) {
                gpio_put(LED_PIN, 1); sleep_ms(50);
                gpio_put(LED_PIN, 0); sleep_ms(50);
            }
        }`,
      "board.h": "#define LED_PIN 25\n",
    }, 1000);
    expect(build.messages).toBe("");
    expect(serial).toBe("pi is 3.14\r\n");
    expect(rises).toHaveLength(10);
    for (let i = 1; i < rises.length; i++) expect(rises[i] - rises[i - 1]).toBeCloseTo(100, 0);
  });

  test("two FreeRTOS tasks share the core, starting within milliseconds", () => {
    const { pico, serial, rises } = run({
      "main.c": `
        #include <stdio.h>
        #include "pico/stdlib.h"
        #include "FreeRTOS.h"
        #include "task.h"
        static void blink(void *arg) {
            (void)arg;
            for (;;) { gpio_xor_mask(1u << 25); vTaskDelay(pdMS_TO_TICKS(100)); }
        }
        static void report(void *arg) {
            (void)arg;
            for (int n = 0;; n++) { printf("%d ", n); vTaskDelay(pdMS_TO_TICKS(250)); }
        }
        int main(void) {
            stdio_init_all();
            gpio_init(25);
            gpio_set_dir(25, GPIO_OUT);
            xTaskCreate(blink, "blink", 256, NULL, 2, NULL);
            xTaskCreate(report, "report", 512, NULL, 1, NULL);
            vTaskStartScheduler();
        }`,
    }, 1100);
    expect(serial).toBe("0 1 2 3 4 ");
    expect(rises).toHaveLength(6);
    expect(rises[0]).toBeLessThan(5);
    expect(rises[1] - rises[0]).toBeCloseTo(200, 0);
    expect(pico.mcu.clkSys).toBe(24e6);
  });

  test("a mistake is reported at its line, and nothing is linked", () => {
    const build = buildFirmware(tc, { "main.c": "int main(void) {\n    return x;\n}\n" });
    expect(build.ok).toBe(false);
    expect(build.messages).toContain("main.c:2:12: error: use of undeclared identifier 'x'");
    expect(build.image).toHaveLength(0);
  });
});

test("C++20 firmware uses templates and the standard library", () => {
  const { serial } = run({
    "main.cpp": `
      #include <algorithm>
      #include <array>
      #include <cstdio>
      #include <map>
      #include <string>
      #include <vector>
      #include "pico/stdlib.h"
      int main() {
          stdio_init_all();
          std::vector<int> v{3, 1, 2};
          std::ranges::sort(v);
          std::map<std::string, int> offset{{"cal", 10}};
          for (int x : v) printf("%d ", x + offset["cal"]);
      }`,
  }, 100);
  expect(serial).toBe("11 12 13 ");
});
