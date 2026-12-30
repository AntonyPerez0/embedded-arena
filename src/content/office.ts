// What a file in content/office/*.yaml holds: short lessons with tasks for Excel, Word and PowerPoint, and for the spreadsheet in the page.
import { readRange } from "../office/formula.ts";
import { FILE_KINDS, type FileKind } from "../office/package.ts";
import { isText, list, need, object, texts, unique } from "./schema.ts";

/** What a task expects. The graders in src/grader say what each of them means. `name` is what the learner reads. */
export type OfficeCheck = { name: string } & (
  /** The rows of the log are those of the starter file, in any order. The first column says which row is which. */
  | { check: "data"; sheet: string; columns: string }
  /** Each cell of `at` has a formula that gives what `model` gives, and uses one of the functions when some are named. `model` is written for the first cell. */
  | { check: "formula"; at: string; model: string; uses?: string[]; what: string }
  | { check: "pivot"; sheet: string; rows: string; columns: string; value: string; by: string }
  /** An axis title has to say one of the words of `x` or `y`, which are ways to write its unit. */
  | { check: "chart"; kinds: string[]; from: { x: string; y: string }; x: string[]; y: string[] }
  | { check: "headings"; title: string; one: string[]; two: string[] }
  | { check: "numbers" }
  | { check: "contents" }
  | { check: "captions" }
  /** A change that is tracked: `from` was in the paragraph, and `to` is there instead. */
  | { check: "changed"; paragraph: string; from: string; to: string }
  | { check: "deleted"; paragraph: string }
  /** The other paragraphs that start like this are as they were in the starter file. */
  | { check: "kept"; starts: string; except: string[] }
  | { check: "slides"; titles: string[] }
  | { check: "short"; lines: number; words: number }
  | { check: "shows"; slide: string; figures: string[] }
  | { check: "slideNumbers" }
  | { check: "notes"; slides: string[]; words: number }
);
type CheckKind = OfficeCheck["check"];

export type OfficeTask = {
  id: string;
  title: string;
  lesson: string;
  /** What to do, one thing in each. */
  steps: string[];
  hints: string[];
  checks: OfficeCheck[];
  /** The rows of the spreadsheet in the page. Only its tasks have them. */
  sheet?: string[][];
};
export type OfficeUnit = {
  id: string;
  title: string;
  summary: string;
  /** What the learner drops on the page. A unit without one is done in the page. */
  file?: { kind: FileKind; starter: string };
  tasks: OfficeTask[];
};

type Field = "text" | "texts" | "maybe texts" | "count" | "range" | "cells";
/** What each check needs beside its name. */
const FIELDS: Record<CheckKind, Record<string, Field>> = {
  data: { sheet: "text", columns: "range" },
  formula: { at: "range", model: "text", uses: "maybe texts", what: "text" },
  pivot: { sheet: "text", rows: "text", columns: "text", value: "text", by: "text" },
  chart: { kinds: "texts", from: "cells", x: "texts", y: "texts" },
  headings: { title: "text", one: "texts", two: "texts" },
  numbers: {},
  contents: {},
  captions: {},
  changed: { paragraph: "text", from: "text", to: "text" },
  deleted: { paragraph: "text" },
  kept: { starts: "text", except: "texts" },
  slides: { titles: "texts" },
  short: { lines: "count", words: "count" },
  shows: { slide: "text", figures: "texts" },
  slideNumbers: {},
  notes: { slides: "texts", words: "count" },
};
/** Which files a check can read. */
const FITS: Record<FileKind, CheckKind[]> = {
  xlsx: ["data", "formula", "pivot", "chart"],
  docx: ["headings", "numbers", "contents", "captions", "changed", "deleted", "kept"],
  pptx: ["slides", "short", "shows", "slideNumbers", "notes"],
};

const isRange = (value: unknown) => isText(value) && readRange(value) !== undefined;
const isTexts = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(isText);
const FITTING: Record<Field, (value: unknown) => boolean> = {
  text: isText,
  texts: isTexts,
  "maybe texts": (value) => value === undefined || isTexts(value),
  count: (value) => Number.isInteger(value) && (value as number) > 0,
  range: isRange,
  cells: (value) => isRange((value as { x: unknown } | null)?.x) && isRange((value as { y: unknown }).y),
};

const SOME = { min: 1, max: Infinity };

function readTask(data: unknown, kind: FileKind | undefined): OfficeTask {
  const raw = object(data, "office task");
  texts(raw, ["id", "title", "lesson"], "office task");
  const where = raw.id as string;
  for (const key of ["steps", "hints"]) need(list(raw[key], SOME, where, key).every(isText), where, `has ${key} that are not text`);
  for (const item of list(raw.checks, SOME, where, "checks")) {
    const check = object(item, where);
    texts(check, ["name"], where);
    const fits: string[] = kind ? FITS[kind] : ["formula"];
    need(fits.includes(check.check as string), where, `has a check that does not fit: ${check.check}`);
    for (const [key, field] of Object.entries(FIELDS[check.check as CheckKind])) need(FITTING[field](check[key]), where, `needs ${key} in its check "${check.name}"`);
  }
  if (kind) need(raw.sheet === undefined, where, "has a sheet and a file");
  else {
    const rows = list(raw.sheet, SOME, where, "rows in its sheet");
    need(rows.every((row) => Array.isArray(row) && row.every((cell) => typeof cell === "string")), where, "has a cell that is not text");
  }
  return raw as OfficeTask;
}

/** One file of content/office. Throws with the place and what is wrong. */
export function readUnit(data: unknown): OfficeUnit {
  const raw = object(data, "office unit");
  texts(raw, ["id", "title", "summary"], "office unit");
  const where = raw.id as string;
  if (raw.file !== undefined) {
    const file = object(raw.file, where);
    texts(file, ["starter"], where);
    need((file.kind as string) in FILE_KINDS, where, "has a file of an unknown kind");
    need((file.starter as string).endsWith(`.${file.kind}`), where, "has a starter file of another kind");
  }
  const kind = (raw.file as OfficeUnit["file"])?.kind;
  const tasks = list(raw.tasks, SOME, where, "tasks").map((task) => readTask(task, kind));
  unique(tasks, where);
  return { ...(raw as OfficeUnit), tasks };
}
