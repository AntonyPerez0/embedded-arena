// What the emulated chip refuses, as the real one does, and PIO on the simulated clock.
import { describe, expect, test } from "vitest";
import { GPIOPinState } from "rp2040js";
import { Pico } from "../../src/emulator/pico.ts";
import { Simulation } from "../../src/emulator/simulation.ts";
import { bench, build, print, runFor } from "./help.ts";

const program = (body: string, before = "") => `
#include <stdio.h>
#include "pico/stdlib.h"
#include "hardware/pio.h"
#include "hardware/dma.h"
${before}
int main(void) {
    stdio_init_all();
    ${body}
    printf("went on\\n");
    while (true) {}
}`;
function run(body: string, before = "") {
  const pico = new Pico(build(program(body, before)));
  let serial = "";
  pico.onSerial = (byte) => void (serial += String.fromCharCode(byte));
  pico.runUntil(20e6);
  return { pico, serial };
}

describe("hard faults", () => {
  test.each([
    ["*(volatile uint32_t *)0x20000002;", "read from address 0x20000002 as 4 bytes at once"],
    ["*(volatile uint32_t *)0x20000001 = 1;", "wrote to address 0x20000001 as 4 bytes at once"],
    ["*(volatile uint16_t *)0x20000001;", "read from address 0x20000001 as 2 bytes at once"],
    ["*(volatile uint16_t *)0x20000003 = 1;", "wrote to address 0x20000003 as 2 bytes at once"],
    ["*(volatile uint8_t *)0x20042000;", "read from address 0x20042000, where there is nothing"],
    ["*(volatile uint32_t *)0x20042000 = 1;", "wrote to address 0x20042000, where there is nothing"],
    ["*(volatile uint8_t *)0xffffffff = 1;", "wrote to address 0xffffffff, where there is nothing"],
    ["*(volatile uint32_t *)0x60000000;", "read from address 0x60000000, where there is nothing"],
    ["*(volatile uint32_t *)0x13000000 = 1;", "wrote to address 0x13000000, which is flash"],
    ["((void (*)(void))0x20000000)();", "jumped to 0x20000000, which is not the address of a function"],
    ["((void (*)(void))0x30000001)();", "read from address 0x30000000, where there is nothing"],
    ['__asm volatile(".hword 0xde01");', "came to an instruction that does not exist"],
    ['__asm volatile(".hword 0xb100");', "came to an instruction that does not exist"],
  ])("%s", (body, why) => {
    const { pico, serial } = run(body);
    expect(pico.fault?.why).toContain(why);
    expect(pico.fault?.isEnd).toBe(false);
    expect(serial).toBe("");
  });

  test.each([
    "*(volatile uint8_t *)0x20041fff;", "*(volatile uint32_t *)0x20041ffc = 1;", "*(volatile uint16_t *)0x20000002;", "*(volatile uint8_t *)0x20000001 = 1;", "*(volatile uint32_t *)0x13000000;",
    "*(volatile uint32_t *)0;", "*(volatile uint8_t *)0x4001c03c;", "*(volatile uint32_t *)0xe000ed00;",
  ])("%s is allowed", (body) => {
    expect(run(body).serial).toBe("went on\r\n");
  });

  test("flash cannot be written like memory, and nothing says so", () => {
    expect(run("volatile uint32_t *flash = (volatile uint32_t *)0x10000000; uint32_t old = *flash; *flash = ~old; *(volatile uint8_t *)flash = 1; if (*flash != old) return 0;").serial).toBe("went on\r\n");
  });

  test("a handler of the program's own runs, with the registers on the stack", () => {
    const { pico, serial } = run("*(volatile uint32_t *)0x60000004;", `
      void isr_hardfault(void) {
          volatile uint32_t *stack;
          __asm volatile("mrs %0, msp" : "=r"(stack));
          uart_puts(uart0, "caught ");
          while (true) {}
      }`);
    expect(serial).toBe("caught ");
    const { stacked, pc } = pico.fault!;
    expect(pico.mcu.readUint32(stacked! + 24)).toBe(pc);
  });

  test("a stack pointer that is no good locks the core up, while time and the rest of the bench go on", () => {
    const { pico } = run('__asm volatile("ldr r0, =0x30000000\\n mov sp, r0\\n push {r0}" : : : "r0");');
    expect(pico.fault).toMatchObject({ stacked: null, why: expect.stringContaining("wrote to address") });
    const before = pico.nanos;
    const { PC } = pico.mcu.core;
    pico.runUntil(before + 5e6);
    expect(pico.nanos).toBe(before + 5e6);
    expect(pico.mcu.core.PC).toBe(PC);
  });

  test("the bench reports the fault for as long as the program is in it", () => {
    const sim = new Simulation(bench([]));
    sim.load(build(program("sleep_ms(3); *(volatile uint32_t *)0x60000000;")));
    runFor(sim, 2);
    expect(sim.readings()).toMatchObject({ faults: [], hardFault: false });
    runFor(sim, 3000);
    expect(sim.readings().hardFault).toBe(true);
    expect(sim.readings().faults).toEqual(["Hard fault. The program read from address 0x60000000, where there is nothing. The chip refuses that, and the program stopped there."]);
    sim.load(null);
    expect(sim.readings()).toMatchObject({ faults: [], hardFault: false });
  });
});

describe("PIO", () => {
  const setup = (instructions: string, count: number, divider: string) => `
    uint16_t code[] = {${instructions}};
    struct pio_program program = {.instructions = code, .length = ${count}, .origin = 0};
    pio_add_program(pio0, &program);
    pio_sm_config config = pio_get_default_sm_config();
    sm_config_set_wrap(&config, 0, ${count - 1});
    sm_config_set_set_pins(&config, 15, 1);
    sm_config_set_clkdiv(&config, ${divider});
    pio_gpio_init(pio0, 15);
    pio_sm_set_consecutive_pindirs(pio0, 0, 15, 1, true);
    pio_sm_init(pio0, 0, 0, &config);
    pio_sm_set_enabled(pio0, 0, true);`;
  function edges(body: string, ms: number) {
    const pico = new Pico(build(program(body)));
    const found: { us: number; high: boolean }[] = [];
    pico.onPin = (pin, state, nanos) => {
      if (pin === 15 && state <= GPIOPinState.High) found.push({ us: nanos / 1000, high: state === GPIOPinState.High });
    };
    pico.runUntil(ms * 1e6);
    return found;
  }

  test("each instruction takes one cycle of the divided clock and its delay", () => {
    const found = edges(setup("pio_encode_set(pio_pins, 1) | pio_encode_delay(3), pio_encode_set(pio_pins, 0) | pio_encode_delay(5)", 2, "36"), 10).slice(1);
    // 24 MHz / 36: 1.5 microseconds for each cycle.
    for (const [i, { us, high }] of found.slice(0, 40).entries()) if (i > 0) expect(us - found[i - 1].us).toBeCloseTo(high ? 9 : 6, 6);
    expect(found.length).toBeGreaterThan(1000);
  });

  test("a machine waits for the queue, and goes on when a word comes", () => {
    const found = edges(`${setup("pio_encode_pull(false, true), pio_encode_set(pio_pins, 1) | pio_encode_delay(9), pio_encode_set(pio_pins, 0)", 3, "24")}
      for (int i = 0; i < 3; i++) { sleep_ms(2); pio_sm_put(pio0, 0, 0); }`, 12);
    const rises = found.filter(({ high }) => high);
    expect(rises).toHaveLength(3);
    for (const [i, { us }] of rises.entries()) if (i > 0) expect(us - rises[i - 1].us).toBeCloseTo(2000, -2);
    for (const rise of rises) expect(found[found.indexOf(rise) + 1].us - rise.us).toBeCloseTo(10, 6);
  });

  test("a machine that is switched off stops, and starts again", () => {
    const found = edges(`${setup("pio_encode_set(pio_pins, 1), pio_encode_set(pio_pins, 0)", 2, "24")}
      sleep_ms(2); pio_sm_set_enabled(pio0, 0, false); sleep_ms(4); pio_sm_set_enabled(pio0, 0, true);`, 10);
    const gaps = found.flatMap(({ us }, i) => (i > 0 && us - found[i - 1].us > 100 ? [us - found[i - 1].us] : []));
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toBeCloseTo(4000, -2);
  });

  test("the same program gives the same result each time", () => {
    const code = program(`${setup("pio_encode_set(pio_pins, 1), pio_encode_set(pio_pins, 0)", 2, "7.5")} int n = 0; for (int i = 0; i < 1000; i++) n += gpio_get(15); printf("%d\\n", n);`);
    const once = () => print(new Simulation(bench([], [["GP15", "a25"]])), code, 20);
    expect(once()).toBe(once());
  });
});
