import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parse } from "yaml";
import { DRILL_KINDS, isRight, pack, readDrills, readNumber, repaired, unpack, type Drill, type Picture } from "../../src/content/drills.ts";
import { COLUMNS } from "../../src/instruments/scope.ts";
import { LIVES, REST_DAYS, isDue, isOver, judged, lineUp, next, noted, readSaved, review, shuffled, startRun, type Card } from "../../src/state/drills.ts";
import type { State } from "../../src/state/store.ts";

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;

describe("the drills in content/", () => {
  const files = readdirSync("content/drills").filter((name) => name.endsWith(".yaml"));
  const all = files.flatMap((name) => readDrills(parse(readFileSync(`content/drills/${name}`, "utf8"))));

  test("every kind has a file of its own with a dozen drills or more, and no two share an id", () => {
    expect(files.map((name) => name.replace(".yaml", "")).sort()).toEqual(Object.keys(DRILL_KINDS).sort());
    for (const kind of Object.keys(DRILL_KINDS)) expect(all.filter((drill) => drill.kind === kind).length, kind).toBeGreaterThanOrEqual(12);
    expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
  });

  test("every scope drill has a recorded picture that fills the screen, and there is none besides", () => {
    const pictures = JSON.parse(readFileSync("content/drills/traces.json", "utf8")) as Record<string, Picture>;
    expect(Object.keys(pictures).sort()).toEqual(all.filter(({ kind }) => kind === "scope").map(({ id }) => id).sort());
    for (const runs of Object.values(pictures).flat()) if (runs) expect(runs.reduce((sum, [columns]) => sum + columns, 0)).toBe(COLUMNS);
  });
});

const base = { id: "a", prompt: "P?", why: "Because." };
const read = (kind: string, more: object) => () => readDrills({ kind, drills: [{ ...base, ...more }] })[0];
const number = { code: "x = 1;\n", answer: 1 };
const line = { code: "one();\ntwo();   //!\nthree();\n", fix: "2;\n" };
const choice = { answer: "yes", wrong: ["no", "maybe"] };

describe("a file of drills", () => {
  test("needs a known kind, at least one drill, and ids that differ", () => {
    expect(() => readDrills(null)).toThrow("is not an object");
    expect(() => readDrills({ kind: "guess", drills: [] })).toThrow("drills: are of no known kind");
    expect(() => readDrills({ kind: "register", drills: [] })).toThrow("drills register: needs 1 to");
    expect(() => readDrills({ kind: "register", drills: [{ ...base, ...number }, { ...base, ...number }] })).toThrow("uses an id twice");
  });

  test("needs a prompt and an explanation for each drill", () => {
    expect(read("register", { ...number, why: "" })).toThrow("needs why");
    expect(read("register", { ...number, prompt: undefined })).toThrow("needs prompt");
    expect(read("register", { ...number, id: undefined })).toThrow("needs id");
  });

  test("a register drill has code and a whole number", () => {
    expect(read("register", number)()).toEqual({ ...base, kind: "register", asks: "number", code: "x = 1;", answer: 1, proof: {} });
    expect(read("register", { ...number, proof: { value: "x" } })().proof).toEqual({ value: "x" });
    expect(read("register", { ...number, code: undefined })).toThrow("drills register/a: needs code");
    expect(read("register", { ...number, answer: 1.5 })).toThrow("needs a whole number");
    expect(read("register", { ...number, answer: "1" })).toThrow("needs a whole number");
  });

  test("a line drill marks its answer, and the marks do not show", () => {
    expect(read("race", line)()).toMatchObject({ asks: "line", code: "one();\ntwo();\nthree();", lines: [2], fix: "2;", from: 2, to: 2 });
    const wide = "a  //-\nb //!\nc\nd //!\ne  //-\nf";
    expect(read("volatile", { ...line, code: wide })()).toMatchObject({ code: "a\nb\nc\nd\ne\nf", lines: [2, 4], from: 1, to: 5 });
    expect(read("race", { ...line, code: "one(); //-" })).toThrow("marks no line as the answer");
    expect(read("race", { ...line, code: "one(); //! or not" })).toThrow("marks no line as the answer");
    expect(read("race", { ...line, fix: undefined })).toThrow("needs fix");
    expect(read("race", { ...line, code: undefined })).toThrow("needs code");
  });

  test("a choice has two to four wrong answers, all of them texts that differ", () => {
    const drill = read("interview", choice)();
    expect(drill).toEqual({ ...base, kind: "interview", asks: "choice", proof: {}, ...choice });
    expect("code" in drill).toBe(false);
    expect(read("interview", { ...choice, code: "f();\n" })().code).toBe("f();");
    const wrong = (n: number) => read("interview", { ...choice, wrong: Array.from({ length: n }, (_, i) => `w${i}`) });
    expect(wrong(1)).toThrow("needs 2 to 4 wrong answers");
    expect(wrong(4)).not.toThrow();
    expect(wrong(5)).toThrow("needs 2 to 4 wrong answers");
    expect(read("interview", { ...choice, wrong: ["no", "yes"] })).toThrow("has the same answer twice");
    expect(read("interview", { ...choice, answer: 3 })).toThrow("has an answer that is not text");
    expect(read("interview", { ...choice, wrong: ["no", " "] })).toThrow("has an answer that is not text");
  });

  test("a resistor drill counts in ohms and shows them as the bench does", () => {
    expect(read("resistor", { answer: 330, wrong: [33, 4700] })()).toMatchObject({ answer: "330 Ω", wrong: ["33 Ω", "4.7 kΩ"] });
    expect(read("resistor", { answer: 330, wrong: [33, 5000] })).toThrow("has a resistor that is not on the bench");
    expect(read("resistor", { answer: 331, wrong: [33, 4700] })).toThrow("has a resistor that is not on the bench");
  });

  test("a scope drill needs its scope", () => {
    const scope = { seconds: 0.001, volts: [1, 1], shift: [0, 0], level: 1.5, alt: "A wave." };
    expect(read("scope", { ...choice, scope })()).toMatchObject({ scope });
    expect(read("scope", choice)).toThrow("drills scope/a: needs scope");
  });
});

test("the fix takes the place of the lines from the first to the last that it replaces", () => {
  const code = "a\nb\nc\nd";
  expect(repaired({ code, fix: "X\nY", from: 2, to: 3 })).toBe("a\nX\nY\nd");
  expect(repaired({ code, fix: "X", from: 1, to: 1 })).toBe("X\nb\nc\nd");
  expect(repaired({ code, fix: "X", from: 4, to: 4 })).toBe("a\nb\nc\nX");
});

test("a number is read as C writes it, with any spaces", () => {
  const known: [string, number][] = [["79", 79], [" 0x4F ", 79], ["0X4f", 79], ["0b100_1111", 79], ["0B1", 1], ["0x0000 004f", 79], ["1'000", 1000], ["-4", -4], ["- 4", -4], ["-0x10", -16], ["0", 0], ["0xFFFFFFF0", 4294967280]];
  for (const [text, value] of known) expect(readNumber(text), text).toBe(value);
  for (const text of ["", "-", "0x", "0b2", "4F", "1.5", "79 Hz", "x79", "--4"]) expect(readNumber(text), text).toBeNull();
});

test("an answer is judged by what the drill asks for", () => {
  const register = read("register", { ...number, answer: 0x4f })();
  expect(["0x4F", "79", "0b1001111", "78", "", "x"].map((text) => isRight(register, text))).toEqual([true, true, true, false, false, false]);
  const race = read("race", { ...line, code: "a //!\nb\nc //!" })();
  expect(["1", "2", "3"].map((text) => isRight(race, text))).toEqual([true, false, true]);
  const interview = read("interview", choice)();
  expect(["yes", "no", ""].map((text) => isRight(interview, text))).toEqual([true, false, false]);
});

test("a recorded screen comes back as it was, to a hundredth of a volt", () => {
  const channel = new Float32Array(2 * COLUMNS);
  for (let i = 0; i < COLUMNS; i++) channel.set(i < 3 ? [0, 0] : i === 3 ? [0, 3.3] : i === 4 ? [1.234, 3.3] : [3.3, 3.3], 2 * i);
  const runs = pack(channel);
  expect(runs).toEqual([[3, 0, 0], [1, 0, 330], [1, 123, 330], [COLUMNS - 5, 330, 330]]);
  expect(pack(null)).toBeNull();
  const frame = unpack([runs, null], 0.002);
  expect(frame).toMatchObject({ measures: [null, null], secondsPerDivision: 0.002, triggered: true, stopped: false });
  expect(frame.channels[1]).toBeNull();
  expect(frame.channels[0]).toHaveLength(2 * COLUMNS);
  channel[8] = 1.23;
  expect(frame.channels[0]).toEqual(channel);
});

describe("spaced review", () => {
  test("each right answer in a row lets a drill rest longer, up to 60 days", () => {
    let card: Card | undefined;
    let now = NOW;
    const rests: number[] = [];
    for (let i = 0; i < 6; i++) {
      card = review(card, true, now);
      rests.push((card.due - now) / HOUR);
      now = card.due;
    }
    // Eight hours early, so that the same time of day always finds it.
    expect(rests).toEqual([16, 64, 160, 496, 1432, 1432]);
    expect(card!.box).toBe(REST_DAYS.length);
  });

  test("a miss starts again, and is due at once", () => {
    expect(review({ box: 4, due: NOW - 1 }, false, NOW)).toEqual({ box: 0, due: NOW });
    expect(review({ box: 4, due: NOW + 1 }, false, NOW)).toEqual({ box: 0, due: NOW });
    expect(review(undefined, false, NOW)).toEqual({ box: 0, due: NOW });
    expect(review({ box: 0, due: NOW }, true, NOW)).toEqual({ box: 1, due: NOW + 16 * HOUR });
  });

  test("a right answer before the drill is due changes nothing", () => {
    const early = { box: 2, due: NOW + 1 };
    expect(review(early, true, NOW)).toBe(early);
    expect(review({ box: 2, due: NOW }, true, NOW).box).toBe(3);
  });

  test("a drill is due from its time on, and never before it was seen", () => {
    expect([NOW - 1, NOW, NOW + 1].map((due) => isDue({ box: 1, due }, NOW))).toEqual([true, true, false]);
    expect(isDue(undefined, NOW)).toBe(false);
  });
});

test("shuffling keeps every thing once, and `random` decides the order", () => {
  const things = [1, 2, 3, 4];
  expect(shuffled(things, () => 0)).toEqual([2, 3, 4, 1]);
  expect(shuffled(things, () => 0.999)).toEqual([1, 2, 3, 4]);
  expect(shuffled(things, () => 0.5)).toEqual([1, 4, 2, 3]);
  expect(things).toEqual([1, 2, 3, 4]);
  let draws = 0;
  shuffled(things, () => (draws++, 0));
  expect(draws).toBe(3);
});

const drill = (id: string) => ({ id }) as Drill;

test("what is due comes first, then what is new, then what rests", () => {
  const cards = { late: { box: 1, due: NOW - 9 }, soon: { box: 1, due: NOW + 1 }, far: { box: 3, due: NOW + 9 }, now: { box: 0, due: NOW } };
  const drills = ["far", "new1", "now", "soon", "new2", "late", "new3"].map(drill);
  expect(lineUp(drills, cards, NOW, () => 0).map(({ id }) => id)).toEqual(["late", "now", "new2", "new3", "new1", "soon", "far"]);
});

describe("a run", () => {
  const queue = ["a", "b", "c", "d", "e"].map(drill);
  const play = (answers: boolean[], lives = LIVES) => answers.reduce((run, right) => next(judged(run, right)), startRun(queue, lives));

  test("counts the streak and the longest one, and remembers what was missed", () => {
    expect(startRun(queue, 3)).toEqual({ queue, at: 0, lives: 3, streak: 0, longest: 0, missed: [] });
    expect(play([true, true, false, true])).toEqual({ queue, at: 4, lives: 2, streak: 1, longest: 2, missed: [queue[2]] });
  });

  test("ends with the last life or the last drill", () => {
    expect(LIVES).toBe(3);
    expect(isOver(startRun(queue, LIVES))).toBe(false);
    expect(isOver(play([false, false]))).toBe(false);
    expect(isOver(play([false, false, false]))).toBe(true);
    expect(isOver(play([true, true, true, true]))).toBe(false);
    expect(isOver(play([true, true, true, true, true]))).toBe(true);
    // A review goes on whatever is missed.
    expect(isOver(play([false, false, false, false], Infinity))).toBe(false);
  });

  test("each answer is noted with its card, and the best streak only grows", () => {
    const state = { learn: {}, drills: { cards: { z: { box: 1, due: 5 } }, best: 1 } } as unknown as State;
    const two = play([true, true]);
    expect(noted(state, "b", true, two, NOW)).toEqual({ learn: {}, drills: { cards: { z: { box: 1, due: 5 }, b: { box: 1, due: NOW + 16 * HOUR } }, best: 2 } });
    expect(noted(state, "z", false, play([false]), NOW).drills).toEqual({ cards: { z: { box: 0, due: NOW } }, best: 1 });
  });
});

test("saved drills are mended piece by piece", () => {
  expect(readSaved(undefined)).toEqual({ cards: {}, best: 0 });
  expect(readSaved({ cards: null, best: -1 })).toEqual({ cards: {}, best: 0 });
  expect(readSaved({ best: 0.5 }).best).toBe(0);
  expect(readSaved({ best: "7" }).best).toBe(0);
  const cards = { ok: { box: 0, due: 0, extra: 1 }, high: { box: 99, due: 7 }, none: null, text: { box: "1", due: 7 }, undated: { box: 1 }, minus: { box: -1, due: 7 }, half: { box: 1, due: 0.5 } };
  expect(readSaved({ cards, best: 7 })).toEqual({ cards: { ok: { box: 0, due: 0 }, high: { box: 5, due: 7 } }, best: 7 });
});
