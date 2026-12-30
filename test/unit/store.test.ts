import { afterEach, expect, test, vi } from "vitest";
import { addPart, emptyBoard } from "../../src/circuit/board.ts";
import { EXAMPLE } from "../../src/worker/example.ts";

const KEY = "embedded-arena-v1";

/** The store as a page that has just loaded sees it. */
async function open(saved?: unknown) {
  const kept = new Map<string, string>(saved === undefined ? [] : [[KEY, typeof saved === "string" ? saved : JSON.stringify(saved)]]);
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
  vi.resetModules();
  const store = await import("../../src/state/store.ts");
  return { store, reload: () => open(JSON.parse(kept.get(KEY)!)) };
}
afterEach(() => vi.unstubAllGlobals());

test("a new bench has a Pico and the blink example, in C", async () => {
  const { store } = await open();
  expect(store.getState()).toMatchObject({ version: 1, bench: { board: emptyBoard(), code: EXAMPLE, language: "c" } });
});

test("the board, the program and its language survive a reload, beside the settings", async () => {
  const { store, reload } = await open({ version: 1, settings: { theme: "light" } });
  const board = addPart(emptyBoard(), { kind: "led", color: "blue" }, ["e30", "e31"]);
  store.patchBench({ board });
  store.patchBench({ code: "int main() {}", language: "cpp" });
  const { store: again } = await reload();
  expect(again.getState().bench).toEqual({ board, code: "int main() {}", language: "cpp" });
  expect(again.getState().settings).toEqual({ theme: "light", textScale: 1 });
});

test("an empty program stays empty, and damaged data gives a fresh bench", async () => {
  const { store } = await open({ bench: { board: { parts: [{ kind: "led" }] }, code: "", language: "rust" } });
  expect(store.getState().bench).toEqual({ board: emptyBoard(), code: "", language: "c" });
  const damaged = await open({ bench: { board: 3, code: 4 } });
  expect(damaged.store.getState().bench).toEqual({ board: emptyBoard(), code: EXAMPLE, language: "c" });
  expect((await open("{not json")).store.getState().settings.theme).toBe("system");
});

test("work on a challenge is kept beside the bench, and starts out untouched", async () => {
  const { store, reload } = await open();
  expect(store.workOn(store.getState(), "a/b")).toEqual({ done: false, hints: 0 });
  const board = addPart(emptyBoard(), { kind: "led", color: "red" }, ["e30", "e31"]);
  store.patchWork("a/b", { board, code: "", hints: 1 });
  store.patchWork("a/b", { done: true });
  store.patchWork("c/d", { hints: 2 });
  const { store: again } = await reload();
  expect(again.getState().learn).toEqual({ "a/b": { board, code: "", done: true, hints: 1 }, "c/d": { done: false, hints: 2 } });
});

test("damaged work is mended piece by piece", async () => {
  const saved = { learn: { a: null, b: { board: 7, code: 3, done: "yes", hints: -1 }, c: { hints: 1.5 }, d: { hints: "2" }, e: { hints: 0, done: 1 }, f: { hints: 1 } } };
  const { store } = await open(saved);
  const none = { done: false, hints: 0 };
  expect(store.getState().learn).toEqual({ a: none, b: { board: emptyBoard(), ...none }, c: none, d: none, e: none, f: { done: false, hints: 1 } });
  expect((await open({ version: 1 })).store.getState().learn).toEqual({});
});

test("a part of a challenge can be taken back to its start", async () => {
  const { store, reload } = await open({ learn: { a: { code: "x", board: emptyBoard(), done: true, hints: 1 } } });
  store.patchWork("a", { code: undefined, board: undefined });
  const { store: again } = await reload();
  expect(again.getState().learn.a).toEqual({ done: true, hints: 1 });
});

test("drills are kept beside the rest, and damaged ones are mended", async () => {
  const { store, reload } = await open();
  expect(store.getState().drills).toEqual({ cards: {}, best: 0 });
  const drills = { cards: { a: { box: 1, due: 5 } }, best: 4 };
  store.update((s) => ({ ...s, drills }));
  const { store: again } = await reload();
  expect(again.getState().drills).toEqual(drills);
  expect((await open({ drills: { cards: 3, best: "x" } })).store.getState().drills).toEqual({ cards: {}, best: 0 });
});

test("the choices of Sprint are kept beside the rest, up to the first damaged one", async () => {
  const { store, reload } = await open();
  expect(store.getState().sprint).toEqual([]);
  store.update((s) => ({ ...s, sprint: [{ do: "join" }, { do: "refine", pick: 1 }] }));
  const { store: again } = await reload();
  expect(again.getState().sprint).toEqual([{ do: "join" }, { do: "refine", pick: 1 }]);
  expect((await open({ sprint: 3 })).store.getState().sprint).toEqual([]);
});

test("what was done on the Office page is kept, and what is damaged in it is dropped", async () => {
  const { store, reload } = await open();
  const { finish, keepSheet } = await import("../../src/state/office.ts");
  expect(store.getState().office).toEqual({ done: [], sheets: {} });
  store.patchOffice((office) => finish(finish(finish(office, "a"), "b"), "a"));
  store.patchOffice((office) => keepSheet(keepSheet(office, "s", { A1: "=B1" }), "t", { B2: "" }));
  const { store: again } = await reload();
  expect(again.getState().office).toEqual({ done: ["a", "b"], sheets: { s: { A1: "=B1" }, t: { B2: "" } } });
  again.patchOffice((office) => keepSheet(office, "s"));
  expect(again.getState().office.sheets).toEqual({ t: { B2: "" } });

  const saved = { done: ["a", 1, null], sheets: { s: { A1: "x", B2: 3, "?": "x", A0: "x", A100: "x", ZZ99: "y", AAA1: "x" }, t: null, u: ["x"], v: "x" } };
  expect((await open({ office: saved })).store.getState().office).toEqual({ done: ["a"], sheets: { s: { A1: "x", ZZ99: "y" } } });
  for (const office of [null, "x", [1], { done: "a", sheets: [["x"]] }, { sheets: null }]) expect((await open({ office })).store.getState().office).toEqual({ done: [], sheets: {} });
});
