import { expect, test } from "vitest";
import { Simulation } from "../../src/emulator/simulation.ts";
import { findKernel } from "../../src/emulator/tasks.ts";
import { grade } from "../../src/grader/grade.ts";
import { buildFirmware } from "../../src/toolchain/build.ts";
import { loadToolchain } from "../../src/toolchain/node.ts";
import { bench, print, runFor } from "./help.ts";

const toolchain = loadToolchain();

const TASKS = `
  #include "pico/stdlib.h"
  #include "FreeRTOS.h"
  #include "task.h"
  static void quick(void *arg) {
      (void)arg;
      TickType_t next = xTaskGetTickCount();
      for (;;) { busy_wait_us(1000); xTaskDelayUntil(&next, 10); }
  }
  static void slow(void *arg) {
      (void)arg;
      TickType_t next = xTaskGetTickCount();
      for (;;) { busy_wait_us(15000); xTaskDelayUntil(&next, 50); }
  }
  int main(void) {
      xTaskCreate(quick, "quick", 256, NULL, 3, NULL);
      xTaskCreate(slow, "a name of fifteen characters", 256, NULL, 2, NULL);
      vTaskStartScheduler();
  }`;

test("the bench knows which task had the core when, and which went on after another had cut in", () => {
  const { ok, messages, image, elf } = buildFirmware(toolchain, { "main.c": TASKS });
  expect(ok, messages).toBe(true);
  const board = bench([]);
  const sim = new Simulation(board);
  sim.load(image, findKernel(elf));
  runFor(sim, 120);
  const slow = "a name of fifte";
  const from = 100e6 - 5e6;
  const slices = sim.schedule.filter((slice) => slice.from > from);
  const names = slices.map(({ task, resumed }) => `${task}${resumed ? " goes on" : ""}`);
  // Both are due at the same tick. The quick one cuts into the slow one 10 ms later, and the kernel's own task has the rest.
  const start = names.indexOf(slow);
  expect(names.slice(start - 1, start + 4)).toEqual(["quick", slow, "quick", `${slow} goes on`, "IDLE goes on"]);
  expect((slices[start + 1].from - slices[start - 1].from) / 1e6).toBeCloseTo(10, 1);

  const judge = (check: Parameters<typeof grade>[0]) => {
    const fresh = new Simulation(board);
    fresh.load(image, findKernel(elf));
    return grade([{ wait: 20 }, ...check], board, fresh);
  };
  expect(judge([{ task: "quick", every: 10, for: 100 }, { task: slow, every: 50, for: 200 }, { task: slow, share: [27, 29], for: 200 }, { task: "IDLE", share: [60, 63], for: 200 }])).toEqual({ passed: true, reason: "" });
});

test("a program without FreeRTOS has no kernel, and its bench no schedule", () => {
  const { elf } = buildFirmware(toolchain, { "main.c": "int main(void) {\n    while (1) {}\n}\n" });
  expect(findKernel(elf)).toBeNull();
});

test("a watchdog that nobody feeds resets the chip. RAM and its notes survive, and the pins let go", () => {
  const sim = new Simulation(bench([]));
  let reboots = 0;
  sim.onReboot = () => void reboots++;
  const out = print(sim, `
    #include <stdio.h>
    #include "pico/stdlib.h"
    #include "hardware/watchdog.h"
    static int __uninitialized_ram(kept);
    int main(void) {
        stdio_init_all();
        bool again = watchdog_enable_caused_reboot();
        printf("%s %d\\n", again ? "again" : "first", again ? kept : 0);
        kept = 42;
        if (again) for (;;) {}
        watchdog_enable(50, true);
        for (int i = 0; i < 5; i++) { sleep_ms(30); watchdog_update(); }
        printf("hang\\n");
        for (;;) {}
    }`, 400);
  expect(out).toBe("first 0\nhang\nagain 42\n");
  expect(reboots).toBe(1);
});
