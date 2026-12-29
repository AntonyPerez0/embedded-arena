import { beforeAll, describe, expect, test } from "vitest";
import { emptyBoard } from "../../src/circuit/board.ts";
import { Debugger, type Halt, type View } from "../../src/debugger/debugger.ts";
import { Program } from "../../src/debugger/program.ts";
import { PERIPHERALS } from "../../src/debugger/chip.ts";
import type { Value } from "../../src/debugger/values.ts";
import { Simulation } from "../../src/emulator/simulation.ts";
import { buildFirmware, type Toolchain } from "../../src/toolchain/build.ts";
import { loadToolchain } from "../../src/toolchain/node.ts";

let tc: Toolchain;
beforeAll(() => void (tc = loadToolchain()));

const VIEW: View = { frame: null, memory: 0x20000000, peripheral: null };

/** Builds a program for the debugger. `$name` at the end of a line names that line. */
function open(source: string, { file = "main.c", debug = true } = {}) {
  const lines: Record<string, number> = {};
  const code = source.split("\n").map((text, i) => text.replace(/\/\/ \$(\w+)$/, (_, name: string) => ((lines[name] = i + 1), ""))).join("\n");
  const build = buildFirmware(tc, { [file]: code }, { debug });
  expect(build.ok, build.messages).toBe(true);
  const sim = new Simulation(emptyBoard());
  let serial = "";
  sim.onSerial = (byte) => void (serial += String.fromCharCode(byte));
  sim.load(build.image);
  const program = new Program(tc, build.elf, file);
  const bug = new Debugger(tc, program, sim, debug);
  const run = (ms = 500) => {
    for (let i = 0; i < ms && !sim.pico!.halted; i++) sim.step();
    return bug.halt(VIEW);
  };
  const go = (how: Parameters<Debugger["go"]>[0], ms?: number) => {
    bug.go(how);
    return run(ms);
  };
  return { sim, bug, program, lines, run, go, printed: () => serial };
}

const at = (halt: Halt) => [halt.frames[0].name, halt.frames[0].line];
const find = (values: Value[], name: string) => values.find((value) => value.name === name)!;
const text = (values: Value[], name: string) => find(values, name)?.text;

const SOURCE = `#include <stdio.h>
#include "pico/stdlib.h"
typedef struct { int x; float half; char name[8]; } point_t;
enum mode { OFF, SLOW, FAST };
point_t origin = {1, 2.5f, "home"};
enum mode mode = SLOW;
uint8_t table[4] = {1, 2, 3, 250};
volatile int total;

static int square(int n) {
    int r = n * n;  // $square
    return r;  // $back
}

static int sum(const int *values, int count) {
    int all = 0;  // $first
    for (int i = 0; i < count; i++) {  // $loop
        all += square(values[i]);  // $call
    }

    return all;  // $end
}

int main(void) {
    stdio_init_all();  // $main
    int data[3] = {1, 2, 3};
    point_t *p = &origin;
    int s = sum(data, table[2]);  // $sum
    total = s;  // $total
    p->x += s + mode;
    printf("%d\\n", s);  // $print
    while (true) {
        sleep_ms(5);  // $sleep
        total++;  // $count
    }
}
`;

describe("the debugger", () => {
  test("a breakpoint halts before its line, with the call stack, the variables and the time standing still", () => {
    const { bug, sim, lines, run, go } = open(SOURCE);
    expect(bug.setBreakpoints([lines.square])).toEqual([lines.square]);
    const halt = run();
    expect(halt.said).toBe(`Breakpoint on line ${lines.square}.`);
    expect(halt.frames.map(({ name, line }) => [name, line])).toEqual([["square", lines.square], ["sum", lines.call], ["main", lines.sum]]);
    expect(text(halt.variables, "n")).toBe("1");
    const { nanos } = sim;
    sim.step();
    expect(sim.nanos).toBe(nanos);

    const caller = bug.halt({ ...VIEW, frame: 1 });
    expect(caller.frame).toBe(1);
    expect(caller.variables.map(({ name, text }) => [name, text]).filter(([name]) => name !== "values")).toEqual([["i", "0"], ["count", "3"], ["all", "0"]]);
    expect(find(caller.variables, "values").inside.map((value) => [value.name, value.text])).toEqual([["*values", "1"]]);
    const main = bug.halt({ ...VIEW, frame: 2 });
    expect(text(main.variables, "data")).toBe("{1, 2, 3}");
    expect(find(main.variables, "p").inside[0].text).toBe('{x = 1, half = 2.5, name = "home"}');

    expect(text(go("on").variables, "n")).toBe("2");
    expect(text(go("on").variables, "n")).toBe("3");
    expect(bug.halt(VIEW).globals.map(({ name, type, text }) => [name, type, text])).toEqual([
      ["origin", "point_t", '{x = 1, half = 2.5, name = "home"}'], ["mode", "mode", "SLOW (1)"], ["table", "uint8_t [4]", "{1, 2, 3, 250}"], ["total", "volatile int", "0"],
    ]);
  });

  test("steps go over a call, into it and out of it, and leave the SDK's functions alone", () => {
    const { bug, lines, run, go, printed } = open(SOURCE);
    bug.setBreakpoints([lines.sum]);
    expect(at(run())).toEqual(["main", lines.sum]);
    expect(at(go("into"))).toEqual(["sum", lines.first]);
    bug.setBreakpoints([]);
    expect(at(go("over"))).toEqual(["sum", lines.loop]);
    expect(at(go("over"))).toEqual(["sum", lines.call]);
    expect(at(go("over"))).toEqual(["sum", lines.loop + 2]);
    expect(at(go("over"))).toEqual(["sum", lines.loop]);
    expect(at(go("into"))).toEqual(["sum", lines.call]);
    expect(at(go("into"))).toEqual(["square", lines.square]);
    expect(at(go("over"))).toEqual(["square", lines.back]);
    expect(at(go("out"))).toEqual(["sum", lines.call]);
    expect(at(go("out"))).toEqual(["main", lines.sum]);
    expect(at(go("over"))).toEqual(["main", lines.total]);
    expect(at(go("over"))).toEqual(["main", lines.total + 1]);
    expect(at(go("over"))).toEqual(["main", lines.print]);
    expect(printed()).toBe("");
    expect(at(go("into"))).toEqual(["main", lines.sleep - 1]);
    expect(printed()).toBe("14\r\n");
    expect(at(go("into"))).toEqual(["main", lines.sleep]);
    expect(at(go("into"))).toEqual(["main", lines.count]);
    expect(bug.halt(VIEW).canStepOut).toBe(false);
  });

  test("a breakpoint inside a call stops a step over it, and one on a line without code moves to the next", () => {
    const { bug, lines, run, go } = open(SOURCE);
    bug.setBreakpoints([lines.sum]);
    run();
    expect(bug.setBreakpoints([lines.end - 1, lines.square, 1000])).toEqual([lines.square, lines.end]);
    expect(at(go("over"))).toEqual(["square", lines.square]);
    // The first line of a function is its header. Its breakpoint is behind the way in.
    expect(bug.setBreakpoints([lines.main - 1])).toEqual([lines.main]);
  });

  test("one instruction at a time, with the machine code beside its lines", () => {
    const { bug, lines, run, go } = open(SOURCE);
    bug.setBreakpoints([lines.square]);
    const halt = run();
    const here = halt.code.findIndex(({ address }) => address === halt.pc);
    expect(halt.code[here].line).toBe(lines.square);
    expect(halt.code.some(({ text }) => text.startsWith("muls"))).toBe(true);
    const next = go("instruction");
    expect(next.pc).toBe(halt.code[here + 1].address);
    expect(next.said).toBe("One instruction further.");
  });

  test("a pause in the SDK's sleep shows who called it, and a step comes back to the program", () => {
    const { bug, lines, run, go } = open(SOURCE);
    run(20);
    bug.pause();
    const halt = bug.halt(VIEW);
    expect(halt.said).toBe("Paused.");
    expect(halt.frames[halt.frames.length - 1]).toMatchObject({ name: "main", line: lines.sleep });
    expect(halt.frames.map(({ name }) => name)).toContain("sleep_ms");
    expect(halt.frame).toBe(halt.frames.length - 1);
    expect(at(go("over"))).toEqual(["main", lines.count]);
  });

  test("the program stops when a watched variable changes", () => {
    const { bug, lines, run, go } = open(SOURCE);
    const total = find(run(0).globals, "total");
    bug.setWatch({ name: "total", address: total.address!, size: total.size });
    expect(run().said).toBe(`total changed from 0 to 14, on line ${lines.total}.`);
    expect(go("on").said).toBe(`total changed from 14 to 15, on line ${lines.count}.`);
    bug.setWatch(null);
    bug.go("on");
    run(50);
    expect(bug.halt(VIEW).globals.find(({ name }) => name === "total")!.text).not.toBe("15");
  });

  test("a variable that is watched from the start gets its first value from the start-up code, which is not a change", () => {
    const first = open(SOURCE);
    const mode = find(first.run(0).globals, "mode");
    const { bug, run, lines } = open(SOURCE.replace("total = s;", "mode = FAST; total = s;"));
    bug.setWatch({ name: "mode", address: mode.address!, size: mode.size });
    expect(run().said).toBe(`mode changed from 1 to 2, on line ${lines.total}.`);
  });

  test("an interrupt is on the call stack, and a step in the main loop does not end in its handler", () => {
    const { bug, lines, run, go } = open(`#include "pico/stdlib.h"
volatile int ticks;
static bool on_tick(repeating_timer_t *t) {
    (void)t;
    ticks++;  // $tick
    return true;
}
int main(void) {
    static repeating_timer_t timer;
    add_repeating_timer_us(-200, on_tick, NULL, &timer);
    volatile int n = 0;
    while (true) {
        n++;  // $n
        busy_wait_us(1000);  // $wait
    }
}
`);
    bug.setBreakpoints([lines.tick]);
    const halt = run();
    expect(at(halt)).toEqual(["on_tick", lines.tick]);
    expect(halt.frames[halt.frames.length - 1].name).toBe("main");
    expect(halt.frames.map(({ interruptedBy }) => interruptedBy).filter(Boolean)).toEqual(["interrupt 3, TIMER_IRQ_3"]);
    bug.setBreakpoints([lines.wait]);
    expect(at(go("on"))).toEqual(["main", lines.wait]);
    bug.setBreakpoints([]);
    expect(at(go("over"))).toEqual(["main", lines.n - 1]);
    expect(at(go("over"))).toEqual(["main", lines.n]);
    expect(Number(text(bug.halt(VIEW).globals, "ticks"))).toBeGreaterThan(4);
  });

  test("going on from a breakpoint moves, also when an interrupt was waiting there", () => {
    const { bug, lines, run, go } = open(`#include "pico/stdlib.h"
volatile int ticks;
static bool on_tick(repeating_timer_t *t) { (void)t; ticks++; return true; }
int main(void) {
    static repeating_timer_t timer;
    add_repeating_timer_us(-150, on_tick, NULL, &timer);
    for (volatile int n = 0;; n++) {
        busy_wait_us(37);  // $wait
    }
}
`);
    bug.setBreakpoints([lines.wait]);
    run();
    for (let i = 0; i < 60; i++) expect(text(bug.halt(VIEW).variables, "n"), `stop ${i}`).toBe(String(i)), go("on");
  });

  test("a hard fault says what was wrong and where, and shows the registers that the chip stacked", () => {
    const source = `#include "pico/stdlib.h"
static int read(const int *where) {
    return *where;  // $bad
}
int main(void) {
    return read((const int *)0x30000001);  // $main
}
`;
    const { lines, run, sim, go } = open(source);
    const halt = run();
    expect(halt.said).toBe("Hard fault.");
    expect(halt.canGoOn).toBe(false);
    expect(halt.frames.map(({ name, line }) => [name, line])).toEqual([["read", lines.bad], ["main", lines.main]]);
    expect(halt.fault).toMatchObject({ line: lines.bad, why: "read from address 0x30000001 as 4 bytes at once, and that address is not a multiple of 4" });
    const stacked = Object.fromEntries(halt.fault!.stacked.map(({ name, value }) => [name, value]));
    expect(Object.keys(stacked)).toEqual(["r0", "r1", "r2", "r3", "r12", "lr", "pc", "xPSR"]);
    expect(stacked.r0).toBe(0x30000001);
    expect(stacked.pc).toBe(halt.fault!.pc);
    expect(halt.pc).toBe(stacked.pc);
    expect(go("on", 5).fault).not.toBeNull();
    expect(sim.readings().faults).toEqual([expect.stringMatching(/^Hard fault\. The program read from address 0x30000001/)]);

    // A program that was only started, without the debugger, tells the same afterwards.
    const plain = open(source, { debug: false });
    plain.run(20);
    expect(plain.sim.pico!.halted).toBe(false);
    expect(plain.bug.halt(VIEW).fault!.stacked).toHaveLength(8);
    expect(plain.bug.halt(VIEW).fault!.pc).toBe(plain.bug.halt(VIEW).pc);
  });

  test("the end of main is not a fault", () => {
    const { run, sim } = open("int main(void) { return 0; }\n");
    const halt = run();
    expect(halt.said).toMatch(/^The program has ended/);
    expect(halt).toMatchObject({ fault: null, canGoOn: false });
    const plain = open("int main(void) { return 0; }\n", { debug: false });
    plain.run(20);
    expect([...sim.readings().faults, ...plain.sim.readings().faults]).toEqual([]);
  });

  test("registers and peripherals by name with their bits, read without changing them", () => {
    const { bug, sim, run } = open(`#include <stdio.h>
#include "pico/stdlib.h"
#include "hardware/pwm.h"
int main(void) {
    stdio_init_all();
    gpio_set_function(15, GPIO_FUNC_PWM);
    pwm_set_wrap(7, 999);
    pwm_set_enabled(7, true);
    gpio_init(14);
    gpio_set_dir(14, GPIO_OUT);
    gpio_put(14, 1);
    while (true) {}
}
`);
    run(20);
    sim.send("x");
    sim.step();
    bug.pause();
    const look = (name: string) => bug.halt({ ...VIEW, peripheral: name }).peripheral!.registers;
    const register = (peripheral: string, name: string) => look(peripheral).find((one) => one.name === name)!;
    expect(register("PWM", "CH7_TOP")).toMatchObject({ value: 999, address: 0x4005009c });
    expect(register("PWM", "CH7_CSR").bits.find(({ name }) => name === "EN")).toMatchObject({ value: 1, from: 0, to: 0 });
    expect(register("IO_BANK0", "GPIO15_CTRL").bits.find(({ name }) => name === "FUNCSEL")).toMatchObject({ value: 4, meaning: "pwm_b_7" });
    expect(register("SIO", "GPIO_OUT").value).toBe(1 << 14);
    expect(register("SIO", "GPIO_OUT").about).toMatch(/GPIO output/);
    expect(register("SIO", "SPINLOCK3")).toMatchObject({ value: null, why: expect.stringContaining("changes it") });
    expect(register("UART0", "UARTDR").value).toBeNull();
    expect(register("UART0", "UARTFR").bits.find(({ name }) => name === "RXFE")!.value).toBe(0);
    for (const name of Object.keys(PERIPHERALS)) expect(look(name).length, name).toBeGreaterThan(2);
    // The byte that waited in the queue is still there.
    expect(register("UART0", "UARTFR").bits.find(({ name }) => name === "RXFE")!.value).toBe(0);

    const halt = bug.halt({ ...VIEW, memory: 0x10000007 });
    expect(halt.memory.address).toBe(0x10000000);
    expect(halt.memory.bytes).toHaveLength(128);
    expect(bug.halt({ ...VIEW, memory: 0x40000000 }).memory.bytes[0]).toBeNull();
    expect(halt.registers.map(({ name }) => name).slice(12)).toEqual(["r12", "sp", "lr", "pc", "xPSR"]);
  });

  test("C++: members, references, methods and templates", () => {
    const { bug, lines, run } = open(`#include <array>
#include "pico/stdlib.h"
namespace app {
class Counter {
public:
    explicit Counter(int start) : value_(start) {}
    int add(int n) {
        value_ += n;  // $add
        return value_;
    }
private:
    int value_;
    bool full_ = true;
};
int calls = 7;
}
template <typename T> T twice(const T &x) {
    return x + x;  // $twice
}
int main() {
    app::Counter counter{5};
    std::array<short, 3> list{1, -2, 3};
    app::calls += counter.add(twice(list[1]));
    while (true) {}
}
`, { file: "main.cpp" });
    bug.setBreakpoints([lines.twice, lines.add]);
    const inside = run();
    expect(find(inside.variables, "x").inside[0].text).toBe("-2");
    bug.go("on");
    const add = run();
    expect(add.frames.map(({ name }) => name)).toEqual(["add", "main"]);
    expect(find(add.variables, "this").inside[0].text).toBe("{value_ = 5, full_ = true}");
    expect(text(add.variables, "n")).toBe("-4");
    expect(text(add.globals, "calls")).toBe("7");
  });

  test("a step stays in its FreeRTOS task", () => {
    const { bug, lines, run, go } = open(`#include "pico/stdlib.h"
#include "FreeRTOS.h"
#include "task.h"
volatile int a, b;
static void one(void *arg) {
    (void)arg;
    for (;;) {
        a++;  // $a
        vTaskDelay(1);  // $delay
    }
}
static void two(void *arg) {
    (void)arg;
    for (;;) {
        b++;
        busy_wait_us(300);
    }
}
int main(void) {
    xTaskCreate(one, "one", 256, NULL, 2, NULL);
    xTaskCreate(two, "two", 256, NULL, 1, NULL);
    vTaskStartScheduler();
}
`);
    bug.setBreakpoints([lines.delay]);
    expect(at(run())).toEqual(["one", lines.delay]);
    bug.setBreakpoints([]);
    for (let i = 0; i < 6; i++) expect(at(go("over"))).toEqual(["one", [lines.a - 1, lines.a, lines.delay][i % 3]]);
  });
});
