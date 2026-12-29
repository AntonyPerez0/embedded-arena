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
