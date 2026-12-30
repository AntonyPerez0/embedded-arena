// The learner's progress and settings, in localStorage, with a React hook.
import { useSyncExternalStore } from "react";
import { emptyBoard, readBoard, type Board } from "../circuit/board.ts";
import { EXAMPLE } from "../worker/example.ts";
import { readSaved, type Drills } from "./drills.ts";
import { readOffice, type Office } from "./office.ts";
import { readChoices, type Choice } from "./sprint.ts";
import type { Challenge, Language, Step } from "../content/schema.ts";

export type Theme = "system" | "dark" | "light";
export type State = {
  version: 1;
  settings: {
    theme: Theme;
    /** Text size multiplier: 1, 1.125, 1.25 or 1.4. */
    textScale: number;
  };
  /** The free workbench: what is on it, and the program in its editor. */
  bench: { board: Board; code: string; language: Language };
  /** The learner's work on the challenges of the course and the milestones of projects, by "step/challenge". A challenge that was never touched has none. */
  learn: Record<string, Work>;
  /** What Deathmatch remembers. */
  drills: Drills;
  /** Every choice that the learner made in the simulated team of Sprint. `replay` in sprint.ts makes the sprints from them. */
  sprint: Choice[];
  office: Office;
};
/** `board` and `code` are as the learner left them. `hints` counts those that were revealed. */
export type Work = { board?: Board; code?: string; done: boolean; hints: number };

const KEY = "embedded-arena-v1";
const fresh = (): State => ({ version: 1, settings: { theme: "system", textScale: 1 }, bench: { board: emptyBoard(), code: EXAMPLE, language: "c" }, learn: {}, drills: readSaved(undefined), sprint: [], office: readOffice(undefined) });

function readWork(saved: unknown): Work {
  const { board, code, done, hints } = (saved ?? {}) as Partial<Record<keyof Work, unknown>>;
  return {
    ...(board !== undefined && { board: readBoard(board) }),
    ...(typeof code === "string" && { code }),
    done: done === true,
    hints: Number.isInteger(hints) ? Math.max(0, hints as number) : 0,
  };
}

function load(): State {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<State>;
    const base = fresh();
    const { board, code, language } = saved.bench ?? {};
    const bench = { board: readBoard(board), code: typeof code === "string" ? code : base.bench.code, language: language === "cpp" ? language : base.bench.language };
    const learn = Object.fromEntries(Object.entries(saved.learn ?? {}).map(([key, work]) => [key, readWork(work)]));
    return { ...base, ...saved, settings: { ...base.settings, ...saved.settings }, bench, learn, drills: readSaved(saved.drills), sprint: readChoices(saved.sprint), office: readOffice(saved.office) };
  } catch {
    return fresh();
  }
}

let state = load();
const listeners = new Set<() => void>();

export const getState = () => state;

export function update(change: (s: State) => State) {
  state = change(state);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage is full or blocked, so progress lasts for this visit only.
  }
  listeners.forEach((listener) => listener());
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(state));
}

export function patchSettings(patch: Partial<State["settings"]>) {
  update((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
}

export function patchOffice(change: (office: Office) => Office) {
  update((s) => ({ ...s, office: change(s.office) }));
}

export function patchBench(patch: Partial<State["bench"]>) {
  update((s) => ({ ...s, bench: { ...s.bench, ...patch } }));
}

const UNTOUCHED: Work = { done: false, hints: 0 };
export const workOn = (s: Pick<State, "learn">, key: string): Work => s.learn[key] ?? UNTOUCHED;
/** Where the work on a step's challenge is kept. A milestone of a project has only one. */
export const workKey = (step: Step, challenge: Challenge = step.challenges[0]) => `${step.id}/${challenge.id}`;
export const isDone = (s: Pick<State, "learn">, step: Step) => step.challenges.every((challenge) => workOn(s, workKey(step, challenge)).done);

export function patchWork(key: string, patch: Partial<Work>) {
  update((s) => ({ ...s, learn: { ...s.learn, [key]: { ...workOn(s, key), ...patch } } }));
}
