// The lessons and tasks of the Office page: every file in content/office/, in the order of their names, checked.
import { readUnit } from "../content/office.ts";
import { cellName } from "../office/formula.ts";
import type { Entries } from "../office/sheet.ts";

const files = import.meta.glob("../../content/office/*.yaml", { eager: true, import: "default" });
export const UNITS = Object.keys(files).sort().map((name) => readUnit(files[name]));
export const TASKS = UNITS.flatMap((unit) => unit.tasks.map((task, n) => ({ unit, task, n })));

/** The rows of a task's sheet by cell, as if someone had typed them. */
export const entriesOf = (rows: string[][]): Entries =>
  Object.fromEntries(rows.flatMap((row, r) => row.flatMap((text, c) => (text === "" ? [] : [[cellName(c + 1, r + 1), text]]))));
