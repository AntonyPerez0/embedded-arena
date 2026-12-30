// What a drill of Deathmatch looks like in content/drills/*.yaml, the check that a file holds drills, and how an answer is judged.
import { E12, formatOhms } from "../circuit/catalog.ts";
import { COLUMNS, type ScopeFrame } from "../instruments/scope.ts";
import { isText, list, need, object, texts, unique, type Check } from "./schema.ts";

/** Each kind of drill, with its name and how it is answered: with a number, a line of the code, or one of some choices. */
export const DRILL_KINDS = {
  register: { title: "Predict the register value", asks: "number" },
  race: { title: "Spot the race", asks: "line" },
  scope: { title: "Read the scope trace", asks: "choice" },
  resistor: { title: "Pick the resistor", asks: "choice" },
  volatile: { title: "Find the volatile bug", asks: "line" },
  interview: { title: "Interview questions", asks: "choice" },
} as const;
export type DrillKind = keyof typeof DRILL_KINDS;

type Common = {
  id: string;
  kind: DrillKind;
  prompt: string;
  /** Why the answer is right, shown after every answer. */
  why: string;
  code?: string;
  /** What proves the answer in test/firmware/drills.test.ts. */
  proof: Proof;
};
export type Drill = Common &
  (
    | { asks: "number"; answer: number }
    /** `lines` are all right, counted from 1. `fix` stands in for the lines `from` to `to`. */
    | { asks: "line"; lines: number[]; fix: string; from: number; to: number }
    | { asks: "choice"; answer: string; wrong: string[]; scope?: Screen }
  );

/** How the scope is set. `alt` says what the screen shows to someone who cannot see it, without the answer. The trigger is on channel 1. */
export type Screen = { seconds: number; volts: [number, number]; shift: [number, number]; level: number; falling?: boolean; alt: string };

export type Proof = {
  /** The program around the drill's code, which goes where a line says CODE. */
  rig?: string;
  /** The expression that the learner has to predict. */
  value?: string;
  /** The line that the program prints when it is right. */
  prints?: string;
  /** The circuit. In a resistor drill "?" stands for the value. */
  bench?: string[];
  /** What a circuit with the right resistor passes, and with a wrong one does not. */
  check?: Check[];
  /** The program that makes a scope's picture, what happens before it is taken, and what the answer is measured by. */
  program?: string;
  before?: Check[];
  measure?: string;
};

/** Ends a line that is a right answer, and is part of what the fix replaces. */
const RIGHT = /\s*\/\/!$/;
/** Ends a line that only the fix replaces. */
const REPLACED = /\s*\/\/-$/;
const WRONG_ANSWERS = { min: 2, max: 4 };

/** Code whose right lines and replaced lines carry marks, without the marks. */
export function readLines(marked: string, fix: string, where: string) {
  const lines = marked.trimEnd().split("\n");
  const numbers = (mark: RegExp) => lines.flatMap((line, i) => (mark.test(line) ? [i + 1] : []));
  const right = numbers(RIGHT);
  need(right.length > 0, where, "marks no line as the answer");
  const replaced = [...right, ...numbers(REPLACED)];
  return { code: lines.map((line) => line.replace(RIGHT, "").replace(REPLACED, "")).join("\n"), lines: right, fix, from: Math.min(...replaced), to: Math.max(...replaced) };
}

function readChoice(raw: Record<string, unknown>, kind: DrillKind, where: string) {
  let all = [raw.answer, ...list(raw.wrong, WRONG_ANSWERS, where, "wrong answers")];
  if (kind === "resistor") {
    need(all.every((ohms) => E12.includes(ohms as number)), where, "has a resistor that is not on the bench");
    all = all.map((ohms) => formatOhms(ohms as number));
  }
  need(all.every(isText), where, "has an answer that is not text");
  need(new Set(all).size === all.length, where, "has the same answer twice");
  const [answer, ...wrong] = all as string[];
  return { answer, wrong, scope: raw.scope as Screen | undefined };
}

function readDrill(item: unknown, kind: DrillKind, file: string): Drill {
  const raw = object(item, file);
  texts(raw, ["id", "prompt", "why"], file);
  const where = `${file}/${raw.id as string}`;
  const { asks } = DRILL_KINDS[kind];
  const common = { id: raw.id, kind, prompt: raw.prompt, why: raw.why, proof: raw.proof ?? {}, ...(raw.code !== undefined && { code: (raw.code as string).trimEnd() }) } as Common;
  if (asks === "choice") {
    need(kind !== "scope" || raw.scope !== undefined, where, "needs scope");
    return { ...common, asks, ...readChoice(raw, kind, where) };
  }
  texts(raw, ["code"], where);
  if (asks === "number") {
    need(Number.isInteger(raw.answer), where, "needs a whole number as its answer");
    return { ...common, asks, answer: raw.answer as number };
  }
  texts(raw, ["fix"], where);
  return { ...common, asks, ...readLines(raw.code as string, (raw.fix as string).trimEnd(), where) };
}

/** The drills of one file in content/drills/. Throws with the place and what is wrong. */
export function readDrills(data: unknown): Drill[] {
  const raw = object(data, "drills");
  need(Object.keys(DRILL_KINDS).includes(raw.kind as string), "drills", "are of no known kind");
  const kind = raw.kind as DrillKind;
  const drills = list(raw.drills, { min: 1, max: Infinity }, `drills ${kind}`, "drills").map((item) => readDrill(item, kind, `drills ${kind}`));
  unique(drills, `drills ${kind}`);
  return drills;
}

/** The code of a line drill with its fix in place. */
export function repaired({ code, fix, from, to }: { code?: string; fix: string; from: number; to: number }): string {
  const lines = code!.split("\n");
  return [...lines.slice(0, from - 1), fix, ...lines.slice(to)].join("\n");
}

/** A whole number as C writes it: 79, -4, 0x4F or 0b1001. Spaces, _ and ' may group the digits. Null when it is none. */
export function readNumber(text: string): number | null {
  const [, minus, digits] = /^(-?)(0x[\da-f]+|0b[01]+|\d+)$/i.exec(text.replace(/[\s_']/g, "")) ?? [];
  if (digits === undefined) return null;
  return minus ? -Number(digits) : Number(digits);
}

/** Whether an answer is right: the typed number, the number of the line, or the text of the choice. */
export function isRight(drill: Drill, given: string): boolean {
  switch (drill.asks) {
    case "number": return readNumber(given) === drill.answer;
    case "line": return drill.lines.includes(Number(given));
    case "choice": return given === drill.answer;
  }
}

/** A channel of a recorded screen: so many columns in a row with the same lowest and highest voltage, in hundredths of a volt. */
export type Runs = [columns: number, low: number, high: number][];
export type Picture = [Runs | null, Runs | null];

export function pack(channel: Float32Array | null): Runs | null {
  if (!channel) return null;
  const runs: Runs = [];
  for (let i = 0; i < COLUMNS; i++) {
    const [low, high] = [Math.round(channel[2 * i] * 100), Math.round(channel[2 * i + 1] * 100)];
    const last = runs[runs.length - 1];
    if (last && last[1] === low && last[2] === high) last[0]++;
    else runs.push([1, low, high]);
  }
  return runs;
}

/** What `drawScope` needs to show a recorded screen again. */
export function unpack(picture: Picture, secondsPerDivision: number): ScopeFrame {
  const channels = picture.map((runs) => runs && Float32Array.from(runs.flatMap(([columns, low, high]) => Array.from({ length: columns }, () => [low / 100, high / 100]).flat())));
  return { channels: channels as ScopeFrame["channels"], measures: [null, null], secondsPerDivision, triggered: true, stopped: false };
}
