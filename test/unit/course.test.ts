import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { layout } from "../../src/content/layout.ts";
import { PHASES, readModule, readProject, readState } from "../../src/content/schema.ts";

const files = (folder: string) => readdirSync(folder).filter((name) => name.endsWith(".yaml")).sort().map((name) => parse(readFileSync(`${folder}/${name}`, "utf8")) as unknown);
const course = () => files("content").map(readModule);

test("the eight phases are 32 modules, in order, and no two steps or milestones share an id", () => {
  const modules = course();
  expect(modules.map((m) => m.number)).toEqual(Array.from({ length: 32 }, (_, i) => i + 1));
  expect(modules.map((m) => m.phase).join("")).toBe("11112222233333444455566667778888");
  expect(PHASES).toHaveLength(8);
  expect(modules.filter((m) => m.language === "cpp").map((m) => m.number)).toEqual([26, 27, 28]);
  const ids = [...modules, ...files("content/projects").map(readProject)].flatMap((m) => m.steps.map((s) => s.id));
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
  expect(read((m) => (m.phase = 8))).not.toThrow();
  expect(read((m) => (m.phase = 9))).toThrow("is in no known phase");
  expect(read((m) => (m.title = " "))).toThrow("needs title");
  expect(read((m) => (m.steps[0].lesson = ""))).toThrow("module 1: needs lesson");
  expect(() => readModule(null)).toThrow("is not an object");
  expect(() => readModule("text")).toThrow("is not an object");
});

test("a file is in C unless it says C++", () => {
  const language = (value: unknown) => read((m) => Object.assign(m, { language: value }));
  expect(language(undefined)().language).toBe("c");
  expect(language("c")().language).toBe("c");
  expect(language("cpp")().language).toBe("cpp");
  expect(language("rust")).toThrow("module 1: is in no known language");
});

test("each milestone of a project starts with the solution of the one before", () => {
  const milestone = (id: string, line: string, code: string) => ({ id, title: "T", lesson: "L", task: "Do it.", solution: { bench: [line], code }, hints: ["One."], check: [{ lit: "red" }] });
  const data = () => ({
    id: "p", title: "P", summary: "S", start: { bench: ["button e40"], code: "0" },
    milestones: [milestone("a", "led red d29 d30", "1"), milestone("b", "led red d31 d32", "2"), milestone("c", "led red d33 d34", "3")],
  });
  const project = readProject(data());
  expect(project).toMatchObject({ id: "p", title: "P", summary: "S", language: "c" });
  expect(project.steps.map(({ id, challenges }) => [id, challenges.length, challenges[0].id, challenges[0].bench, challenges[0].code])).toEqual([
    ["a", 1, "build", ["button e40"], "0"], ["b", 1, "build", ["led red d29 d30"], "1"], ["c", 1, "build", ["led red d31 d32"], "2"],
  ]);
  const broken = (change: (d: ReturnType<typeof data>) => void) => () => {
    const d = data();
    change(d);
    return readProject(d);
  };
  expect(broken((d) => d.milestones.pop())).toThrow("project p: needs 3 to 6 milestones");
  expect(broken((d) => (d.milestones[2].id = "a"))).toThrow("project p: uses an id twice");
  expect(broken((d) => (d.milestones[1].lesson = ""))).toThrow("project p: needs lesson");
  expect(broken((d) => (d.milestones[1].hints = []))).toThrow("project p/b/build: needs hints");
  expect(broken((d) => (d.summary = ""))).toThrow("project: needs summary");
  expect(broken((d) => Object.assign(d, { start: undefined }))).toThrow("project p: is not an object");
  expect(broken((d) => Object.assign(d, { language: "ada" }))).toThrow("project p: is in no known language");
  expect(() => readProject(null)).toThrow("project: is not an object");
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
  expect(broken((c) => (c.check = [{ wait: 5 }, { press: "button" }, { release: "ldr" }, { send: "a" }, { turn: 0.5 }, { tilt: [0, 1] }]))).toThrow("expects nothing");
});

test.each([
  { wait: 1 }, { lit: "red", mA: [1, 2], for: 3 }, { dark: "blue", for: 1 }, { pattern: ["red 1", "off 2"], times: 1 }, { flashes: "green", times: 1, ms: 1 },
  { lights: "red", within: 1 }, { longest: "GP1", below: 0.1, for: 1 }, { rhythm: "GP1", every: 1, within: 0.1, for: 1 }, { task: "a", every: 1, for: 1 }, { task: "a", share: [0, 1], for: 1 },
  { order: ["a", "b"], for: 1 }, { later: "x", within: 1 }, { press: "motor" },
  { prints: "x" }, { prints: "x*", between: [0, 1] }, { quiet: 1 }, { press: "button" }, { press: "ldr" }, { release: "ntc" }, { press: "thermometer" }, { press: "accelerometer" },
  { turn: 0 }, { turn: 1 }, { tilt: [-15, 15] }, { pulses: "GP1", hertz: 1 }, { pulses: "GP1", hertz: 1, duty: 1 }, { pulses: "GP1", hertz: 1, duty: 99 }, { steady: "GP1", for: 1 },
  { uart: "GP4", baud: 1, says: "A", for: 1 }, { volts: "a5", reads: [0, 1] }, { peak: "a5", below: 1, for: 1 }, { servo: 0 }, { servo: 180 }, { tone: 1 }, { motor: [0, 1] }, { meter: "volts", across: "resistor", reads: [0, 1] }, { meter: "amps", across: "led", reads: [-1, 0] },
])("the check %j is one", (check) => {
  expect(read((_, c) => (c.check = [check, { quiet: 1 }]))).not.toThrow();
});

test.each([
  null, "lit", {}, { glow: "red" }, { wait: 0 }, { wait: 1.5 }, { wait: "1" }, { press: "switch" }, { release: "switch" }, { send: "" }, { send: 1 },
  { lit: "pink" }, { lit: "red", mA: [2, 2] }, { lit: "red", mA: [1] }, { lit: "red", mA: [1, 2, 3] }, { lit: "red", mA: "12" }, { lit: "red", mA: [1, "2"] }, { lit: "red", for: 0 }, { lit: "red", extra: 1 },
  { lights: "red" }, { lights: "pink", within: 1 }, { longest: "GP1", below: 0, for: 1 }, { longest: "GP1", below: "1", for: 1 }, { longest: "GP1", below: 1 }, { rhythm: "GP1", every: 1, within: 0, for: 1 },
  { rhythm: "GP1", every: 0.5, within: 1, for: 1 }, { rhythm: "GP1", within: 1, for: 1 }, { task: "a", for: 1 }, { task: "a", every: 1 }, { task: "", every: 1, for: 1 }, { task: "a", every: 1, share: [0, 1], for: 1 },
  { task: "a", share: [1, 0], for: 1 }, { share: [0, 1], for: 1 }, { order: ["a"], for: 1 }, { order: ["a", ""], for: 1 }, { order: "ab", for: 1 }, { order: ["a", "b"] }, { later: "", within: 1 }, { later: "x" },
  { dark: "pink" }, { pattern: ["red 1"], times: 1 }, { pattern: ["red 1", "pink 1"], times: 1 }, { pattern: ["red 1", 2], times: 1 }, { pattern: "red 1", times: 1 }, { pattern: ["red 1", "off 1"] },
  { flashes: "red", times: 1 }, { prints: "  " }, { quiet: -1 }, { meter: "off", across: "led", reads: [0, 1] }, { meter: "watts", across: "led", reads: [0, 1] },
  { press: "pot" }, { turn: -0.1 }, { turn: 1.1 }, { turn: "0" }, { tilt: [0, 15.1] }, { tilt: [-15.1, 0] }, { tilt: [0] }, { tilt: [0, 0, 0] }, { tilt: 3 }, { prints: "x", between: [1, 1] },
  { pulses: "GP1" }, { pulses: "", hertz: 1 }, { pulses: "GP1", hertz: 0 }, { pulses: "GP1", hertz: 1, duty: 0.9 }, { pulses: "GP1", hertz: 1, duty: 99.1 }, { steady: "GP1" }, { uart: "GP4", baud: 9600, for: 1 },
  { uart: "GP4", says: "A", for: 1 }, { volts: "a5" }, { peak: "a5", for: 1 }, { peak: "a5", below: 1 }, { servo: -1 }, { servo: 181 }, { tone: 0 }, { motor: 4 },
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

test("a bench line can add every kind of part, and an instrument's leads", () => {
  const board = layout([
    "pot e40", "npn e47 2", "servo e50", "diode 1N4007 a25 a29", "ceramic 1e-7 b25 b26", "electrolytic 1e-4 c25 c26", "ldr a50 a52", "motor a55 a56", "thermometer a60",
    "probe scope.1 GP15", "probe logic.7 pot1.2", "supply 3.6 0.5 a30 GND",
  ]);
  expect(board.parts.slice(1).map(({ id, at }) => [id, at])).toEqual([
    ["pot1", ["e40", "e41", "e42"]], ["q1", ["e47", "e46", "e45"]], ["servo1", ["e50", "e51", "e52"]], ["d1", ["a25", "a29"]], ["c1", ["b25", "b26"]], ["c2", ["c25", "c26"]],
    ["ldr1", ["a50", "a52"]], ["motor1", ["a55", "a56"]], ["temp1", ["a60", "a61", "a62", "a63"]],
  ]);
  expect(board.parts[1]).toMatchObject({ set: 0.5 });
  expect(board.parts[4]).toMatchObject({ model: "1N4007" });
  expect(board.parts[5]).toMatchObject({ farads: 1e-7 });
  expect(board.parts[6]).toMatchObject({ farads: 1e-4 });
  expect(board.leads).toEqual({ "scope.1": "pico.19", "logic.7": "pot1.1", "supply.plus": "a30", "supply.minus": "pico.2" });
  expect(board.supply).toEqual({ volts: 3.6, amps: 0.5, on: true });
  expect(layout(["supply 0 0 a30 a31"]).supply).toMatchObject({ volts: 0, amps: 0 });
  expect(layout(["supply 30 3 a30 a31"]).supply).toMatchObject({ volts: 30, amps: 3 });
});

test.each([
  "probe scope.3 a30", "probe scope.1", "probe scope.1 a30 a31", "supply 5 1 a30", "supply 5 1 a30 a31 a32", "supply -1 1 a30 a31", "supply 31 1 a30 a31", "supply 5 -1 a30 a31", "supply 5 4 a30 a31", "supply x 1 a30 a31", "supply 5 x a30 a31",
  "npn e40 4", "npn e40 1 2", "npn e47 2 2", "button e40 1", "npn", "diode 1N4007 a25", "diode 1N1 a25 a29", "ceramic 2e-7 a25 a26",
  "capacitor 1 a30 a32", "pico c1", "resistor 331 e25 e29", "resistor 330 e25", "resistor 330 e25 e29 e31", "led red d29", "wire pink a1 a5", "wire red a25", "wire red a25 a30 a35",
  "meter watts a25 a30", "meter volts a25", "meter volts a25 a30 a35", "button e40 e42", "button a63", "",
])("%j is not a line of a bench", (line) => {
  expect(() => layout([line])).toThrow("is not a line of a bench");
});
