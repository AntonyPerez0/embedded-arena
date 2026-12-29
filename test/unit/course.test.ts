import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { layout } from "../../src/content/layout.ts";
import { readModule, readState } from "../../src/content/schema.ts";

const course = () => readdirSync("content").sort().map((file) => readModule(parse(readFileSync(`content/${file}`, "utf8"))));

test("Phases 1 and 2 are nine modules, in order, and no two steps share an id", () => {
  const modules = course();
  expect(modules.map((m) => [m.number, m.phase])).toEqual([[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 2], [7, 2], [8, 2], [9, 2]]);
  const ids = modules.flatMap((m) => m.steps.map((s) => s.id));
  expect(new Set(ids).size).toBe(ids.length);
});

const challenge = () => ({ id: "c", task: "Do it.", bench: [], solution: { bench: ["led red d29 d30"] }, hints: ["One."], check: [{ lit: "red" }] });
const step = (id: string) => ({ id, title: "T", lesson: "L", challenges: [challenge()] });
const module_ = () => ({ number: 1, phase: 1, title: "M", summary: "S", steps: [step("a"), step("b"), step("c")] });
type Data = ReturnType<typeof module_>;

/** The module after a change to it, read as a file would be. */
function read(change: (m: Data, c: Record<string, unknown>) => void = () => {}) {
  const data = module_();
  change(data, data.steps[0].challenges[0] as unknown as Record<string, unknown>);
  return () => readModule(data);
}

test("a module has 3 to 6 steps, each with 1 to 3 challenges, and ids that differ", () => {
  expect(read()).not.toThrow();
  const steps = (n: number) => read((m) => (m.steps = Array.from({ length: n }, (_, i) => step(`s${i}`))));
  expect(steps(2)).toThrow("needs 3 to 6 steps");
  expect(steps(6)).not.toThrow();
  expect(steps(7)).toThrow("needs 3 to 6 steps");
  const challenges = (n: number) => read((m) => (m.steps[0].challenges = Array.from({ length: n }, (_, i) => ({ ...challenge(), id: `c${i}` }))));
  expect(challenges(0)).toThrow("needs 1 to 3 challenges");
  expect(challenges(3)).not.toThrow();
  expect(challenges(4)).toThrow("needs 1 to 3 challenges");
  expect(read((m) => (m.steps[1].id = "a"))).toThrow("uses an id twice");
  expect(read((m) => m.steps[0].challenges.push(challenge()))).toThrow("uses an id twice");
});

test("a module needs its names, a known phase, and objects where objects go", () => {
  expect(read((m) => (m.number = 0))).toThrow("needs a number");
  expect(read((m) => (m.number = 1.5))).toThrow("needs a number");
  expect(read((m) => (m.phase = 0))).toThrow("is in no known phase");
  expect(read((m) => (m.phase = 2))).not.toThrow();
  expect(read((m) => (m.phase = 3))).toThrow("is in no known phase");
  expect(read((m) => (m.title = " "))).toThrow("needs title");
  expect(read((m) => (m.steps[0].lesson = ""))).toThrow("module 1: needs lesson");
  expect(() => readModule(null)).toThrow("is not an object");
  expect(() => readModule("text")).toThrow("is not an object");
});

test("a challenge needs a task, hints, a bench that can be built, code on both sides or neither, and a check that expects something", () => {
  const broken = (change: (c: Record<string, unknown>) => void) => read((_, c) => change(c));
  expect(broken((c) => (c.task = ""))).toThrow("needs task");
  expect(broken((c) => (c.hints = []))).toThrow("needs hints");
  expect(broken((c) => (c.hints = [""]))).toThrow("needs hints");
  expect(broken((c) => (c.bench = "led"))).toThrow("bench is a list of lines");
  expect(broken((c) => (c.bench = ["led pink d29 d30"]))).toThrow('module 1/a/c: "led pink d29 d30" is not a line of a bench.');
  expect(broken((c) => (c.solution = { bench: ["led red d29 d99"] }))).toThrow('module 1/a/c solution: There is no hole "d99".');
  expect(broken((c) => (c.code = "int x;"))).toThrow("needs code both");
  expect(broken((c) => (c.solution = { bench: [], code: "int x;" }))).toThrow("needs code both");
  expect(broken((c) => Object.assign(c, { code: "int x;", solution: { bench: [], code: "int y;" } }))).not.toThrow();
  expect(broken((c) => (c.check = "lit"))).toThrow("needs a check");
  expect(broken((c) => (c.check = []))).toThrow("expects nothing");
  expect(broken((c) => (c.check = [{ wait: 5 }, { press: "button" }, { release: "button" }, { send: "a" }]))).toThrow("expects nothing");
});

test.each([
  { wait: 1 }, { lit: "red", mA: [1, 2], for: 3 }, { dark: "blue", for: 1 }, { pattern: ["red 1", "off 2"], times: 1 }, { flashes: "green", times: 1, ms: 1 },
  { prints: "x" }, { quiet: 1 }, { meter: "volts", across: "resistor", reads: [0, 1] }, { meter: "amps", across: "led", reads: [-1, 0] },
])("the check %j is one", (check) => {
  expect(read((_, c) => (c.check = [check, { quiet: 1 }]))).not.toThrow();
});

test.each([
  null, "lit", {}, { glow: "red" }, { wait: 0 }, { wait: 1.5 }, { wait: "1" }, { press: "switch" }, { release: "switch" }, { send: "" }, { send: 1 },
  { lit: "pink" }, { lit: "red", mA: [2, 2] }, { lit: "red", mA: [1] }, { lit: "red", mA: [1, 2, 3] }, { lit: "red", mA: "12" }, { lit: "red", mA: [1, "2"] }, { lit: "red", for: 0 }, { lit: "red", extra: 1 },
  { dark: "pink" }, { pattern: ["red 1"], times: 1 }, { pattern: ["red 1", "pink 1"], times: 1 }, { pattern: ["red 1", 2], times: 1 }, { pattern: "red 1", times: 1 }, { pattern: ["red 1", "off 1"] },
  { flashes: "red", times: 1 }, { prints: "  " }, { quiet: -1 }, { meter: "off", across: "led", reads: [0, 1] }, { meter: "watts", across: "led", reads: [0, 1] },
  { meter: "volts", across: "button", reads: [0, 1] }, { meter: "volts", across: "led" },
])("%j is not a check", (check) => {
  expect(read((_, c) => (c.check = [check, { quiet: 1 }]))).toThrow("makes no sense");
});

test("a state of a pattern names the lit LEDs and how long they stay so", () => {
  expect(readState("off 500")).toEqual({ lit: [], ms: 500 });
  expect(readState("red+yellow 1")).toEqual({ lit: ["red", "yellow"], ms: 1 });
  for (const wrong of ["red 0", "red", "200", "pink 200", "red+ 2", "red 2 ms", " red 2", "Red 2"]) expect(readState(wrong), wrong).toBeNull();
});

test("the lines of a bench add parts, wires and the meter to a Pico", () => {
  const board = layout(["resistor 330 e25 e29", "led green d29 d30", "button e40", "wire yellow GP15 a25", "meter volts a25 led1.2"]);
  expect(board.parts.map((p) => [p.id, p.kind, p.at])).toEqual([
    ["pico", "pico", expect.anything()], ["r1", "resistor", ["e25", "e29"]], ["led1", "led", ["d29", "d30"]], ["button1", "button", ["e40", "f40", "e42", "f42"]],
  ]);
  expect(board.parts[1]).toMatchObject({ ohms: 330 });
  expect(board.wires).toMatchObject([{ color: "yellow", ends: [{ hole: "a20" }, { hole: "a25" }] }]);
  expect(board).toMatchObject({ meter: "volts", leads: { "meter.red": "a25", "meter.black": "led1.1" } });
});

test.each([
  "capacitor 1 a30 a32", "pico c1", "resistor 331 e25 e29", "resistor 330 e25", "resistor 330 e25 e29 e31", "led red d29", "wire pink a1 a5", "wire red a25", "wire red a25 a30 a35",
  "meter watts a25 a30", "meter volts a25", "meter volts a25 a30 a35", "button e40 e42", "button a63", "",
])("%j is not a line of a bench", (line) => {
  expect(() => layout([line])).toThrow("is not a line of a bench");
});
