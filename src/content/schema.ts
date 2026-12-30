// What a module of the course looks like in content/*.yaml, and the check that a file is one.
import { BoardError, LED_COLORS, MAX_TILT, METER_MODES, type Board, type LedColor, type MeterMode } from "../circuit/board.ts";
import { layout } from "./layout.ts";

type Range = [number, number];
export type Language = "c" | "cpp";
/** What a finger can press, cover, warm, tap or hold. */
export const TOUCHED = ["button", "ldr", "ntc", "thermometer", "accelerometer", "motor"] as const;
export type Touched = (typeof TOUCHED)[number];

/**
 * One thing that a check does to the bench, or expects of it. They happen in order, from the moment the Pico starts.
 * `src/grader/grade.ts` says what each one means.
 */
export type Check =
  | { wait: number }
  | { press: Touched }
  | { release: Touched }
  /** Turn the knob: 0 is at its left end, 1 at its right. */
  | { turn: number }
  /** Lean the accelerometer to the right and towards the learner, in degrees. */
  | { tilt: Range }
  | { send: string }
  | { lit: LedColor; mA?: Range; for?: number }
  | { dark: LedColor; for?: number }
  /** Wait until an LED comes on, for at most some ms. */
  | { lights: LedColor; within: number }
  | { pattern: string[]; times: number }
  | { flashes: LedColor; times: number; ms: number }
  /** The next line on the console. A final "*" stands for any rest, and `between` is where the first number in that rest has to be. */
  | { prints: string; between?: Range }
  /** A line that comes at some time within some ms. Other lines may come before it. */
  | { later: string; within: number }
  | { quiet: number }
  | { meter: MeterMode; across: "resistor" | "led"; reads: Range }
  /** What a pin does on its wire: how often it goes up each second, and for how much of the time it is high, in percent. */
  | { pulses: string; hertz: number; duty?: number }
  /** A point that must not change its level at all, not even for a microsecond. */
  | { steady: string; for: number }
  /** The longest time that a pin is high within some ms, in ms. It has to go high at least once. */
  | { longest: string; below: number; for: number }
  /** A pin that goes up every so many ms, and each time at most `within` ms early or late. */
  | { rhythm: string; every: number; within: number; for: number }
  /** A FreeRTOS task: how often it starts its work, in ms, or its share of the core's time, in percent. */
  | { task: string; every: number; for: number }
  | { task: string; share: Range; for: number }
  /** Tasks that start their work one after the other, in this order, again and again. Others may run in between. */
  | { order: string[]; for: number }
  /** What an analyzer reads on a wire within some ms. */
  | { uart: string; baud: number; says: string; for: number }
  | { volts: string; reads: Range }
  /** The highest voltage at a point within some ms. */
  | { peak: string; below: number; for: number }
  /** Degrees, hertz, and turns a second. */
  | { servo: number }
  | { tone: number }
  | { motor: Range };

export type Challenge = {
  id: string;
  task: string;
  /** What is on the bench at the start, one line for each part or wire. See layout.ts. */
  bench: string[];
  /** The program at the start. A challenge without one is solved with the bench alone. */
  code?: string;
  solution: { bench: string[]; code?: string };
  hints: string[];
  check: Check[];
};
export type Step = { id: string; title: string; lesson: string; challenges: Challenge[] };
export type Module = { number: number; phase: number; title: string; summary: string; language: Language; steps: Step[] };
/** A guided build. Each step is a milestone with one challenge, which starts where the solution of the last one ended. */
export type Project = { id: string; title: string; summary: string; language: Language; steps: Step[] };

export const PHASES = ["First light", "C for embedded", "Talking to the metal", "Buses", "Finding faults", "Real time", "C++ for embedded", "Professional practice"];

export const STEPS = { min: 3, max: 6 };
export const CHALLENGES = { min: 1, max: 3 };

/** One state of a pattern: the LEDs that are lit, by colour, and for how long in ms. "red+yellow 200" or "off 500". */
export function readState(text: string): { lit: LedColor[]; ms: number } | null {
  const [, names, ms] = /^([a-z+]+) (\d+)$/.exec(text) ?? [];
  if (!names || Number(ms) === 0) return null;
  const lit = names === "off" ? [] : (names.split("+") as LedColor[]);
  return lit.every((name) => LED_COLORS.includes(name)) ? { lit, ms: Number(ms) } : null;
}

export const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
const isCount = (value: unknown) => Number.isInteger(value) && (value as number) > 0;
const isAmount = (value: unknown) => typeof value === "number" && value > 0;
const isColor = (value: unknown) => LED_COLORS.includes(value as LedColor);
const isTouched = (value: unknown) => TOUCHED.includes(value as Touched);
const isWithin = (low: number, high: number) => (value: unknown) => typeof value === "number" && value >= low && value <= high;
const isRange = (value: unknown) => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) && value[0] < value[1];
const isMissingOr = (test: (value: unknown) => boolean) => (value: unknown) => value === undefined || test(value);

/** Each kind of check by the key that names it, with a test for every key that it may have. */
const KINDS: Record<string, Record<string, (value: unknown) => boolean>> = {
  wait: { wait: isCount },
  press: { press: isTouched },
  release: { release: isTouched },
  turn: { turn: isWithin(0, 1) },
  tilt: { tilt: (v) => Array.isArray(v) && v.length === 2 && v.every(isWithin(-MAX_TILT, MAX_TILT)) },
  send: { send: (v) => typeof v === "string" && v !== "" },
  lit: { lit: isColor, mA: isMissingOr(isRange), for: isMissingOr(isCount) },
  dark: { dark: isColor, for: isMissingOr(isCount) },
  pattern: { pattern: (v) => Array.isArray(v) && v.length > 1 && v.every((state) => typeof state === "string" && readState(state) !== null), times: isCount },
  lights: { lights: isColor, within: isCount },
  flashes: { flashes: isColor, times: isCount, ms: isCount },
  prints: { prints: isText, between: isMissingOr(isRange) },
  later: { later: isText, within: isCount },
  quiet: { quiet: isCount },
  meter: { meter: (v) => v !== "off" && METER_MODES.includes(v as MeterMode), across: (v) => v === "resistor" || v === "led", reads: isRange },
  pulses: { pulses: isText, hertz: isCount, duty: isMissingOr(isWithin(1, 99)) },
  steady: { steady: isText, for: isCount },
  longest: { longest: isText, below: isAmount, for: isCount },
  rhythm: { rhythm: isText, every: isCount, within: isAmount, for: isCount },
  every: { task: isText, every: isCount, for: isCount },
  share: { task: isText, share: isRange, for: isCount },
  order: { order: (v) => Array.isArray(v) && v.length > 1 && v.every(isText), for: isCount },
  uart: { uart: isText, baud: isCount, says: isText, for: isCount },
  volts: { volts: isText, reads: isRange },
  peak: { peak: isText, below: isCount, for: isCount },
  servo: { servo: isWithin(0, 180) },
  tone: { tone: isCount },
  motor: { motor: isRange },
};
/** The checks that only do something. A challenge needs at least one that expects something. */
const ACTIONS = ["wait", "press", "release", "send", "turn", "tilt"];

const kindOf = (check: object) => Object.keys(KINDS).find((kind) => kind in check);

function isCheck(check: unknown): check is Check {
  if (typeof check !== "object" || check === null) return false;
  const kind = kindOf(check);
  if (kind === undefined) return false;
  const tests = KINDS[kind];
  const values = check as Record<string, unknown>;
  return Object.keys(values).every((key) => key in tests) && Object.entries(tests).every(([key, test]) => test(values[key]));
}

export function need(condition: unknown, where: string, what: string): asserts condition {
  if (!condition) throw new Error(`${where}: ${what}`);
}

export function list(value: unknown, { min, max }: { min: number; max: number }, where: string, what: string): unknown[] {
  need(Array.isArray(value) && value.length >= min && value.length <= max, where, `needs ${min} to ${max} ${what}`);
  return value;
}

export const object = (value: unknown, where: string) => {
  need(typeof value === "object" && value !== null, where, "is not an object");
  return value as Record<string, unknown>;
};

export function texts(value: Record<string, unknown>, keys: string[], where: string) {
  for (const key of keys) need(isText(value[key]), where, `needs ${key}`);
}

export function unique(items: { id: string }[], where: string) {
  const ids = items.map(({ id }) => id);
  need(new Set(ids).size === ids.length, where, "uses an id twice");
}

function bench(value: unknown, where: string): Board {
  need(Array.isArray(value) && value.every(isText), where, "bench is a list of lines");
  try {
    return layout(value);
  } catch (error) {
    if (!(error instanceof BoardError)) throw error;
    throw new Error(`${where}: ${error.message}`);
  }
}

function readChallenge(data: unknown, where: string): Challenge {
  const raw = object(data, where);
  texts(raw, ["id", "task"], where);
  const at = `${where}/${raw.id as string}`;
  const solution = object(raw.solution, at);
  bench(raw.bench, at);
  bench(solution.bench, `${at} solution`);
  need(raw.code === undefined ? solution.code === undefined : isText(raw.code) && isText(solution.code), at, "needs code both at the start and in the solution, or in neither");
  need(Array.isArray(raw.hints) && raw.hints.length > 0 && raw.hints.every(isText), at, "needs hints");
  need(Array.isArray(raw.check), at, "needs a check");
  for (const check of raw.check as unknown[]) need(isCheck(check), at, `has a check that makes no sense: ${JSON.stringify(check)}`);
  need((raw.check as Check[]).some((check) => !ACTIONS.includes(kindOf(check)!)), at, "has a check that expects nothing");
  return raw as Challenge;
}

function readLanguage({ language = "c" }: Record<string, unknown>, where: string): Language {
  need(language === "c" || language === "cpp", where, "is in no known language");
  return language;
}

/** A project from the data of one file in content/projects/. Throws with the place and what is wrong. */
export function readProject(data: unknown): Project {
  const raw = object(data, "project");
  texts(raw, ["id", "title", "summary"], "project");
  const where = `project ${raw.id as string}`;
  let start = object(raw.start, where);
  const steps = list(raw.milestones, STEPS, where, "milestones").map((item) => {
    const { id, title, lesson, ...rest } = object(item, where);
    texts({ id, title, lesson }, ["id", "title", "lesson"], where);
    const challenge = readChallenge({ ...rest, id: "build", bench: start.bench, code: start.code }, `${where}/${id as string}`);
    start = challenge.solution;
    return { id, title, lesson, challenges: [challenge] } as Step;
  });
  unique(steps, where);
  return { ...raw, language: readLanguage(raw, where), steps } as Project;
}

/** A module from the data of one file in content/. Throws with the place and what is wrong. */
export function readModule(data: unknown): Module {
  const raw = object(data, "module");
  texts(raw, ["title", "summary"], "module");
  const where = `module ${String(raw.number)}`;
  need(isCount(raw.number), where, "needs a number");
  need(isCount(raw.phase) && (raw.phase as number) <= PHASES.length, where, "is in no known phase");
  const steps = list(raw.steps, STEPS, where, "steps").map((item) => {
    const step = object(item, where);
    texts(step, ["id", "title", "lesson"], where);
    const at = `${where}/${step.id as string}`;
    const challenges = list(step.challenges, CHALLENGES, at, "challenges").map((challenge) => readChallenge(challenge, at));
    unique(challenges, at);
    return { ...step, challenges } as Step;
  });
  unique(steps, where);
  return { ...raw, language: readLanguage(raw, where), steps } as Module;
}
