import { expect, test } from "vitest";
import { addPart, emptyBoard } from "../../src/circuit/board.ts";
import { layout } from "../../src/content/layout.ts";
import type { Step } from "../../src/content/schema.ts";
import { startOf } from "../../src/state/projects.ts";
import { isDone, workKey, type Work } from "../../src/state/store.ts";

const step = (id: string, line: string, code: string, ids = ["build"]): Step => ({
  id, title: id, lesson: id, challenges: ids.map((name) => ({ id: name, task: "", bench: [line], code, solution: { bench: [line], code }, hints: [], check: [] })),
});
const steps = [step("a", "button e40", "code a"), step("b", "button e44", "code b"), step("c", "button e48", "code c")];
const own = addPart(emptyBoard(), { kind: "led", color: "red" }, ["e30", "e31"]);
const start = (learn: Record<string, Partial<Work>>, index: number) => startOf({ learn: learn as Record<string, Work> }, steps, index);
const model = (index: number) => ({ board: layout(steps[index].challenges[0].bench), code: steps[index].challenges[0].code });

test("a milestone starts with the learner's work on the one before, once that is done", () => {
  expect(start({ "a/build": { board: own, code: "mine", done: true } }, 1)).toEqual({ board: own, code: "mine" });
  expect(start({ "a/build": { board: own, code: "mine", done: false } }, 1)).toEqual(model(1));
  expect(start({}, 1)).toEqual(model(1));
  // Work on this milestone or a later one has nothing to do with how it starts.
  expect(start({ "a/build": { board: own, code: "mine", done: true } }, 0)).toEqual(model(0));
  expect(start({ "a/build": { board: own, code: "mine", done: true } }, 2)).toEqual(model(2));
});

test("what the learner did not touch comes from further back", () => {
  const first = { board: own, code: "mine", done: true };
  expect(start({ "a/build": first, "b/build": { code: "more", done: true } }, 2)).toEqual({ board: own, code: "more" });
  const other = layout(["button e50"]);
  expect(start({ "a/build": first, "b/build": { board: other, done: true } }, 2)).toEqual({ board: other, code: "mine" });
  expect(start({ "a/build": { code: "", done: true } }, 1)).toEqual({ board: model(0).board, code: "" });
});

test("work that was taken back does not count, though it was done once", () => {
  expect(start({ "a/build": { done: true } }, 1)).toEqual(model(1));
});

test("a step is done when all its challenges are", () => {
  const two = step("s", "button e40", "", ["x", "y"]);
  const is = (...done: string[]) => isDone({ learn: Object.fromEntries(done.map((key) => [key, { done: true, hints: 0 }])) }, two);
  expect([is(), is("s/x"), is("s/y"), is("s/x", "s/y")]).toEqual([false, false, false, true]);
  expect([workKey(two), workKey(two, two.challenges[1])]).toEqual(["s/x", "s/y"]);
});
