// Every answer of Deathmatch that a program or a circuit can decide, decided by one: built with the shipped compiler and run on the emulated board.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parse } from "yaml";
import { E12, formatOhms } from "../../src/circuit/catalog.ts";
import { layout } from "../../src/content/layout.ts";
import { pack, readDrills, repaired, type Drill, type Picture } from "../../src/content/drills.ts";
import { Simulation } from "../../src/emulator/simulation.ts";
import { grade } from "../../src/grader/grade.ts";
import { measure } from "../../src/instruments/scope.ts";
import type { Trace } from "../../src/instruments/trace.ts";
import { build } from "./help.ts";

const drills = readdirSync("content/drills").filter((name) => name.endsWith(".yaml")).flatMap((name) => readDrills(parse(readFileSync(`content/drills/${name}`, "utf8"))));
const of = <A extends Drill["asks"]>(asks: A, ...kinds: Drill["kind"][]) => drills.filter((drill): drill is Extract<Drill, { asks: A }> => drill.asks === asks && kinds.includes(drill.kind));

const PRELUDE = `#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include "pico/stdlib.h"
#include "hardware/adc.h"
#include "hardware/clocks.h"
#include "hardware/dma.h"
#include "hardware/irq.h"
#include "hardware/pwm.h"
#include "hardware/sync.h"
#include "hardware/watchdog.h"
#include "hardware/structs/io_bank0.h"
#include "hardware/structs/pads_bank0.h"
#include "hardware/structs/sio.h"
#include "hardware/structs/systick.h"
#include "hardware/structs/timer.h"
#include "FreeRTOS.h"
#include "semphr.h"
#include "task.h"
`;
const LOOK = "int main(void) {\n    stdio_init_all();\nCODE\n    while (true) {}\n}\n";
/** A program that is stuck gets this many ms. */
const PATIENCE = 500;

/** The first line that a program prints, or nothing when none comes. */
function firstLine(rig: string, code: string): string {
  const sim = new Simulation(layout([]));
  let serial = "";
  sim.onSerial = (byte) => void (serial += String.fromCharCode(byte));
  // A function, so that a "$" in the code stands for itself.
  sim.load(build(PRELUDE + rig.replace(/^ *CODE$/m, () => code)));
  for (let ms = 0; ms < PATIENCE && !serial.includes("\n"); ms++) sim.step();
  return serial.split(/\r?\n/)[0];
}

describe("the register holds what the answer says", () => {
  test.each(of("number", "register"))("$id", ({ code, answer, proof }) => {
    expect(proof.value, "names no value").toBeDefined();
    expect(firstLine(proof.rig ?? LOOK, `${code}\nprintf("%lld\\n", (long long)(${proof.value}));`)).toBe(String(answer));
  });
});

describe("the program is wrong with the line, and right with the fix", () => {
  test.each(of("line", "race", "volatile"))("$id", (drill) => {
    const { rig, prints } = drill.proof;
    expect(rig, "has no rig").toMatch(/^ *CODE$/m);
    expect(firstLine(rig!, repaired(drill))).toBe(prints);
    expect(firstLine(rig!, drill.code!)).not.toBe(prints);
  });
});

describe("the circuit passes with the right resistor alone", () => {
  test.each(of("choice", "resistor"))("$id", ({ answer, wrong, proof }) => {
    const attempt = (label: string) => {
      const board = layout(proof.bench!.map((line) => line.replace("?", String(E12.find((ohms) => formatOhms(ohms) === label)))));
      const sim = new Simulation(board);
      if (proof.program !== undefined) sim.load(build(PRELUDE + proof.program));
      return grade(proof.check!, board, sim);
    };
    expect(attempt(answer)).toEqual({ passed: true, reason: "" });
    for (const label of wrong) expect({ label, passed: attempt(label).passed }).toEqual({ label, passed: false });
  });
});

/** What the learner reads off the screen, from the recording itself. Times are in seconds. */
const MEASURES: Record<string, (one: Trace, two: Trace | undefined, from: number, to: number) => number> = {
  hertz: (one, _, from, to) => measure(one, from, to).hertz,
  high: (one, _, from, to) => measure(one, from, to).high,
  mean: (one, two, from, to) => measure(two ?? one, from, to).mean,
  /** How long it stays high after it first went up. */
  width: (one, _, from, to) => {
    const [up] = one.crossings(1.65, true, from, to);
    return (one.crossings(1.65, false, up, to)[0] - up) / 1e9;
  },
  duty: (one, two, from, to) => 100 * MEASURES.width(one, two, from, to) * measure(one, from, to).hertz,
  /** From the start of a rise to 63 % of 3.3 V. */
  tau: (one, _, from, to) => (one.crossings(0.632 * 3.3, true, from, to)[0] - one.crossings(0.06, true, from, to)[0]) / 1e9,
  delay: (one, two, from, to) => (two!.crossings(1.65, true, from, to)[0] - one.crossings(1.65, true, from, to)[0]) / 1e9,
  /** Bits a second, from the shortest time between two edges. */
  baud: (one, _, from, to) => {
    const edges = [true, false].flatMap((rising) => one.crossings(1.65, rising, from, to)).sort((a, b) => a - b);
    return 1e9 / Math.min(...edges.slice(1).map((edge, i) => edge - edges[i]));
  },
};
const PREFIX: Record<string, number> = { "": 1, k: 1e3, m: 1e-3, µ: 1e-6 };
/** "1.5 ms" is 0.0015. */
function amount(text: string): number {
  const [, number, prefix] = /^([\d.]+) ([kmµ]?)(Hz|s|V|%|baud)$/.exec(text) ?? [];
  expect(number, `"${text}" is no amount`).toBeDefined();
  return Number(number) * PREFIX[prefix];
}

describe("the scope shows what the drill shows, and it says what the answer says", () => {
  const pictures: Record<string, Picture> = {};
  test.each(of("choice", "scope"))("$id", ({ id, answer, wrong, scope, proof }) => {
    const board = layout(proof.bench!);
    const sim = new Simulation(board);
    if (proof.program !== undefined) sim.load(build(PRELUDE + proof.program));
    const [one, two] = ["scope.1", "scope.2"].map((lead) => (lead in board.leads ? sim.probe(board.leads[lead as "scope.1"]!) : undefined));
    expect(grade(proof.before!, board, sim)).toEqual({ passed: true, reason: "" });
    const { seconds, level, falling = false } = scope!;
    const frame = sim.lookScope({ secondsPerDivision: seconds, source: 1, rising: !falling, level, mode: "normal", running: true });
    expect(frame.triggered).toBe(true);
    pictures[id] = frame.channels.map(pack) as Picture;
    if (proof.measure === undefined) return;
    // The same span as on the screen: the trigger is in its middle.
    const half = seconds * 5e9;
    const edges = one!.crossings(level, !falling, 0, sim.nanos - half);
    const middle = edges[edges.length - 1];
    const got = MEASURES[proof.measure](one!, two, middle - half, middle + half);
    expect(Math.abs(got / amount(answer) - 1), `measured ${got}`).toBeLessThan(0.05);
    for (const other of wrong) expect(Math.abs(got / amount(other) - 1), other).toBeGreaterThan(0.15);
  });
  // After a change to a drill or to the emulator, `npx vitest run --project firmware drills -u` records the pictures again. Look at them.
  test("the recorded pictures are these", async () => {
    const lines = Object.entries(pictures).map(([id, picture]) => `${JSON.stringify(id)}: ${JSON.stringify(picture)}`);
    await expect(`{\n${lines.join(",\n")}\n}\n`).toMatchFileSnapshot("../../content/drills/traces.json");
  });
});

describe("an interview answer about code is what the program prints", () => {
  test.each(of("choice", "interview").filter(({ proof }) => proof.rig !== undefined))("$id", ({ code, answer, proof }) => {
    expect(firstLine(proof.rig!, code!)).toBe(proof.prints);
    expect(answer).toContain(proof.prints);
  });
});
