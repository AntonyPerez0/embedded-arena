import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { emptyBoard } from "../../src/circuit/board.ts";
import type { BenchWorker, Start } from "../../src/worker/client.ts";
import type { Request } from "../../src/worker/protocol.ts";

type Agreement = typeof import("../../src/state/agreement.ts");
const NOW = "2026-12-30T12:00:00.000Z";

let kept: Map<string, string>;
let agreement: Agreement;
let asked: number;
/** A page that was just opened, in the same browser. */
async function openPage(): Promise<Agreement> {
  vi.resetModules();
  const page: Agreement = await import("../../src/state/agreement.ts");
  page.setQuestion(() => void asked++);
  return page;
}
const blocked = () => {
  throw new DOMException("blocked", "SecurityError");
};

beforeEach(async () => {
  kept = new Map();
  asked = 0;
  vi.useFakeTimers({ now: new Date(NOW) });
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
  agreement = await openPage();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("an answer counts for its version of the terms and the ones before it", () => {
  const answer = JSON.stringify({ version: 2, date: NOW });
  expect([1, 2, 3].map((version) => agreement.accepts(answer, version))).toEqual([true, true, false]);
  expect(agreement.accepts(JSON.stringify({ version: agreement.TERMS_VERSION, date: NOW }))).toBe(true);
  expect(agreement.accepts(JSON.stringify({ version: agreement.TERMS_VERSION - 1, date: NOW }))).toBe(false);
});

test("who accepted the terms of 30 December 2026 is not asked again", () => {
  // Raising the version asks everyone again. Change this only together with terms that matter to people.
  expect(agreement.TERMS_VERSION).toBe(1);
});

test("a damaged answer is none", () => {
  const damaged = [null, "", "{", "null", "7", "[]", "{}", '"yes"', { version: 1 }, { date: NOW }, { version: "1", date: NOW }, { version: 1.5, date: NOW }, { version: 1, date: "soon" }, { version: 1, date: 5 }, { version: 1, date: null }];
  for (const answer of damaged) expect(agreement.accepts(typeof answer === "object" && answer ? JSON.stringify(answer) : answer, 1), JSON.stringify(answer)).toBe(false);
});

test("a yes is saved on its own, with its version and date, and is not asked for again", async () => {
  const run = agreement.requireAgreement();
  expect(asked).toBe(1);
  expect(kept.size).toBe(0);
  agreement.answerAgreement(true);
  expect(await run).toBe(true);
  expect([...kept]).toEqual([["embedded-arena-agreement", JSON.stringify({ version: agreement.TERMS_VERSION, date: NOW })]]);
  expect(await agreement.requireAgreement()).toBe(true);
  expect(await (await openPage()).requireAgreement()).toBe(true);
  expect(asked).toBe(1);
  // What is saved decides, not what this page remembers.
  kept.clear();
  expect(agreement.hasAgreed()).toBe(false);
});

test("a no saves nothing, and the next run asks again", async () => {
  const run = agreement.requireAgreement();
  agreement.answerAgreement(false);
  expect(await run).toBe(false);
  expect(kept.size).toBe(0);
  const next = agreement.requireAgreement();
  expect(asked).toBe(2);
  agreement.answerAgreement(true);
  expect(await next).toBe(true);
});

test("one question at a time: what else wants to run meanwhile does not", async () => {
  const first = agreement.requireAgreement();
  expect(await agreement.requireAgreement()).toBe(false);
  expect(asked).toBe(1);
  agreement.answerAgreement(true);
  expect(await first).toBe(true);
});

test("an answer that nobody waits for is not saved", () => {
  agreement.answerAgreement(true);
  expect(kept.size).toBe(0);
  expect(agreement.hasAgreed()).toBe(false);
});

test("without a dialog nothing runs", async () => {
  agreement.setQuestion(null);
  expect(await agreement.requireAgreement()).toBe(false);
});

test("a yes in another tab counts here at once", async () => {
  const other = await openPage();
  const run = other.requireAgreement();
  other.answerAgreement(true);
  await run;
  expect(await agreement.requireAgreement()).toBe(true);
  expect(asked).toBe(1);
});

test.each([
  ["blocked", { getItem: blocked, setItem: blocked }],
  ["full", { getItem: () => null, setItem: blocked }],
])("with storage %s a yes counts until the page closes", async (_, storage) => {
  vi.stubGlobal("localStorage", storage);
  expect(agreement.hasAgreed()).toBe(false);
  const run = agreement.requireAgreement();
  agreement.answerAgreement(true);
  expect(await run).toBe(true);
  expect(await agreement.requireAgreement()).toBe(true);
  expect(asked).toBe(1);
  expect((await openPage()).hasAgreed()).toBe(false);
});

test("whatever compiles a program waits for the yes, and a bench without one does not", async () => {
  const sent: string[] = [];
  vi.stubGlobal("Worker", class {
    postMessage = (request: Request) => void sent.push(request.type);
    terminate = () => {};
  });
  const { openWorker } = await import("../../src/worker/client.ts");
  const worker: BenchWorker = openWorker(() => {});
  let started = 0;
  const start = (request: Start) => worker.start(request, () => void started++);
  const check: Start = { type: "check", id: "a", board: emptyBoard(), language: "c", checks: [] };
  await start(check);
  worker.send({ type: "stop" });
  expect([asked, started, ...sent]).toEqual([0, 1, "check", "stop"]);
  sent.length = started = 0;

  const programs: Start[] = [{ type: "run", code: "", language: "c" }, { type: "run", code: "", language: "c", debug: true }, { type: "export", code: "", language: "cpp" }, { ...check, code: "" }];
  // openPage loaded the module that client.ts uses too.
  const page: Agreement = await import("../../src/state/agreement.ts");
  for (const [i, request] of programs.entries()) {
    const run = start(request);
    expect(asked).toBe(i + 1);
    page.answerAgreement(false);
    await run;
  }
  expect([started, ...sent]).toEqual([0]);
  const run = start(programs[0]);
  page.answerAgreement(true);
  await run;
  for (const request of programs.slice(1)) await start(request);
  expect([asked, started, ...sent]).toEqual([5, 4, "run", "run", "export", "check"]);
});
