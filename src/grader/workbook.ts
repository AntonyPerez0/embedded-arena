// Judges a workbook: its formulas, its pivot table and its chart. Every problem is one sentence that says where it is and what to do.
import type { OfficeCheck } from "../content/office.ts";
import { CellError, cellName, functionsIn, meaning, readRange, readsCells, shift, showValue, type Value } from "../office/formula.ts";
import { answer, cellsIn, lastRow, sheetOf, type Chart, type Pivot, type Sheet, type Title, type Workbook } from "../office/sheet.ts";
import { fewest, inWords, sameText } from "./words.ts";

type Of<K extends OfficeCheck["check"]> = Extract<OfficeCheck, { check: K }>;

const missing = (name: string, { sheets }: Workbook): string => `There is no sheet called "${name}". The workbook has ${inWords(sheets.map((sheet) => `"${sheet.name}"`), "and")}. Start again from the starter file, or give the sheet its name back.`;

/** The cells of one row of a sheet as they are shown. */
type Row = string[];
function rowsOf(sheet: Sheet, columns: string): Map<string, Row> {
  const { left, right } = readRange(columns)!;
  const cells = cellsIn(`A1:A${lastRow(sheet)}`).map((_, i) => cellsIn(`${cellName(left, i + 1)}:${cellName(right, i + 1)}`).map((cell) => showValue(sheet.cells.get(cell)?.value ?? null)));
  return new Map(cells.filter(([key]) => key !== "").map((row) => [row[0], row]));
}

export function checkData(book: Workbook, starter: Workbook, { sheet: name, columns }: Of<"data">): string[] {
  const sheet = sheetOf(book.sheets, name);
  if (!sheet) return [missing(name, book)];
  const [now, before] = [rowsOf(sheet, columns), rowsOf(sheetOf(starter.sheets, name)!, columns)];
  const [heads] = before.values();
  const [key] = heads;
  const problems = [...before.values()].flatMap((row) => {
    const own = now.get(row[0]);
    if (!own) return [row === heads ? `Sheet "${name}" has lost its row of headings. ` : `${key} ${row[0]} is missing from the sheet "${name}". `];
    return row.flatMap((value, i) => (own[i] === value ? [] : [`${key} ${row[0]} has "${own[i]}" under ${heads[i]}, and the starter file has "${value}". `]));
  });
  const extra = [...now.keys()].filter((row) => !before.has(row)).map((row) => `The sheet "${name}" has a row "${row}" that is not in the starter file. `);
  const [first, ...others] = [...problems, ...extra];
  return first ? [`${first}Your formulas may be right, but the measured values have to stay as they are.${others.length ? ` Other differences: ${others.length}.` : ""}`] : [];
}

function cellProblem(sheet: Sheet, cell: string, expected: Value, { uses, what }: Of<"formula">): string | undefined {
  const { value, formula } = sheet.cells.get(cell) ?? { value: null };
  if (formula === undefined) {
    if (value === null) return `${cell} is empty. It needs a formula for ${what}.`;
    const shown = showValue(value);
    if (shown.startsWith("=")) return `${cell} has the text ${shown} and not a formula, because the cell is formatted as text. Set its number format to General, then press F2 and Enter.`;
    return `${cell} has "${shown}", typed in by hand. It needs a formula, so that it follows when a reading changes.`;
  }
  if (value === null) return `${cell} has a formula and no result. Open the file, let it calculate, and save it again.`;
  if (value instanceof CellError) return `${cell} shows ${value.code}: ${meaning(value.code)}.`;
  if (uses && !functionsIn(formula).some((name) => uses.includes(name))) return `${cell} has the formula =${formula}, which does not use ${inWords(uses, "or")}.`;
  if (!readsCells(formula)) return `The formula in ${cell} has only typed numbers in it. Let it read the cells.`;
  if (typeof value !== typeof expected || !sameText(showValue(value), showValue(expected))) return `${cell} gives ${showValue(value)}, and it should be ${showValue(expected)}. Look at which cells its formula reads: =${formula}`;
}

/** `home` is the sheet that is meant when `at` names none. */
export function checkFormula(book: Workbook, check: Of<"formula">, home = ""): string[] {
  const name = readRange(check.at)!.sheet ?? home;
  const sheet = sheetOf(book.sheets, name);
  if (!sheet) return [missing(name, book)];
  const cells = cellsIn(check.at);
  const first = readRange(cells[0])!;
  const problems = cells.flatMap((cell) => {
    const { left, top } = readRange(cell)!;
    const expected = answer(book.sheets, name, shift(check.model, left - first.left, top - first.top));
    if (expected instanceof CellError) return [`${cell} cannot be judged, because the cells that it should read have changed. Start again with the values that were there.`];
    return cellProblem(sheet, cell, expected, check) ?? [];
  });
  if (problems.length === 0) return [];
  return [problems.length === cells.length || problems.length === 1 ? problems[0] : `${problems[0]} ${problems.length} of the ${cells.length} cells have a problem. This is the first.`];
}

const HOW: Record<string, string> = { average: "Average", count: "Count", sum: "Sum", max: "Max", min: "Min" };

export function checkPivot(book: Workbook, starter: Workbook, { sheet, rows, columns, value, by }: Of<"pivot">): string[] {
  const last = lastRow(sheetOf(starter.sheets, sheet));
  /** One of the lists of a pivot table should hold one field. */
  const field = (list: string, has: string[], wanted: string) => (has.length === 1 && sameText(has[0], wanted) ? [] : [`${list} should have ${wanted}. It has ${inWords(has, "and") || "nothing"}.`]);
  const judge = ({ source, ...pivot }: Pivot): string[] => {
    const range = source && readRange(source.ref);
    if (!range || !sameText(source.sheet ?? "", sheet)) return [`The pivot table does not read the sheet "${sheet}". Make a new one: click a cell in the log first, then choose Insert, PivotTable.`];
    const short = range.top > 1 || range.bottom < last ? [`The pivot table reads ${sheet}!${source.ref}, and the log goes from row 1 to row ${last}. Choose PivotTable Analyze, Change Data Source.`] : [];
    const [amount] = pivot.values;
    const values = pivot.values.length === 1 && sameText(amount.field, value) && amount.by === by ? [] : [
      `Values should have the ${by} of ${value}. It has ${inWords(pivot.values.map(({ field, by }) => `the ${by} of ${field}`), "and") || "nothing"}.${amount && sameText(amount.field, value) && amount.by !== by ? ` Open Value Field Settings and choose ${HOW[by]}.` : ""}`,
    ];
    return [...short, ...field("Rows", pivot.rows, rows), ...field("Columns", pivot.columns, columns), ...values];
  };
  return fewest(book.pivots.map(judge)) ?? ["There is no pivot table in the workbook. Click a cell in the log, then choose Insert, PivotTable."];
}

const sameCells = (a: string | undefined, b: string) => {
  const [x, y] = [readRange(a ?? ""), readRange(b)!];
  return x !== undefined && sameText(x.sheet ?? "", y.sheet ?? "") && cellsIn(a!).join() === cellsIn(b).join();
};

export function checkChart(book: Workbook, { kinds, from, x, y }: Of<"chart">): string[] {
  const axis = (which: string, { shown, text }: Title, units: string[]) => {
    if (!shown) return [`The ${which} axis has no title. Choose Chart Design, Add Chart Element, Axis Titles.`];
    if (text === "") return [`The ${which} axis still has the title "Axis Title". Click it and type what the axis shows, with its unit.`];
    // A unit is a word of its own: the V in "Average" is none.
    const words = text.split(/[^\p{L}°%]+/u);
    return units.some((unit) => words.includes(unit)) ? [] : [`The title of the ${which} axis is "${text}". It does not say the unit, ${units[0]}.`];
  };
  const judge = (chart: Chart): string[] => {
    const right = chart.series.find((series) => sameCells(series.y, from.y));
    const read = chart.series.flatMap(({ y }) => y?.replaceAll("$", "") ?? []);
    return [
      ...(chart.kinds.some((kind) => kinds.includes(kind)) ? [] : [`The chart is of the type ${inWords(chart.kinds, "and") || "unknown"}. Use ${inWords(kinds, "or")}: the load is a number, and the chart should show how the voltage follows it.`]),
      ...(right ? [] : [`The chart does not show ${from.y}. It shows ${inWords(read, "and") || "nothing"}.`]),
      ...(right && !sameCells(right.x, from.x) ? [`The values along the horizontal axis come from ${right.x?.replaceAll("$", "") ?? "nowhere"}. They should come from ${from.x}.`] : []),
      ...(chart.title.shown && chart.title.text !== "" ? [] : ["The chart has no title of its own. Click the title above the chart and type what the chart shows."]),
      ...axis("horizontal", chart.x, x),
      ...axis("vertical", chart.y, y),
    ];
  };
  return fewest(book.charts.map(judge)) ?? ["There is no chart in the workbook. Select the cells, then choose Insert and a scatter chart."];
}
