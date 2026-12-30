import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { readUnit, type OfficeCheck, type OfficeUnit } from "../../src/content/office.ts";
import { checkNotes, checkShort, checkShows, checkSlideNumbers, checkSlides } from "../../src/grader/deck.ts";
import { checkCaptions, checkChanged, checkContents, checkDeleted, checkHeadings, checkKept, checkNumbers } from "../../src/grader/document.ts";
import { gradeFile, gradeSheet } from "../../src/grader/office.ts";
import { inWords } from "../../src/grader/words.ts";
import { checkChart, checkData, checkFormula, checkPivot } from "../../src/grader/workbook.ts";
import type { Block, Paragraph, WordDocument } from "../../src/office/docx.ts";
import { functionsIn, shift, type Value } from "../../src/office/formula.ts";
import { readDeck, type Deck, type Slide } from "../../src/office/pptx.ts";
import { answer, calculate, cellsIn, type Chart, type Entries, type Pivot, type Workbook } from "../../src/office/sheet.ts";
import { readWorkbook } from "../../src/office/xlsx.ts";
import { edit, sample, starter, unit, type Bytes } from "../office/help.ts";

const FILES = ["2-excel", "3-word", "4-powerpoint"];
type Of<K extends OfficeCheck["check"]> = Extract<OfficeCheck, { check: K }>;
/** What the tasks of a unit say about a file, without the checks that pass. */
async function problems({ file, tasks }: OfficeUnit, own: Bytes) {
  const theirs = starter(file!.starter);
  const judged = await Promise.all(tasks.map((task) => gradeFile(task, file!.kind, own, theirs)));
  return Object.fromEntries(tasks.map(({ id }, i) => [id, judged[i].flatMap(({ problems }) => problems)]));
}

/** What the grader says when the cells of a check on the sheet Summary have this formula, filled down. `value` is for a formula that only Excel can work out. */
function judgeSummary(book: Workbook, check: Of<"formula">, formula: string, value?: Value) {
  const { cells } = book.sheets.find(({ name }) => name === "Summary")!;
  for (const [i, cell] of cellsIn(check.at).entries()) {
    const own = shift(formula, 0, i);
    cells.set(cell, { formula: own, value: value ?? answer(book.sheets, "Summary", own) });
  }
  return checkFormula(book, check);
}

describe("whole files", () => {
  test.each(FILES)("%s: the starter file passes no task, and the finished file passes all", async (name) => {
    const own = unit(name);
    for (const [id, found] of Object.entries(await problems(own, starter(own.file!.starter)))) expect(found, id).not.toEqual([]);
    for (const [id, found] of Object.entries(await problems(own, sample(`good-${own.file!.starter}`)))) expect(found, id).toEqual([]);
  });

  test("a finished workbook with one mistake is told exactly that", async () => {
    const [excel, good] = [unit("2-excel"), sample("good-test-log.xlsx")];
    const typed = edit(good, "xl/worksheets/sheet3.xml", (text) => text.replace(/<f[^>]*>AVERAGE\(.*?<\/f>/, ""));
    expect((await problems(excel, typed))["excel-formulas"]).toEqual([expect.stringMatching(/^B4 has "3\.27\d+", typed in by hand\./)]);
    const chart = edit(good, "xl/charts/chart1.xml", (text) => text.replace("Load (mA)", "Load"));
    expect((await problems(excel, chart))["excel-chart"]).toEqual(['The title of the horizontal axis is "Load". It does not say the unit, mA.']);
    const pivot = edit(good, "xl/pivotTables/pivotTable1.xml", (text) => text.replace(' subtotal="average"', ""));
    expect((await problems(excel, pivot))["excel-pivot"]).toEqual(["Values should have the average of Vout V. It has the sum of Vout V. Open Value Field Settings and choose Average."]);
  });

  test("a workbook with a wrong range is rejected, at the cell that has it", async () => {
    const found = async (name: string) => (await problems(unit("2-excel"), sample(name)))["excel-formulas"];
    expect(await found("bad-short-range.xlsx")).toEqual(["B6 gives 17.7, and it should be 17.8. Look at which cells its formula reads: =MAX(Log!F2:F120)"]);
    expect(await found("bad-no-dollar.xlsx")).toEqual([expect.stringMatching(/^E7 gives 3\.2723\d+, and it should be 3\.2698\. .*=AVERAGEIF\(Log!D5:D124,D7,Log!E5:E124\) 2 of the 6 cells have a problem/)]);
  });

  test("the log is arranged so that a range that is a row short or has moved gives another result", async () => {
    const book = await readWorkbook(sample("good-test-log.xlsx"));
    const checks = unit("2-excel").tasks.slice(0, 2).flatMap((task) => task.checks).filter((check) => check.check === "formula").filter(({ at }) => at.startsWith("Summary!"));
    expect(checks).toHaveLength(7);
    /** What the grader says when the formula of the check reads these rows of the log. */
    const judge = (check: Of<"formula">, top: number, bottom: number) => judgeSummary(book, check, check.model.replace(/(\$?[A-Z]\$?)2:(\$?[A-Z]\$?)121/g, `$1${top}:$2${bottom}`));
    for (const check of checks) {
      expect(judge(check, 2, 121), check.name).toEqual([]);
      expect(judge(check, 2, 120), `${check.name}, one row short`).toHaveLength(1);
      expect(judge(check, 1, 120), `${check.name}, moved up`).toHaveLength(1);
      // The lowest and the highest value stand in one row, and that is the last: a range that loses only the first row still has them.
      if (!/^(MIN|MAX)/.test(check.model)) expect(judge(check, 3, 122), `${check.name}, moved down`).toHaveLength(1);
    }
  });

  test.each<[at: string, right: string, wrong: string[]]>([
    ["B3", "COUNT(Log!E2:E121)", ["COUNT(Log!E2:E120)", "COUNT(Log!E2:F121)", "COUNT(Log!E2:E121)+1"]],
    ["B4", "AVERAGE(Log!E2:E121)", ["AVERAGE(Log!F2:F121)", "AVERAGE(Log!E2:E120)", "AVERAGE(Log!E2:E121)+0.01"]],
    ["B5", "MIN(Log!E2:E121)", ["MIN(Log!F2:F121)", "MIN(Log!E2:E120)", "MIN(Log!E2:E121)+0.01"]],
    ["B6", "MAX(Log!F2:F121)", ["MAX(Log!E2:E121)", "MAX(Log!F2:F120)", "MAX(Log!F2:F121)+0.1"]],
    ["B7", "AVERAGEIF(Log!C2:C121,60,Log!E2:E121)", ["AVERAGEIF(Log!C2:C121,60,Log!F2:F121)", "AVERAGEIF(Log!D2:D121,100,Log!E2:E121)", "AVERAGEIF(Log!C2:C121,60,Log!E2:E121)+0.01"]],
    ["E4:E9", "AVERAGEIF(Log!$D$2:$D$121,D4,Log!$E$2:$E$121)", ["AVERAGEIF(Log!$D$2:$D$121,D4,Log!$F$2:$F$121)", "AVERAGEIF(Log!D2:D121,D4,Log!E2:E121)", "AVERAGEIF(Log!$D$2:$D$121,D4,Log!$E$2:$E$121)+0.01"]],
  ])("Summary %s: a wrong range fails, and so does a typed number that is added", async (at, right, wrong) => {
    const book = await readWorkbook(sample("good-test-log.xlsx"));
    const check = unit("2-excel").tasks[0].checks.filter((check) => check.check === "formula").find((check) => check.at === `Summary!${at}`)!;
    expect(judgeSummary(book, check, right)).toEqual([]);
    for (const formula of wrong) expect(judgeSummary(book, check, formula), formula).toEqual([expect.stringContaining(", and it should be ")]);
  });

  test("a formula without the function that the step asks for fails, also when its result is right", async () => {
    const book = await readWorkbook(sample("good-test-log.xlsx"));
    const [count, average] = unit("2-excel").tasks[0].checks.filter((check) => check.check === "formula");
    // The first reads the wrong column, which has 120 entries too, and the second gives a typed number.
    for (const formula of ["SUBTOTAL(3,Log!A2:A121)", "120+0*SUBTOTAL(3,Log!E2:E121)"]) expect(judgeSummary(book, count, formula, 120)).toEqual([`B3 has the formula =${formula}, which does not use COUNT, COUNTA or ROWS.`]);
    expect(judgeSummary(book, average, "SUM(Log!E2:E121)/COUNT(Log!E2:E121)")).toEqual([expect.stringContaining("which does not use AVERAGE or SUBTOTAL.")]);
  });

  test("a workbook that was never calculated is told so, and not that its results are 0", async () => {
    const never = edit(sample("good-test-log.xlsx"), "xl/worksheets/sheet3.xml", (text) => text.replace(/(<\/f>)<v>[^<]*<\/v>/g, "$1<v></v>"));
    const found = (await problems(unit("2-excel"), never))["excel-formulas"];
    expect(found).toHaveLength(6);
    expect(found[0]).toBe("B3 has a formula and no result. Open the file, let it calculate, and save it again.");
    for (const problem of found) expect(problem).toContain("has a formula and no result.");
  });

  test("the deck and the lessons give flash the rating of the Pico's W25Q16JV: 100 000 erase cycles for each sector of 4 KB", async () => {
    for (const file of [starter("design-review.pptx"), sample("good-design-review.pptx")]) {
      const lines = (await readDeck(file)).slides.flatMap(({ lines }) => lines);
      expect(lines.filter((line) => line.includes("erase"))).toEqual(["Flash memory wears out: 100 000 erase cycles for each sector of 4 KB"]);
    }
    const sprint = readFileSync("content/sprint/project.yaml", "utf8");
    expect(sprint).toContain("flash is erased in sectors of 4 KB");
    expect(sprint).not.toMatch(/block (is erased|of flash)/);
  });

  test("a document whose changes were accepted has nothing left for a reviewer", async () => {
    const accepted = edit(sample("good-requirements.docx"), "word/document.xml", (text) => text.replace(/<w:del [\s\S]*?<\/w:del>/g, "").replace(/<\/?w:ins\b[^>]*>/g, ""));
    const found = (await problems(unit("3-word"), accepted))["word-changes"];
    expect(found).toEqual([expect.stringContaining("REQ-4 has the new words, but Word did not track the change"), expect.stringContaining("REQ-7 is gone without a trace")]);
  });
});

describe("the spreadsheet in the page", () => {
  const { tasks } = unit("1-practice");
  const fill = (column: string, from: number, to: number, formula: (row: number) => string) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [`${column}${from + i}`, `=${formula(from + i)}`]));
  const SOLUTIONS: Record<string, Entries[]> = {
    "sheet-first-formula": [{ B8: "=AVERAGE(B2:B6)", B9: "=MAX(B2:B6)-MIN(B2:B6)" }],
    "sheet-fill-down": [fill("B", 4, 8, (row) => `A${row}*$B$1/4096`)],
    "sheet-if": [fill("C", 2, 7, (row) => `IF(AND(B${row}>=$E$1,B${row}<=$E$2),"PASS","FAIL")`)],
    "sheet-lookup": [{ ...fill("B", 2, 5, (row) => `VLOOKUP(A${row},$E$2:$F$6,2,FALSE)`), B7: "=SUM(B2:B5)" }, { ...fill("B", 2, 5, (row) => `XLOOKUP(A${row},$E$2:$E$6,$F$2:$F$6)`), B7: "=SUM(B2:B5)" }],
    "sheet-conditions": [{ ...fill("F", 2, 3, (row) => `COUNTIFS($A$2:$A$9,E${row},$B$2:$B$9,"FAIL")`), ...fill("G", 2, 3, (row) => `AVERAGEIF($A$2:$A$9,E${row},$C$2:$C$9)`) }],
  };
  const start = (rows: string[][]): Entries => Object.fromEntries(rows.flatMap((row, r) => row.map((text, c) => [`${"ABCDEFG"[c]}${r + 1}`, text])));

  test.each(tasks)("$id: the last hint solves it, and the start does not", (task) => {
    const judge = (entries: Entries) => gradeSheet(task, calculate("Sheet1", { ...start(task.sheet!), ...entries }).sheet).flatMap(({ problems }) => problems);
    expect(judge({})).toHaveLength(task.checks.length);
    for (const solution of SOLUTIONS[task.id]) expect(judge(solution)).toEqual([]);
    for (const [cell, formula] of Object.entries(SOLUTIONS[task.id][0]).slice(0, 1)) expect(task.hints.at(-1), cell).toContain(formula);
  });

  test("a limit that is not counted is noticed on both sides", () => {
    const task = tasks.find(({ id }) => id === "sheet-if")!;
    for (const test of ["B#>$E$1,B#<=$E$2", "B#>=$E$1,B#<$E$2"]) {
      const cells = fill("C", 2, 7, (row) => `IF(AND(${test.replaceAll("#", String(row))}),"PASS","FAIL")`);
      expect(gradeSheet(task, calculate("Sheet1", { ...start(task.sheet!), ...cells }).sheet)[0].problems[0]).toMatch(/^C[35] gives FAIL, and it should be PASS\./);
    }
  });
});

const book = (sheets: Record<string, Entries>, more: Partial<Workbook> = {}): Workbook => ({ sheets: Object.entries(sheets).map(([name, entries]) => calculate(name, entries).sheet), pivots: [], charts: [], ...more });

describe("formulas", () => {
  const CELLS = { A1: "1", A2: "2", A3: "4" };
  const judge = (own: Entries, check: Partial<Of<"formula">> = {}) => checkFormula(book({ S: { ...CELLS, ...own } }), { name: "", check: "formula", at: "S!C1", model: "SUM(A1:A3)", uses: ["SUM"], what: "the total", ...check });
  test("each kind of mistake has its own sentence", () => {
    expect(judge({ C1: "=SUM(A1:A3)" })).toEqual([]);
    expect(judge({})).toEqual(["C1 is empty. It needs a formula for the total."]);
    expect(judge({ C1: "7" })).toEqual(['C1 has "7", typed in by hand. It needs a formula, so that it follows when a reading changes.']);
    expect(judge({ C1: "'=SUM(A1:A3)" })[0]).toContain("has the text =SUM(A1:A3) and not a formula");
    expect(judge({ C1: "=SUM(A1:A3)/0" })).toEqual(["C1 shows #DIV/0!: the formula divides by zero or by an empty cell, or takes the average of nothing."]);
    expect(judge({ C1: "=A1+A2+A3" })).toEqual(["C1 has the formula =A1+A2+A3, which does not use SUM."]);
    expect(judge({ C1: "=A1+A2+A3" }, { uses: undefined })).toEqual([]);
    expect(judge({ C1: "=A1+A2+A3" }, { uses: ["SUM", "AVERAGE"] })[0]).toContain("does not use SUM or AVERAGE.");
    expect(judge({ C1: "=SUM(3,4)" })).toEqual(["The formula in C1 has only typed numbers in it. Let it read the cells."]);
    expect(judge({ C1: "=SUM(A1:A2)" })).toEqual(["C1 gives 3, and it should be 7. Look at which cells its formula reads: =SUM(A1:A2)"]);
    expect(judge({ C1: '=SUM(A1:A3)&""' })[0]).toContain("C1 gives 7, and it should be 7.");
    expect(judge({ C1: '=IF(A1=1,"pass")' }, { model: '"PASS"', uses: ["IF"] })).toEqual([]);
  });
  test("a formula without a saved result, a lost sheet, and data that is gone", () => {
    const saved = book({ S: CELLS });
    saved.sheets[0].cells.set("C1", { value: null, formula: "SUM(A1:A3)" });
    const check: Of<"formula"> = { name: "", check: "formula", at: "S!C1", model: "SUM(A1:A3)", uses: ["SUM"], what: "" };
    expect(checkFormula(saved, check)).toEqual(["C1 has a formula and no result. Open the file, let it calculate, and save it again."]);
    expect(checkFormula(book({ T: {}, U: {} }), check)).toEqual(['There is no sheet called "S". The workbook has "T" and "U". Start again from the starter file, or give the sheet its name back.']);
    expect(judge({ C1: "=SUM(A1:A3)" }, { model: "AVERAGE(E1:E3)" })[0]).toContain("C1 cannot be judged");
  });
  test("in a range the first problem is told, with how many there are", () => {
    const column = { at: "S!C1:C3", model: "A1*2", uses: undefined, what: "twice A" };
    const all = { C1: "=A1*2", C2: "=A2*2", C3: "=A3*2" };
    expect(judge(all, column)).toEqual([]);
    expect(judge({ ...all, C2: "5" }, column)).toEqual([expect.stringMatching(/^C2 has "5".*changes\.$/)]);
    expect(judge({ C1: "=A1*2" }, column)).toEqual(["C2 is empty. It needs a formula for twice A. 2 of the 3 cells have a problem. This is the first."]);
    expect(judge({}, column)).toEqual(["C1 is empty. It needs a formula for twice A."]);
    expect(judge({ C1: "=B1*2", B1: "1", D1: "=E1", E1: "1" }, { at: "S!C1:D1", model: "B1*2", uses: undefined })).toEqual([expect.stringContaining("D1 gives 1, and it should be 4.")]);
  });
});

describe("the measured data", () => {
  const LOG = { A1: "Run", B1: "V", A2: "1", B2: "3.1", A3: "2", B3: "3.2" };
  const judge = (own: Record<string, Entries>) => checkData(book(own), book({ Log: LOG }), { name: "", check: "data", sheet: "Log", columns: "A:B" });
  const STAY = "Your formulas may be right, but the measured values have to stay as they are.";
  test("order does not matter, and every difference does", () => {
    expect(judge({ Log: LOG })).toEqual([]);
    expect(judge({ Log: { ...LOG, A2: "2", B2: "3.2", A3: "1", B3: "3.1", C2: "more" } })).toEqual([]);
    expect(judge({ Log: { ...LOG, B3: "9" } })).toEqual([`Run 2 has "9" under V, and the starter file has "3.2". ${STAY}`]);
    expect(judge({ Log: { ...LOG, A3: "", B3: "" } })).toEqual([`Run 2 is missing from the sheet "Log". ${STAY}`]);
    expect(judge({ Log: { ...LOG, A4: "3" } })).toEqual([`The sheet "Log" has a row "3" that is not in the starter file. ${STAY}`]);
    expect(judge({ Log: { ...LOG, A1: "" } })).toEqual([`Sheet "Log" has lost its row of headings. ${STAY}`]);
    expect(judge({ Log: { ...LOG, B2: "8", B3: "9" } })).toEqual([`Run 1 has "8" under V, and the starter file has "3.1". ${STAY} Other differences: 1.`]);
    expect(judge({ Other: LOG })[0]).toContain('There is no sheet called "Log"');
  });
  test("the columns need not start at A", () => {
    const moved = { B1: "Run", C1: "V", B2: "1", C2: "3" };
    const judge = (own: Entries) => checkData(book({ Log: { A1: "x", ...own } }), book({ Log: { A1: "x", ...moved } }), { name: "", check: "data", sheet: "Log", columns: "B:C" });
    expect(judge(moved)).toEqual([]);
    expect(judge({ ...moved, C2: "4" })[0]).toContain('Run 1 has "4" under V');
  });
});

describe("pivot tables", () => {
  const GOOD: Pivot = { source: { sheet: "Log", ref: "A1:C3" }, rows: ["Board"], columns: ["Temp"], values: [{ field: "V", by: "average" }] };
  const starterBook = book({ Log: { A1: "Board", A3: "x" } });
  const judge = (...pivots: Pivot[]) => checkPivot(book({}, { pivots }), starterBook, { name: "", check: "pivot", sheet: "Log", rows: "Board", columns: "Temp", value: "V", by: "average" });
  test("each area of the table is judged by itself", () => {
    expect(judge(GOOD)).toEqual([]);
    expect(judge({ ...GOOD, source: { sheet: "log", ref: "A:H" }, rows: ["board"] })).toEqual([]);
    expect(judge()).toEqual(["There is no pivot table in the workbook. Click a cell in the log, then choose Insert, PivotTable."]);
    for (const source of [null, { sheet: "Limits", ref: "A1:C3" }, { ref: "A1:C3" }]) expect(judge({ ...GOOD, source })[0]).toContain('does not read the sheet "Log"');
    expect(judge({ ...GOOD, source: { sheet: "Log", ref: "A1:C2" } })).toEqual(["The pivot table reads Log!A1:C2, and the log goes from row 1 to row 3. Choose PivotTable Analyze, Change Data Source."]);
    expect(judge({ ...GOOD, source: { sheet: "Log", ref: "A2:C3" } })).toHaveLength(1);
    expect(judge({ ...GOOD, rows: ["Temp"], columns: [] })).toEqual(["Rows should have Board. It has Temp.", "Columns should have Temp. It has nothing."]);
    expect(judge({ ...GOOD, rows: ["Board", "Temp"] })).toEqual(["Rows should have Board. It has Board and Temp."]);
    expect(judge({ ...GOOD, values: [] })).toEqual(["Values should have the average of V. It has nothing."]);
    expect(judge({ ...GOOD, values: [{ field: "Load", by: "average" }] })).toEqual(["Values should have the average of V. It has the average of Load."]);
    expect(judge({ ...GOOD, values: [{ field: "Load", by: "sum" }] })).toEqual(["Values should have the average of V. It has the sum of Load."]);
    expect(judge({ ...GOOD, values: [{ field: "V", by: "sum" }] })[0]).toContain("Open Value Field Settings and choose Average.");
    expect(judge({ ...GOOD, values: [...GOOD.values, { field: "V", by: "max" }] })).toEqual(["Values should have the average of V. It has the average of V and the max of V."]);
  });
  test("of several tables the best one counts", () => {
    const bad = { ...GOOD, rows: [], columns: [] };
    expect(judge(bad, GOOD)).toEqual([]);
    expect(judge(GOOD, bad)).toEqual([]);
  });
});

describe("charts", () => {
  const GOOD: Chart = { kinds: ["scatter"], title: { shown: true, text: "V falls" }, x: { shown: true, text: "Load (mA)" }, y: { shown: true, text: "Average output, V" }, series: [{ x: "S!$D$4:$D$9", y: "S!$E$4:$E$9" }] };
  const judge = (change: Partial<Chart> | null) => checkChart(book({}, { charts: change ? [{ ...GOOD, ...change }] : [] }), { name: "", check: "chart", kinds: ["scatter", "line"], from: { x: "S!D4:D9", y: "S!E4:E9" }, x: ["mA"], y: ["V", "volts"] });
  test("the type, the cells and the three titles", () => {
    expect(judge({})).toEqual([]);
    expect(judge({ kinds: ["bar", "line"], y: { shown: true, text: "volts" } })).toEqual([]);
    expect(judge(null)).toEqual(["There is no chart in the workbook. Select the cells, then choose Insert and a scatter chart."]);
    expect(judge({ kinds: ["pie"] })).toEqual([expect.stringMatching(/^The chart is of the type pie\. Use scatter or line:/)]);
    expect(judge({ kinds: [] })).toEqual([expect.stringContaining("of the type unknown.")]);
    expect(judge({ series: [{ x: "S!$D$4:$D$9", y: "S!$E$4:$E$8" }] })).toEqual(["The chart does not show S!E4:E9. It shows S!E4:E8."]);
    expect(judge({ series: [{ x: "S!$D$4:$D$9", y: "T!$E$4:$E$9" }] })).toHaveLength(1);
    expect(judge({ series: [{}] })).toEqual(["The chart does not show S!E4:E9. It shows nothing."]);
    expect(judge({ series: [{ y: "S!$E$4:$E$9" }] })).toEqual(["The values along the horizontal axis come from nowhere. They should come from S!D4:D9."]);
    expect(judge({ series: [{ x: "S!$A$4:$A$9", y: "S!$E$4:$E$9" }] })[0]).toContain("come from S!A4:A9.");
    for (const title of [{ shown: false, text: "" }, { shown: true, text: "" }, { shown: false, text: "x" }]) expect(judge({ title })[0]).toContain("no title of its own");
    expect(judge({ x: { shown: false, text: "" } })).toEqual(["The horizontal axis has no title. Choose Chart Design, Add Chart Element, Axis Titles."]);
    expect(judge({ y: { shown: true, text: "" } })).toEqual(['The vertical axis still has the title "Axis Title". Click it and type what the axis shows, with its unit.']);
    expect(judge({ y: { shown: true, text: "Average" } })).toEqual(['The title of the vertical axis is "Average". It does not say the unit, V.']);
  });
});

const p = (text: string, more: Partial<Paragraph> = {}): Paragraph => ({ is: "paragraph", style: "normal", text, before: text, fields: [], contents: false, pictures: 0, ...more });
const one = { list: "1", level: 0, format: "decimal", text: "%1" }, two = { list: "1", level: 1, format: "decimal", text: "%1.%2" };
const h1 = (text: string, more: Partial<Paragraph> = {}) => p(text, { style: "heading 1", heading: 1, number: one, ...more });
const h2 = (text: string, more: Partial<Paragraph> = {}) => p(text, { style: "heading 2", heading: 2, number: two, ...more });
const doc = (...blocks: Block[]): WordDocument => ({ blocks, tracking: false });

describe("headings and the table of contents", () => {
  const wanted: Of<"headings"> = { name: "", check: "headings", title: "Logger", one: ["Alarm"], two: ["Terms"] };
  test("styles are judged by what they are based on, and a typed number does not hide a heading", () => {
    const title = p("Logger", { style: "title" });
    expect(checkHeadings(doc(title, h1("Alarm"), h2("Terms")), wanted)).toEqual([]);
    expect(checkHeadings(doc(title, h1("1. alarm ", { style: "my heading" }), h2("2.1 Terms")), wanted)).toEqual([]);
    expect(checkHeadings(doc(title, p("Alarm"), h1("Alarm"), h1("Terms")), wanted)).toEqual(['"Terms" has the style Heading 1. Give it the style Heading 2.']);
    expect(checkHeadings(doc(p("Logger", { style: "" }), h1("Alarm")), wanted)).toEqual(['"Logger" has the style Normal. Give it the style Title.', 'There is no paragraph "Terms" any more. It has to be a paragraph of its own.']);
    expect(checkHeadings(doc(title, p("Alarm", { contents: true }), h2("Terms")), wanted)[0]).toContain('no paragraph "Alarm"');
  });
  test("numbers come from one multilevel list", () => {
    expect(checkNumbers(doc(h1("A"), h2("B"), p("Contents", { style: "toc heading", heading: 1 }), p("Contents", { style: "contents heading", heading: 1 })))).toEqual([]);
    expect(checkNumbers(doc(p("A")))).toEqual(["No paragraph has a heading style yet, so there is nothing to number."]);
    expect(checkNumbers(doc(h1(" ")))[0]).toContain("An empty line has the style Heading 1.");
    expect(checkNumbers(doc(h1("1. A"), h2("2.1 B"), h2("3 C")))).toEqual(['The number in "1. A" is typed. Delete it, and let the multilevel list number the heading.', expect.stringContaining('"2.1 B"'), expect.stringContaining('"3 C"')]);
    expect(checkNumbers(doc(h1("3V supply")))).toEqual([]);
    for (const number of [undefined, { ...one, format: "none" }, { ...one, format: "bullet" }]) expect(checkNumbers(doc(h1("A", { number })))).toEqual(['"A" has no automatic number. Choose Home, Multilevel List, and the list that shows "1 Heading 1".']);
    expect(checkNumbers(doc(h2("B", { number: { ...two, text: "%2)" } })))).toEqual(['"B" is numbered by itself and not as a part of its chapter, such as 2.1. Use one multilevel list for all headings.']);
    expect(checkNumbers(doc(h1("A", { number: { ...one, text: "I" } })))).toEqual([]);
    const [fifty, more] = ["x".repeat(50), "x".repeat(51)];
    expect(checkNumbers(doc(h1(fifty, { number: undefined }), h1(more, { number: undefined })))).toEqual([expect.stringContaining(`"${fifty}"`), expect.stringContaining(`"${"x".repeat(47)}..."`)]);
  });
  test("the table of contents has each heading, and nothing else", () => {
    const entry = (text: string) => p(text, { contents: true, fields: ["TOC"] });
    expect(checkContents(doc(entry("1\tAlarm\t2"), entry("1.1 Terms\t3"), entry(" "), h1("Alarm"), h2("Terms"), h2(" ")))).toEqual([]);
    expect(checkContents(doc(p("Alarm 2"), h1("Alarm")))[0]).toContain("There is no table of contents that Word made.");
    expect(checkContents(doc(entry("Alarm\t2"), h1("Alarm"), h2("Terms"), h2("Parts")))).toEqual(['The table of contents does not list "Terms" and "Parts". Click it, choose Update Table (or press F9), and update the entire table.']);
    expect(checkContents(doc(entry("Alarm\t2"), entry("Old\t3"), h1("Alarm")))).toEqual([expect.stringContaining('lists "Old", which is not a heading now.')]);
    expect(checkContents(doc(entry(""), h1("Alarm")))).toEqual([expect.stringContaining('does not list "Alarm"')]);
    expect(checkContents(doc(entry(""), p("Alarm")))).toEqual(["The table of contents has nothing to list, because no paragraph has a heading style."]);
  });
});

describe("captions", () => {
  const table: Block = { is: "table", paragraphs: [p("cell")] };
  const picture = p("", { pictures: 1 });
  const caption = (text: string, label = "Table") => p(text, { style: "caption", fields: [`SEQ ${label} \\* ARABIC`] });
  const [t, f] = [caption("Table 1: Pins"), caption("Figure 1: Parts", "Figure")];
  test("a caption stands beside its table or picture, over empty lines", () => {
    expect(checkCaptions(doc(t, table, picture, f))).toEqual([]);
    expect(checkCaptions(doc(table, p(""), t, p("text"), f, p(" "), picture))).toEqual([]);
    expect(checkCaptions(doc(table, t, p("text"), p("Figure 1 Parts", { pictures: 1, fields: ["SEQ Figure"] })))).toEqual([]);
    expect(checkCaptions(doc(t, p("text"), table, p("text"), picture, f))).toEqual(["The table has no caption. Select it and choose References, Insert Caption, with the label Table."]);
    expect(checkCaptions(doc(t, table, p("Look:"), picture, table, f))).toEqual([expect.stringContaining("The picture has no caption.")]);
    expect(checkCaptions(doc(t, table, picture, picture, f))).toEqual([expect.stringContaining("The picture has no caption.")]);
  });
  test("a typed caption, one that says nothing, and one label for both", () => {
    expect(checkCaptions(doc(p(" Table 1: Pins"), table, picture, f))).toEqual(['"Table 1: Pins" is typed by hand, so its number will not change. Delete it, select the table, and choose References, Insert Caption.']);
    expect(checkCaptions(doc(p("Tables are nice"), table, picture, f))[0]).toContain("The table has no caption.");
    expect(checkCaptions(doc(caption("Table 1: "), table, picture, f))).toEqual(['The caption "Table 1:" does not say what the table shows. Type it after the number.']);
    expect(checkCaptions(doc(t, table, p("text"), picture, caption("Table 2: Parts", '"table"')))).toEqual([expect.stringContaining("have the same label")]);
    expect(checkCaptions(doc(p("no")))).toEqual(["The table of the starter file is not in the document any more.", "The picture of the starter file is not in the document any more."]);
  });
});

describe("tracked changes", () => {
  const change: Of<"changed"> = { name: "", check: "changed", paragraph: "REQ-4", from: "quickly", to: "within 2 seconds" };
  const judge = (before: string, text: string) => checkChanged(doc(p(text, { before })), change);
  test("the new words are there, the old ones are not, and both are on record", () => {
    expect(judge("REQ-4: beep quickly.", "REQ-4: beep Within  2 seconds.")).toEqual([]);
    expect(judge("REQ-5", "REQ-5")).toEqual(["There is no paragraph that starts with REQ-4 any more."]);
    expect(judge("REQ-4: beep quickly.", "REQ-4: beep quickly.")).toEqual(['REQ-4 does not say "within 2 seconds" yet. It says: "REQ-4: beep quickly."']);
    expect(judge("REQ-4: beep quickly.", "REQ-4: beep quickly within 2 seconds.")).toEqual(['REQ-4 says "within 2 seconds", and it still says "quickly" too. Delete that word.']);
    for (const before of ["REQ-4: beep within 2 seconds.", "REQ-4: beep quickly within 2 seconds.", "REQ-4: beep."]) expect(judge(before, "REQ-4: beep within 2 seconds.")[0]).toContain("Word did not track the change");
  });
  test("a deleted requirement leaves a trace", () => {
    const judge = (...blocks: Block[]) => checkDeleted(doc(...blocks), { name: "", check: "deleted", paragraph: "REQ-7" });
    expect(judge(p("", { before: "REQ-7: again" }))).toEqual([]);
    expect(judge(p("REQ-7: again"))).toEqual(["REQ-7 is still there. Delete the whole paragraph while changes are tracked."]);
    expect(judge(p("REQ-6"))).toEqual(["REQ-7 is gone without a trace, because changes were not tracked. Undo the change, choose Review, Track Changes, and make it again."]);
    expect(judge(p("REQ-7: again", { contents: true }))[0]).toContain("gone without a trace");
  });
  test("the other requirements are as they were, apart from what is tracked", () => {
    const theirs = doc(p("Intro"), p("REQ-1: a"), p("REQ-2: b "), p("REQ-3: c"));
    const judge = (...blocks: Block[]) => checkKept(doc(...blocks), theirs, { name: "", check: "kept", starts: "REQ-", except: ["REQ-3"] });
    expect(judge(p("REQ-1: a"), p("REQ-2: better", { before: "REQ-2: b" }))).toEqual([]);
    expect(judge(p("REQ-1: a"), p("REQ-2: better"))).toEqual(['REQ-2 was changed without tracking. In the starter file it reads: "REQ-2: b"']);
    expect(judge(p("REQ-2: b"))).toEqual([expect.stringMatching(/^REQ-1 is not in the document any more, and that change was not tracked\./)]);
  });
});

describe("slides", () => {
  const slide = (title: string | undefined, more: Partial<Slide> = {}): Slide => ({ title, lines: ["text"], figures: [], numbered: true, notes: "", ...more });
  const deck = (...slides: Slide[]): Deck => ({ slides });
  test("titles, their order, and slides without one or with the same one", () => {
    const judge = (...slides: Slide[]) => checkSlides(deck(...slides), { name: "", check: "slides", titles: ["Design", "Risks"] });
    expect(judge(slide("A design review"), slide("Design"), slide("risks: board C"))).toEqual([]);
    expect(judge(slide("Design"), slide("Results", { lines: ["x", " Risks"] }))).toEqual(['"Risks" stands on slide 2 as ordinary text. A title has to be in the title placeholder: choose Home, Layout, Title and Content.']);
    expect(judge(slide("Design"))).toEqual(['No slide has the title "Risks".']);
    expect(judge(slide("Risks"), slide("Design"))).toEqual(['"Risks" comes before "Design". The order should be Design and Risks.']);
    expect(judge(slide("Risks"))).toEqual(['No slide has the title "Design".']);
    // One slide can have both titles in one.
    expect(checkSlides(deck(slide("Risks: board C")), { name: "", check: "slides", titles: ["Risks", "Risks: board"] })).toEqual([]);
    expect(judge(slide("Design"), slide("Risks"), slide(undefined), slide(""))).toEqual(["Slide 3 has no title. A screen reader and the outline need one on every slide.", expect.stringContaining("Slide 4 has no title.")]);
    expect(judge(slide("Design"), slide("Risks"), slide("Design"))).toEqual(['Slide 3 "Design" has the same title as an earlier slide. Say in the title what is different.']);
  });
  test("a slide has at most 6 lines and 45 words, and more than a title", () => {
    const judge = (lines: string[], figures: Slide["figures"] = []) => checkShort(deck(slide("T", { lines, figures })), { name: "", check: "short", lines: 6, words: 45 });
    expect(judge(Array(6).fill("a b"))).toEqual([]);
    expect(judge(Array(7).fill("a"))).toEqual(['Slide 1 "T" has 7 lines. Keep it to 6: split it, or move the detail to the notes.']);
    expect(judge([`${"word ".repeat(45)} - :`])).toEqual([]);
    expect(judge(["word ".repeat(46)])).toEqual(['Slide 1 "T" has 46 words. Keep it to 45: people read or listen, not both.']);
    expect(judge([])).toEqual(['Slide 1 "T" has nothing on it but its title.']);
    expect(judge([], [{ is: "chart", alt: "" }])).toEqual([]);
    expect(checkShort(deck(slide("T", { lines: ["a b"] })), { name: "", check: "short", lines: 6, words: 1 })).toHaveLength(1);
    expect(checkShort(deck(slide("T", { lines: ["a", "b"] })), { name: "", check: "short", lines: 1, words: 9 })[0]).toContain("2 lines");
  });
  test("figures have a description that says something", () => {
    const judge = (...figures: Slide["figures"]) => checkShows(deck(slide("Design", { figures })), { name: "", check: "shows", slide: "Design", figures: ["picture", "table"] });
    expect(judge({ is: "picture", alt: "Sensor feeds controller" }, { is: "table", alt: "" }, { is: "chart", alt: "" })).toEqual([]);
    expect(judge({ is: "chart", alt: "Sensor feeds controller" })).toEqual(['Slide 1 "Design" shows no picture or table.']);
    expect(judge({ is: "picture", alt: " " })).toEqual(['The picture on Slide 1 "Design" has no alternative text. Right-click it, choose View Alt Text, and say what it shows.']);
    expect(judge({ is: "picture", alt: "Block diagram" })).toEqual(['The alternative text of the picture on Slide 1 "Design" is "Block diagram". Say what someone would learn from seeing it.']);
    expect(judge({ is: "picture", alt: "my block diagram final.PNG" })).toHaveLength(1);
    expect(checkShows(deck(slide("A")), { name: "", check: "shows", slide: "Design", figures: ["picture"] })).toEqual(['No slide has the title "Design".']);
  });
  test("every slide after the first has its number", () => {
    const without = { numbered: false };
    expect(checkSlideNumbers(deck(slide("A", without), slide("B")))).toEqual([]);
    expect(checkSlideNumbers(deck(slide("A"), slide("B", without), slide("C"), slide("D", without)))).toEqual(["There is no number on slide 2 and 4. Choose Insert, Slide Number, tick Slide number, and Apply to All."]);
  });
  test("notes have at least so many words", () => {
    const judge = (notes: string) => checkNotes(deck(slide("Risks", { notes })), { name: "", check: "notes", slides: ["Risks"], words: 3 });
    expect(judge("one two three")).toEqual([]);
    expect(judge("one two")).toEqual(['The notes of Slide 1 "Risks" have 2 words. Write at least 3, in whole sentences.']);
    expect(judge("one")[0]).toContain("have 1 word.");
    expect(judge("")).toEqual(['Slide 1 "Risks" has no notes. Write under the slide what you will say.']);
    expect(checkNotes(deck(), { name: "", check: "notes", slides: ["Risks"], words: 3 })).toEqual(['No slide has the title "Risks".']);
  });
  test("lists in a sentence", () => {
    expect([inWords([], "and"), inWords(["a, b"], "and"), inWords(["a", "b"], "or"), inWords(["a", "b", "c, d"], "and")]).toEqual(["", "a, b", "a or b", "a, b and c, d"]);
  });
});

test("a check that belongs to another kind of file is a mistake in the course", async () => {
  const [excel, word, slides] = FILES.map(unit);
  for (const [own, other] of [[excel, word], [word, slides], [slides, excel]]) {
    const file = starter(own.file!.starter);
    await expect(gradeFile(other.tasks[0], own.file!.kind, file, file)).rejects.toThrow(/is not for a/);
  }
});

describe("the files of content/office", () => {
  type Raw = Record<string, unknown>;
  const task = (more: Raw = {}): Raw => ({ id: "t", title: "T", lesson: "L", steps: ["S"], hints: ["H"], sheet: [["a", ""], []], checks: [{ name: "N", check: "formula", at: "A1", model: "1", what: "w" }], ...more });
  const read = (tasks: Raw[], more: Raw = {}) => () => readUnit({ id: "u", title: "U", summary: "S", tasks, ...more });
  const word = { file: { kind: "docx", starter: "a.docx" } };
  test("the four files are right, no two tasks share an id, and each starter file is there", () => {
    const units = ["1-practice", ...FILES].map(unit);
    expect(units.map(({ id, tasks }) => `${id} ${tasks.length}`)).toEqual(["practice 5", "excel 4", "word 3", "powerpoint 2"]);
    const ids = units.flatMap(({ tasks }) => tasks.map(({ id }) => id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const { file } of units) if (file) expect(starter(file.starter).length).toBeGreaterThan(0);
  });
  test("when a check needs a function, the step for its cells names it", () => {
    const checks = ["1-practice", ...FILES].flatMap((name) => unit(name).tasks).flatMap(({ id, steps, checks }) => checks.flatMap((check) => (check.check === "formula" && check.uses ? [{ id, steps, ...check, uses: check.uses }] : [])));
    expect(checks).toHaveLength(17);
    for (const { id, steps, name, at, model, uses } of checks) {
      // The others in the list are accepted too. A learner who does what the step says never needs them.
      const needed = functionsIn(model).filter((used) => uses.includes(used));
      expect(needed, `${id}, ${name}`).not.toEqual([]);
      const words = steps.map((step) => step.split(/[^A-Z0-9]+/));
      for (const word of needed) expect(words.some((step) => step.includes(cellsIn(at)[0]) && step.includes(word)), `${id}, ${name}: a step with ${word}`).toBe(true);
    }
  });
  test("a task without what it needs is refused", () => {
    expect(read([task()])).not.toThrow();
    expect(read([])).toThrow("tasks");
    expect(read([task(), task()])).toThrow("uses an id twice");
    for (const key of ["id", "title", "lesson"]) expect(read([task({ [key]: "" })]), key).toThrow(`needs ${key}`);
    for (const key of ["steps", "hints", "checks"]) expect(read([task({ [key]: [] })]), key).toThrow(key);
    expect(read([task({ steps: ["a", 1] })])).toThrow("has steps that are not text");
    expect(read([task({ sheet: undefined })])).toThrow("rows in its sheet");
    for (const sheet of [[1], [["a", 1]], [["a"], [1]]]) expect(read([task({ sheet })])).toThrow("has a cell that is not text");
    for (const key of ["title", "summary"]) expect(read([task()], { [key]: "" })).toThrow(`needs ${key}`);
  });
  test("a file is of a known kind, and its tasks have no sheet", () => {
    const own = task({ sheet: undefined, checks: [{ name: "N", check: "numbers" }] });
    expect(read([own], word)).not.toThrow();
    expect(read([{ ...own, sheet: [] }], word)).toThrow("has a sheet and a file");
    expect(read([own], { file: { kind: "pdf", starter: "a.pdf" } })).toThrow("unknown kind");
    expect(read([own], { file: { kind: "docx", starter: "a.xlsx" } })).toThrow("starter file of another kind");
    expect(read([own], { file: { kind: "docx" } })).toThrow("needs starter");
    expect(read([task({ checks: [{ name: "N", check: "numbers" }] })])).toThrow("does not fit: numbers");
    expect(read([{ ...own, checks: [{ name: "N", check: "formula" }] }], word)).toThrow("does not fit: formula");
    expect(read([{ ...own, checks: [{ name: "N", check: "nonsense" }] }], word)).toThrow("does not fit: nonsense");
  });
  test("a check has what it needs", () => {
    const check = (kind: string, checks: Raw) => read([task({ sheet: undefined, checks: [{ name: "N", ...checks }] })], { file: { kind, starter: `a.${kind}` } });
    const formula = { name: "N", check: "formula", at: "A1:B2", model: "1", what: "w" };
    expect(read([task({ checks: [{ ...formula, uses: ["SUM"] }] })])).not.toThrow();
    for (const [key, value] of [["at", "nowhere"], ["at", 1], ["model", ""], ["what", undefined], ["uses", []], ["uses", [1]], ["uses", "SUM"]] as const) expect(read([task({ checks: [{ ...formula, [key]: value }] })]), key).toThrow(`needs ${key} in its check "N"`);
    expect(read([task({ checks: [{ ...formula, name: "" }] })])).toThrow("needs name");
    const short = { check: "short", lines: 1, words: 1 };
    expect(check("pptx", short)).not.toThrow();
    for (const lines of [0, 1.5, "1"]) expect(check("pptx", { ...short, lines })).toThrow("needs lines");
    const chart = { check: "chart", kinds: ["line"], from: { x: "A1", y: "B1" }, x: ["mA"], y: ["V"] };
    expect(check("xlsx", chart)).not.toThrow();
    for (const from of [undefined, null, {}, { x: "A1" }, { y: "A1" }]) expect(check("xlsx", { ...chart, from })).toThrow("needs from");
    expect(check("docx", { check: "kept", starts: "R", except: [] })).toThrow("needs except");
  });
});
