// Reads an Excel workbook: values with the formulas behind them, pivot tables and charts.
import { CellError, cellName, readRange, shift, type Value } from "./formula.ts";
import { openPackage, readable, type Link, type Package } from "./package.ts";
import { type Cell, type Chart, type Pivot, type Sheet, type Title, type Workbook } from "./sheet.ts";
import { all, find, val, XmlError, type Xml } from "./xml.ts";

/** The text of a shared or an inline string, without the reading aid that Japanese files have. */
const stringOf = (node: Xml | undefined): string =>
  node ? node.children.map((child) => (child.name === "t" ? child.text : child.name === "r" ? stringOf(child) : "")).join("") : "";

function readValue(cell: Xml, strings: string[]): Value {
  if (cell.attrs.t === "inlineStr") return stringOf(find(cell, "is"));
  const text = find(cell, "v")?.text;
  // Programs that do not calculate, such as openpyxl, leave an empty v behind a formula. Only a text can be a result without a character.
  if (text === undefined || (text === "" && cell.attrs.t !== "str")) return null;
  switch (cell.attrs.t) {
    case "s": return strings[Number(text)] ?? "";
    case "str": return text;
    case "b": return text === "1";
    case "e": return new CellError(text);
    default: return Number(text);
  }
}

function readCells(sheet: Xml, strings: string[]): Map<string, Cell> {
  const cells = new Map<string, Cell>();
  /** Excel writes a formula that was filled down only once, with a number that the other cells repeat. */
  const shared = new Map<string, { formula: string; column: number; row: number }>();
  /** A formula that gives a whole range stands only in its first cell. */
  const spilled: { formula: string; ref: string }[] = [];
  let row = 0;
  for (const line of all(find(sheet, "sheetData"), "row")) {
    row = Number(line.attrs.r ?? row + 1);
    let column = 0;
    for (const cell of all(line, "c")) {
      // A cell may leave out its address. It then follows the one before it.
      const at = cell.attrs.r === undefined ? { left: column + 1, top: row } : readRange(cell.attrs.r);
      if (!at) throw new XmlError("has a cell at an impossible place");
      column = at.left;
      const name = cellName(column, row);
      const f = find(cell, "f");
      let formula = f?.text;
      if (f?.attrs.t === "shared") {
        const first = shared.get(f.attrs.si);
        if (f.text) shared.set(f.attrs.si, { formula: f.text, column, row });
        else if (first) formula = shift(first.formula, column - first.column, row - first.row);
      }
      if (f?.attrs.t === "array" && f.text && f.attrs.ref) spilled.push({ formula: f.text, ref: f.attrs.ref });
      const value = readValue(cell, strings);
      if (value !== null || formula) cells.set(name, { value, ...(formula && { formula }) });
    }
  }
  for (const { formula, ref } of spilled) {
    const { left, right, top, bottom } = readRange(ref)!;
    for (const [name, cell] of cells) {
      const at = readRange(name)!;
      if (at.left >= left && at.left <= right && at.top >= top && at.top <= bottom) cell.formula ??= formula;
    }
  }
  return cells;
}

/** Text in a drawing: its paragraphs, one a line. */
export const drawnText = (node: Xml | undefined) => all(node, "p").map((p) => all(p, "t").map(({ text }) => text).join("")).join("\n");

function readTitle(node: Xml | undefined): Title {
  const title = find(node, "title");
  const text = (find(title, "tx/rich") ? drawnText(find(title, "tx/rich")) : all(find(title, "tx"), "v").map(({ text }) => text).join(" ")).trim();
  // This is what stands there when nobody typed a title. Files from some programs have it as text.
  return { shown: title !== undefined, text: /^(chart|axis) title$/i.test(text) ? "" : text };
}

function readChart(part: Xml): Chart {
  const chart = find(part, "chart");
  const plots = find(chart, "plotArea")?.children ?? [];
  const drawn = plots.filter(({ name }) => name.endsWith("Chart"));
  const axes = plots.filter(({ name, children }) => name.endsWith("Ax") && !children.some((child) => child.name === "delete" && child.attrs.val !== "0"));
  const axis = (...sides: string[]) => axes.find((node) => sides.includes(val(node, "axPos") ?? ""));
  const cells = (series: Xml, ...names: string[]) => all(series.children.find(({ name }) => names.includes(name)), "f")[0]?.text;
  return {
    kinds: drawn.map(({ name }) => name.replace(/(3D)?Chart$/, "")),
    title: readTitle(chart),
    x: readTitle(axis("b", "t")),
    y: readTitle(axis("l", "r")),
    series: drawn.flatMap((plot) => all(plot, "ser")).map((series) => ({ x: cells(series, "cat", "xVal"), y: cells(series, "val", "yVal") })),
  };
}

const target = (links: Link[], type: string) => links.find((link) => link.type === type)?.target;

/** `names` are the tables and the named ranges, which a pivot table may read instead of an address. */
async function readPivot(file: Package, path: string, names: Map<string, string>): Promise<Pivot> {
  const pivot = await file.part(path);
  const cachePath = target(await file.links(path), "pivotCacheDefinition");
  const cache = cachePath ? await file.part(cachePath) : undefined;
  const fields = all(find(cache, "cacheFields"), "cacheField").map(({ attrs }) => attrs.name);
  const from = find(cache, "cacheSource/worksheetSource")?.attrs;
  const named = from?.name === undefined ? undefined : readRange(names.get(from.name.toLowerCase()) ?? "");
  const address = from?.name === undefined ? from?.ref : names.get(from.name.toLowerCase());
  // -2 is not a field: it stands for the list of values, when there are several.
  const chosen = (axis: string) => all(find(pivot, axis), "field").filter(({ attrs }) => attrs.x !== "-2").map(({ attrs }) => fields[Number(attrs.x)] ?? "");
  return {
    source: address && !from?.["r:id"] ? { sheet: named?.sheet ?? from?.sheet, ref: address.slice(address.lastIndexOf("!") + 1).replaceAll("$", "") } : null,
    rows: chosen("rowFields"),
    columns: chosen("colFields"),
    values: all(find(pivot, "dataFields"), "dataField").map(({ attrs }) => ({ field: fields[Number(attrs.fld)] ?? "", by: attrs.subtotal ?? "sum" })),
  };
}

export async function readWorkbook(bytes: Uint8Array<ArrayBuffer>): Promise<Workbook> {
  const file = await openPackage(bytes, "xlsx");
  try {
    const [book, links] = [await file.part(file.main), await file.links(file.main)];
    const stringsPath = target(links, "sharedStrings");
    const strings = stringsPath ? all(await file.part(stringsPath), "si").map(stringOf) : [];
    const names = new Map(all(find(book, "definedNames"), "definedName").map(({ attrs, text }) => [attrs.name.toLowerCase(), text]));
    const sheets: Sheet[] = [], charts: Chart[] = [], pivots: string[] = [];
    for (const { attrs } of all(find(book, "sheets"), "sheet")) {
      const link = links.find(({ id }) => id === attrs["r:id"]);
      const part = link && (await file.part(link.target));
      if (!part) continue;
      const own = await file.links(link.target);
      // A chart may have a sheet of its own, which has no cells.
      if (link.type === "worksheet") sheets.push({ name: attrs.name, cells: readCells(part, strings) });
      for (const { type, target: path } of own) {
        if (type === "pivotTable") pivots.push(path);
        if (type === "table") {
          const table = await file.part(path);
          if (table) names.set((table.attrs.displayName ?? table.attrs.name).toLowerCase(), `'${attrs.name.replaceAll("'", "''")}'!${table.attrs.ref}`);
        }
        if (type === "drawing") {
          for (const drawn of await file.links(path)) {
            const chart = drawn.type === "chart" && (await file.part(drawn.target));
            if (chart) charts.push(readChart(chart));
          }
        }
      }
    }
    return { sheets, charts, pivots: await Promise.all(pivots.map((path) => readPivot(file, path, names))) };
  } catch (error) {
    throw readable(error);
  }
}
