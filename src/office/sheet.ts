// A workbook as the grader sees it, whether it comes from a file or from the spreadsheet in the page.
import { CellError, cellName, evaluate, FormulaError, readEntry, readRange, type Source, type Value } from "./formula.ts";

/** `formula` has no = sign. */
export type Cell = { value: Value; formula?: string };
export type Sheet = { name: string; /** By name, such as "B4". An empty cell has none. */ cells: Map<string, Cell> };

export type Pivot = {
  /** The cells that it reads. Null when it reads something else than cells of this workbook. */
  source: { sheet?: string; ref: string } | null;
  rows: string[];
  columns: string[];
  values: { field: string; by: string }[];
};
/** `text` is what was typed. An automatic title, such as "Axis Title", has none. */
export type Title = { shown: boolean; text: string };
export type Chart = {
  /** Such as "scatter" or "bar". */
  kinds: string[];
  title: Title;
  x: Title;
  y: Title;
  /** The cells that each series reads. */
  series: { x?: string; y?: string }[];
};
export type Workbook = { sheets: Sheet[]; pivots: Pivot[]; charts: Chart[] };

const like = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const sheetOf = (sheets: readonly Sheet[], name: string) => sheets.find((sheet) => like(sheet.name, name));

const rowOf = (cell: string) => Number(/\d+$/.exec(cell)![0]);
export const lastRow = (sheet: Sheet | undefined) => Math.max(1, ...[...(sheet?.cells.keys() ?? [])].map(rowOf));

/** Reads cells for a formula that stands on the sheet `home`. */
export const sourceOf = (sheets: readonly Sheet[], home: string, value: (sheet: Sheet, cell: string) => Value): Source => ({
  read: (name, column, row) => {
    const sheet = sheetOf(sheets, name ?? home);
    return sheet && value(sheet, cellName(column, row));
  },
  lastRow: (name) => lastRow(sheetOf(sheets, name ?? home)),
});

/** The answer that a formula would have on a sheet, from the values that the cells have now. */
export const answer = (sheets: readonly Sheet[], home: string, formula: string) => evaluate(formula, sourceOf(sheets, home, (sheet, cell) => sheet.cells.get(cell)?.value ?? null));

/** What a learner typed into a sheet of the page, by cell. */
export type Entries = Record<string, string>;
/** Works out a sheet. `problems` has the formulas that cannot be read, by cell. */
export function calculate(name: string, entries: Entries): { sheet: Sheet; problems: Record<string, string> } {
  const problems: Record<string, string> = {};
  const sheet: Sheet = { name, cells: new Map() };
  const busy = new Set<string>();
  const valueOf = (cell: string): Value => {
    const known = sheet.cells.get(cell);
    if (known) return known.value;
    const typed = entries[cell];
    if (typed === undefined) return null;
    if (busy.has(cell)) return new CellError("#CIRC!");
    const entry = readEntry(typed);
    if ("value" in entry) {
      if (entry.value !== null) sheet.cells.set(cell, entry);
      return entry.value;
    }
    busy.add(cell);
    let value: Value;
    try {
      value = evaluate(entry.formula, source);
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      problems[cell] = error.message;
      value = new CellError("#NAME?");
    }
    busy.delete(cell);
    sheet.cells.set(cell, { value, formula: entry.formula });
    return value;
  };
  const source: Source = { ...sourceOf([sheet], name, (_, cell) => valueOf(cell)), lastRow: () => Math.max(1, ...Object.keys(entries).map(rowOf)) };
  Object.keys(entries).forEach(valueOf);
  return { sheet, problems };
}

/** Every cell of a range, from left to right and then down. */
export function cellsIn(text: string): string[] {
  const range = readRange(text);
  if (!range) throw new Error(`${text} is not a range`);
  const { left, right, top, bottom } = range;
  return Array.from({ length: bottom - top + 1 }, (_, r) => Array.from({ length: right - left + 1 }, (_, c) => cellName(left + c, top + r))).flat();
}
