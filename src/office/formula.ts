// The formulas of a spreadsheet: reads them, works them out, and moves them the way that filling down does.
// They follow Excel's rules, also where those surprise: -2^2 is 4, text compares without regard to case, and an empty cell counts as 0.

export type ErrorCode = "#DIV/0!" | "#N/A" | "#NAME?" | "#NUM!" | "#REF!" | "#VALUE!" | "#SPILL!" | "#CIRC!";
/** What stands in a cell when its formula has no answer. */
export class CellError {
  readonly code: string;
  constructor(code: string) {
    this.code = code;
  }
}
export type Value = number | string | boolean | null | CellError;
/** Where the cells of a formula come from. Columns and rows count from 1. */
export type Source = {
  /** The value of a cell. Undefined when there is no such sheet. */
  read: (sheet: string | undefined, column: number, row: number) => Value | undefined;
  /** The last row that is used, which is where "A:A" ends. */
  lastRow: (sheet: string | undefined) => number;
};

/** The formula cannot be read at all. Excel would not accept it. The message is for the learner. */
export class FormulaError extends Error {}

const MEANINGS: Record<string, string> = {
  "#DIV/0!": "the formula divides by zero or by an empty cell, or takes the average of nothing",
  "#N/A": "a lookup did not find what it looked for",
  "#NAME?": "the formula has a name that is not known: check the spelling of the function, and put text in double quotes",
  "#NUM!": "a number is outside what the function can take",
  "#REF!": "the formula points to a cell or a sheet that does not exist",
  "#VALUE!": "the formula calculates with text, or its ranges have different sizes",
  "#SPILL!": "the formula gives more than one value, and there is no room for them",
  "#CIRC!": "the formula depends on its own cell",
};
export const meaning = (code: string) => MEANINGS[code] ?? "the formula has no answer";

// ---------- cells and ranges

export const MAX_COLUMN = 16384, MAX_ROW = 1048576;
export function columnName(column: number): string {
  return column > 26 ? columnName(Math.floor((column - 1) / 26)) + columnName(((column - 1) % 26) + 1) : String.fromCharCode(64 + column);
}
const columnNumber = (name: string) => [...name.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
export const cellName = (column: number, row: number) => `${columnName(column)}${row}`;

export type Range = { sheet?: string; left: number; top: number; right: number; bottom: number };
const RANGE = /^(?:(?:'(?<quoted>(?:[^']|'')+)'|(?<sheet>[^'!]+))!)?\$?(?<c1>[A-Za-z]{1,3})(?:\$?(?<r1>\d{1,7}))?(?::\$?(?<c2>[A-Za-z]{1,3})(?:\$?(?<r2>\d{1,7}))?)?$/;

/** "Log!$A$1:F121" as numbers. "A:B" has every row. Undefined when it is something else. */
export function readRange(text: string): Range | undefined {
  const at = RANGE.exec(text.trim())?.groups;
  if (!at || (!at.r1 && !at.c2) || (at.c2 !== undefined && !at.r1 !== !at.r2)) return undefined;
  const [a, b] = [columnNumber(at.c1), columnNumber(at.c2 ?? at.c1)];
  const [m, n] = [Number(at.r1 ?? 1), Number(at.r2 ?? at.r1 ?? MAX_ROW)];
  if (Math.max(a, b) > MAX_COLUMN || Math.max(m, n) > MAX_ROW || Math.min(m, n) < 1) return undefined;
  return { sheet: at.quoted?.replaceAll("''", "'") ?? at.sheet, left: Math.min(a, b), right: Math.max(a, b), top: Math.min(m, n), bottom: Math.max(m, n) };
}

// ---------- reading a formula

type Token = { kind: "space" | "text" | "error" | "ref" | "number" | "name" | "table" | "op" | "other"; text: string };
const NAME = String.raw`[\p{L}_][\p{L}\d_.]*`;
const CELL = String.raw`\$?[A-Za-z]{1,3}\$?\d{1,7}`, COLUMN = String.raw`\$?[A-Za-z]{1,3}`;
const TOKEN = new RegExp(
  [
    String.raw`(?<space>\s+)`,
    String.raw`(?<text>"(?:[^"]|"")*")`,
    String.raw`(?<error>#(?:N\/A|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|NULL!|SPILL!|CALC!))`,
    String.raw`(?<ref>(?:(?:'(?:[^']|'')+'|${NAME})!)?(?:${CELL}(?::${CELL})?|${COLUMN}:${COLUMN})(?![\p{L}\d_.(!]))`,
    String.raw`(?<number>(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)`,
    String.raw`(?<name>${NAME})`,
    String.raw`(?<table>\[(?:[^[\]]|\[[^\]]*\])*\])`,
    String.raw`(?<op><=|>=|<>|[-+*/^&=<>%(),;])`,
    String.raw`(?<other>[\s\S])`,
  ].join("|"),
  "gu",
);

const tokens = (formula: string): Token[] =>
  [...formula.matchAll(TOKEN)].map(({ groups, 0: text }) => ({ kind: Object.entries(groups!).find(([, found]) => found !== undefined)![0] as Token["kind"], text }));

/** The functions that a formula calls, without the marks that Excel puts before newer ones in a file. */
export const functionsIn = (formula: string): string[] => {
  const all = tokens(formula).filter(({ kind }) => kind !== "space");
  return all.flatMap(({ kind, text }, i) => (kind === "name" && all[i + 1]?.text === "(" ? [text.toUpperCase().replace(/^(_XLFN\.|_XLWS\.)+/, "")] : []));
};
/** Whether a formula reads any cell, by its address or through a table. */
export const readsCells = (formula: string) => tokens(formula).some(({ kind }) => kind === "ref" || kind === "table");

/** The formula as it is after a copy so many columns to the right and rows down. What has a $ stays. */
export function shift(formula: string, columns: number, rows: number): string {
  if (columns === 0 && rows === 0) return formula;
  const move = (text: string) => {
    const cut = text.lastIndexOf("!") + 1;
    let lost = false;
    const moved = text.slice(cut).replace(/(\$?)([A-Za-z]{1,3})(?:(\$?)(\d+))?/g, (_, fixedColumn, column, fixedRow, row) => {
      const c = columnNumber(column) + (fixedColumn ? 0 : columns);
      const r = row === undefined ? 1 : Number(row) + (fixedRow ? 0 : rows);
      if (c < 1 || r < 1 || c > MAX_COLUMN || r > MAX_ROW) lost = true;
      return `${fixedColumn}${lost ? "" : columnName(c)}${row === undefined ? "" : `${fixedRow}${r}`}`;
    });
    return lost ? "#REF!" : text.slice(0, cut) + moved;
  };
  return tokens(formula).map(({ kind, text }) => (kind === "ref" ? move(text) : text)).join("");
}

type Node =
  | { is: "value"; value: Value }
  | { is: "range"; range: Range }
  | { is: "negative" | "percent"; of: Node }
  | { is: "two"; op: string; a: Node; b: Node }
  | { is: "call"; name: string; args: Node[] };

/** From what is done last to what is done first. All of them go from left to right, also ^. */
const LEVELS = [["=", "<>", "<", ">", "<=", ">="], ["&"], ["+", "-"], ["*", "/"], ["^"]];

function parse(formula: string): Node {
  const all = tokens(formula).filter(({ kind }) => kind !== "space");
  let at = 0;
  const next = () => all[at]?.text;
  const fail = (): never => {
    const token = all[at];
    if (!token) throw new FormulaError(all.length === 0 ? "There is nothing after the = sign." : "The formula stops too early. Something is missing at its end.");
    if (token.text === '"') throw new FormulaError("A text starts with a double quote and has none at its end.");
    if (token.text === ")") throw new FormulaError("There is a ) without a ( before it, or something is missing before the ).");
    throw new FormulaError(`The formula cannot be read at "${token.text}".`);
  };
  const two = (level: number): Node => {
    if (level === LEVELS.length) return sign();
    let a = two(level + 1);
    while (all[at]?.kind === "op" && LEVELS[level].includes(next())) {
      const op = all[at++].text;
      a = { is: "two", op, a, b: two(level + 1) };
    }
    return a;
  };
  const sign = (): Node => {
    if (next() === "-") return at++, { is: "negative", of: sign() };
    if (next() === "+") return at++, sign();
    let node = one();
    while (next() === "%") at++, (node = { is: "percent", of: node });
    return node;
  };
  const close = () => {
    if (at === all.length) throw new FormulaError("A ( has no ) that closes it.");
    if (next() !== ")") fail();
    at++;
  };
  const one = (): Node => {
    const token = all[at];
    if (!token) return fail();
    at++;
    if (token.kind === "number") return { is: "value", value: Number(token.text) };
    if (token.kind === "text") return { is: "value", value: token.text.slice(1, -1).replaceAll('""', '"') };
    if (token.kind === "error") return { is: "value", value: new CellError(token.text) };
    if (token.kind === "ref") {
      const range = readRange(token.text);
      return range ? { is: "range", range } : { is: "value", value: new CellError("#REF!") };
    }
    if (token.text === "(") {
      const node = two(0);
      close();
      return node;
    }
    if (token.kind === "name") {
      const name = token.text.toUpperCase();
      if (next() !== "(") return { is: "value", value: name === "TRUE" ? true : name === "FALSE" ? false : new CellError("#NAME?") };
      at++;
      const args: Node[] = [];
      while (next() !== ")") {
        // Nothing between two commas is an empty argument, as in Excel.
        if (next() === "," || next() === ";") args.push({ is: "value", value: null });
        else args.push(two(0));
        if (next() === "," || next() === ";") {
          at++;
          if (next() === ")") args.push({ is: "value", value: null });
        } else break;
      }
      close();
      return { is: "call", name: name.replace(/^(_XLFN\.|_XLWS\.)+/, ""), args };
    }
    at--;
    return fail();
  };
  const node = two(0);
  if (at < all.length) fail();
  return node;
}

// ---------- working it out

/** Rows of values. A single value is not one. */
type Table = Value[][];
type Result = Value | Table;
const isTable = (value: Result): value is Table => Array.isArray(value);
const error = (code: ErrorCode) => new CellError(code);
const list = (value: Result): Value[] => (isTable(value) ? value.flat() : [value]);

/** An error found on the way ends the formula, except where a function catches it. */
class Stop extends Error {
  readonly value: CellError;
  constructor(value: CellError) {
    super(value.code);
    this.value = value;
  }
}
const stop = (code: ErrorCode): never => {
  throw new Stop(error(code));
};

/** What is typed into a cell as a number, or NaN. */
const readNumber = (text: string) => (/^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*%?\s*$/i.test(text) ? (text.includes("%") ? Number(text.replace("%", "")) / 100 : Number(text)) : NaN);
function number(value: Value): number {
  if (value instanceof CellError) throw new Stop(value);
  if (typeof value === "string") {
    const read = readNumber(value);
    return Number.isNaN(read) ? stop("#VALUE!") : read;
  }
  return Number(value);
}
function text(value: Value): string {
  if (value instanceof CellError) throw new Stop(value);
  return showValue(value);
}
function truth(value: Value): boolean {
  if (typeof value !== "string") return number(value) !== 0;
  const upper = value.toUpperCase();
  return upper === "TRUE" || (upper !== "FALSE" && stop("#VALUE!"));
}
/** Excel compares numbers to 15 digits, so 0.1 + 0.2 equals 0.3. */
const round15 = (n: number) => Number(n.toPrecision(15));

/** Below 0, 0 or above 0. Numbers come before text, and text before TRUE and FALSE. */
function compare(a: Value, b: Value): number {
  for (const value of [a, b]) if (value instanceof CellError) throw new Stop(value);
  const like = (value: Value, other: Value) => value ?? (typeof other === "string" ? "" : typeof other === "boolean" ? false : 0);
  const [x, y] = [like(a, b), like(b, a)] as (number | string | boolean)[];
  const rank = (value: number | string | boolean) => ["number", "string", "boolean"].indexOf(typeof value);
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  if (typeof x === "string") return x.toLowerCase() < (y as string).toLowerCase() ? -1 : x.toLowerCase() === (y as string).toLowerCase() ? 0 : 1;
  return typeof x === "number" ? round15(x) - round15(y as number) : Number(x) - Number(y);
}

const finite = (n: number) => (Number.isFinite(n) ? n : stop("#NUM!"));
function operate(op: string, a: Value, b: Value): Value {
  switch (op) {
    case "&": return text(a) + text(b);
    case "+": return finite(number(a) + number(b));
    case "-": return finite(number(a) - number(b));
    case "*": return finite(number(a) * number(b));
    case "/": {
      const [x, y] = [number(a), number(b)];
      return y === 0 ? stop("#DIV/0!") : finite(x / y);
    }
    case "^": return finite(number(a) ** number(b));
    case "=": return compare(a, b) === 0;
    case "<>": return compare(a, b) !== 0;
    case "<": return compare(a, b) < 0;
    case ">": return compare(a, b) > 0;
    case "<=": return compare(a, b) <= 0;
    default: return compare(a, b) >= 0;
  }
}

/** "a*" and "?b" as Excel reads them. */
const pattern = (wild: string) => new RegExp(`^${wild.replace(/~([*?~])|([*?])|([.+^${"$"}{}()|[\]\\])/g, (_, literal, any, special) => (literal ? `\\${literal}` : any === "*" ? "[\\s\\S]*" : any ? "[\\s\\S]" : `\\${special}`))}$`, "i");

/** The test that a condition such as ">3.3" or "FAIL" stands for. */
function condition(given: Value): (value: Value) => boolean {
  if (typeof given !== "string") return (value) => value !== null && !(value instanceof CellError) && typeof value === typeof (given ?? 0) && compare(value, given) === 0;
  const [, op, rest] = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(given)!;
  const n = readNumber(rest);
  if (op === undefined || op === "=" || op === "<>") {
    const wild = pattern(rest);
    const equal = (value: Value) => {
      if (value instanceof CellError) return false;
      if (rest === "") return value === null || (value === "" && op === undefined);
      if (!Number.isNaN(n) && (typeof value === "number" || typeof value === "string")) return typeof value === "number" ? round15(value) === round15(n) : readNumber(value) === n;
      return value !== null && wild.test(showValue(value));
    };
    return op === "<>" ? (value) => !equal(value) : equal;
  }
  const limit = Number.isNaN(n) ? rest : n;
  return (value) => typeof value === typeof limit && operate(op, value, limit) === true;
}

/** The numbers in the arguments. In a range only numbers count, as in Excel. A value that is written in the formula has to be one. */
const numbers = (args: Result[]) =>
  args.flatMap((arg) =>
    isTable(arg)
      ? arg.flat().filter((value): value is number => {
          if (value instanceof CellError) throw new Stop(value);
          return typeof value === "number";
        })
      : [number(arg)],
  );
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const mean = (values: number[]) => (values.length ? sum(values) / values.length : stop("#DIV/0!"));
/** The least and the most of nothing is 0, as in Excel. */
const least = (values: number[]) => (values.length ? values.reduce((a, b) => Math.min(a, b)) : 0);
const most = (values: number[]) => (values.length ? values.reduce((a, b) => Math.max(a, b)) : 0);
const spread = (values: number[], less: number) => {
  if (values.length <= less) return stop("#DIV/0!");
  const middle = mean(values);
  return Math.sqrt(sum(values.map((value) => (value - middle) ** 2)) / (values.length - less));
};
/** What AND and OR look at. In a range they pass over text and empty cells. */
const flags = (args: Result[]) => args.flatMap((arg) => (isTable(arg) ? arg.flat().filter((value) => value !== null && typeof value !== "string") : [arg]));
const rounded = (toWhole: (n: number) => number) => ([n, digits = 0]: Result[]) => {
  const [value, scale] = [number(single(n)), 10 ** Math.trunc(number(single(digits)))];
  // To 15 digits first, or 1.005 to 2 places would be 1.00, and 2.5 volts in millivolts could be 2499.
  return (Math.sign(value) * toWhole(round15(Math.abs(value) * scale))) / scale;
};
const single = (value: Result): Value => (isTable(value) ? (value.length === 1 && value[0].length === 1 ? value[0][0] : stop("#VALUE!")) : value);

/** Which cells meet every condition. `pairs` are a range and what it has to be, in turn. */
function matching(pairs: Result[]): boolean[] {
  if (pairs.length === 0 || pairs.length % 2) stop("#VALUE!");
  const tests = pairs.flatMap((range, i) => (i % 2 ? [] : [{ cells: list(range), test: condition(single(pairs[i + 1])) }]));
  if (tests.some(({ cells }) => cells.length !== tests[0].cells.length)) stop("#VALUE!");
  return tests[0].cells.map((_, i) => tests.every(({ cells, test }) => test(cells[i])));
}
/** The numbers of one range where other ranges meet their conditions. */
const chosen = (values: Result, pairs: Result[]) => {
  const [cells, wanted] = [list(values), matching(pairs)];
  if (cells.length !== wanted.length) stop("#VALUE!");
  return numbers([[cells.filter((_, i) => wanted[i])]]);
};
/** SUMIF and AVERAGEIF put the range that is added up last, and may leave it out. */
const chosenLast = ([range, wanted, values = range]: Result[]) => chosen(values, [range, wanted]);

/** Where a value is in a list, or -1. `near` -1 takes the last that is not above it, 1 the first that is not below it. The list is sorted then. */
function position(wanted: Value, cells: Value[], near: number, wild = false): number {
  if (wanted instanceof CellError) throw new Stop(wanted);
  const same = wild && typeof wanted === "string" ? pattern(wanted) : null;
  const known = (value: Value) => value !== null && !(value instanceof CellError);
  const exact = cells.findIndex((value) => known(value) && (same ? typeof value === "string" && same.test(value) : typeof value === typeof (wanted ?? 0) && compare(value, wanted) === 0));
  if (exact >= 0 || near === 0) return exact;
  let best = -1;
  cells.forEach((value, i) => {
    if (typeof value !== typeof wanted || Math.sign(compare(value, wanted)) !== near) return;
    if (best < 0 || Math.sign(compare(value, cells[best])) === -near) best = i;
  });
  return best;
}
const columnsOf = (table: Table): Table => table[0].map((_, column) => table.map((row) => row[column]));
const table = (value: Result): Table => (isTable(value) ? value : [[value]]);
const orNA = (at: number) => (at < 0 ? stop("#N/A") : at);

function lookUp([wanted, given, nth, near = true]: Result[], turn: (table: Table) => Table) {
  const lines = turn(table(given));
  const n = Math.trunc(number(single(nth)));
  if (n < 1) stop("#VALUE!");
  if (n > lines[0].length) stop("#REF!");
  const sorted = truth(single(near));
  return lines[orNA(position(single(wanted), lines.map(([key]) => key), sorted ? -1 : 0, !sorted))][n - 1];
}

type Call = (args: Result[]) => Result;
const FUNCTIONS: Record<string, { min: number; max: number; call: Call }> = {};
const add = (names: string, min: number, max: number, call: Call) => names.split(" ").forEach((name) => (FUNCTIONS[name] = { min, max, call }));
const ANY = Infinity;

add("SUM", 1, ANY, (args) => finite(sum(numbers(args))));
add("PRODUCT", 1, ANY, (args) => finite(numbers(args).reduce((a, b) => a * b, 1)));
add("AVERAGE", 1, ANY, (args) => mean(numbers(args)));
add("MIN", 1, ANY, (args) => least(numbers(args)));
add("MAX", 1, ANY, (args) => most(numbers(args)));
add("MEDIAN", 1, ANY, (args) => {
  const sorted = numbers(args).sort((a, b) => a - b);
  const half = sorted.length / 2;
  return sorted.length === 0 ? stop("#NUM!") : sorted.length % 2 ? sorted[Math.floor(half)] : (sorted[half - 1] + sorted[half]) / 2;
});
add("STDEV STDEV.S", 1, ANY, (args) => spread(numbers(args), 1));
add("STDEVP STDEV.P", 1, ANY, (args) => spread(numbers(args), 0));
for (const [name, sign] of [["LARGE", -1], ["SMALL", 1]] as const) {
  add(name, 2, 2, ([range, nth]) => numbers([range]).sort((a, b) => sign * (a - b))[Math.ceil(number(single(nth))) - 1] ?? stop("#NUM!"));
}
add("COUNT", 1, ANY, (args) => args.flatMap(list).filter((value) => typeof value === "number").length);
add("COUNTA", 1, ANY, (args) => args.flatMap(list).filter((value) => value !== null).length);
add("COUNTBLANK", 1, 1, ([range]) => list(range).filter((value) => value === null || value === "").length);
add("COUNTIF", 2, 2, (args) => matching(args).filter(Boolean).length);
add("COUNTIFS", 2, ANY, (args) => matching(args).filter(Boolean).length);
add("SUMIF", 2, 3, (args) => sum(chosenLast(args)));
add("AVERAGEIF", 2, 3, (args) => mean(chosenLast(args)));
add("SUMIFS", 3, ANY, ([values, ...pairs]) => sum(chosen(values, pairs)));
add("AVERAGEIFS", 3, ANY, ([values, ...pairs]) => mean(chosen(values, pairs)));
add("MINIFS", 3, ANY, ([values, ...pairs]) => least(chosen(values, pairs)));
add("MAXIFS", 3, ANY, ([values, ...pairs]) => most(chosen(values, pairs)));
add("SUMPRODUCT", 1, ANY, (args) => {
  const lists = args.map(list);
  if (lists.some(({ length }) => length !== lists[0].length)) stop("#VALUE!");
  return sum(lists[0].map((_, i) => lists.reduce((product, cells) => product * (typeof cells[i] === "number" ? cells[i] : cells[i] instanceof CellError ? number(cells[i]) : 0), 1)));
});
add("AND", 1, ANY, (args) => flags(args).every(truth));
add("OR", 1, ANY, (args) => flags(args).some(truth));
add("NOT", 1, 1, ([value]) => !truth(single(value)));
add("ROUND", 1, 2, rounded((n) => Math.floor(n + 0.5)));
add("ROUNDUP", 1, 2, rounded(Math.ceil));
add("ROUNDDOWN", 1, 2, rounded(Math.floor));
add("INT", 1, 1, ([n]) => Math.floor(number(single(n))));
add("ABS", 1, 1, ([n]) => Math.abs(number(single(n))));
add("SQRT", 1, 1, ([n]) => finite(Math.sqrt(number(single(n)))));
add("POWER", 2, 2, ([a, b]) => operate("^", single(a), single(b)));
add("MOD", 2, 2, ([a, b]) => {
  const [n, by] = [number(single(a)), number(single(b))];
  return by === 0 ? stop("#DIV/0!") : n - by * Math.floor(n / by);
});
add("LOG10", 1, 1, ([n]) => finite(Math.log10(number(single(n)))));
add("LN", 1, 1, ([n]) => finite(Math.log(number(single(n)))));
add("EXP", 1, 1, ([n]) => finite(Math.exp(number(single(n)))));
add("PI", 0, 0, () => Math.PI);
add("LEN", 1, 1, ([value]) => text(single(value)).length);
add("LEFT", 1, 2, ([value, n = 1]) => text(single(value)).slice(0, Math.max(0, number(single(n)))));
add("RIGHT", 1, 2, ([value, n = 1]) => text(single(value)).slice(-number(single(n)) || Infinity));
add("MID", 3, 3, ([value, from, n]) => text(single(value)).slice(number(single(from)) - 1, number(single(from)) - 1 + number(single(n))));
add("TRIM", 1, 1, ([value]) => text(single(value)).trim().replace(/ +/g, " "));
add("UPPER", 1, 1, ([value]) => text(single(value)).toUpperCase());
add("LOWER", 1, 1, ([value]) => text(single(value)).toLowerCase());
add("CONCAT CONCATENATE", 1, ANY, (args) => args.flatMap(list).map(text).join(""));
add("VALUE", 1, 1, ([value]) => number(single(value)));
add("ISNUMBER", 1, 1, ([value]) => typeof single(value) === "number");
add("ISBLANK", 1, 1, ([value]) => single(value) === null);
add("VLOOKUP", 3, 4, (args) => lookUp(args, (rows) => rows));
add("HLOOKUP", 3, 4, (args) => lookUp(args, columnsOf));
add("MATCH", 2, 3, ([wanted, range, near = 1]) => orNA(position(single(wanted), list(range), -Math.sign(number(single(near))), number(single(near)) === 0)) + 1);
add("INDEX", 2, 3, ([range, row, column]) => {
  const rows = table(range);
  // In a single row or column one number is enough.
  const [r, c] = column === undefined && rows.length === 1 ? [1, number(single(row))] : [number(single(row)), number(single(column ?? (rows[0].length === 1 ? 1 : 0)))];
  if (r < 0 || c < 0 || r > rows.length || c > rows[0].length) stop("#REF!");
  const picked = (r === 0 ? rows : [rows[r - 1]]).map((cells) => (c === 0 ? cells : [cells[c - 1]]));
  return picked.length === 1 && picked[0].length === 1 ? picked[0][0] : picked;
});
add("XLOOKUP", 3, 5, ([wanted, range, results, missing = null, near = 0]) => {
  const [keys, rows] = [table(range), table(results)];
  const down = keys[0].length === 1;
  const lines = down ? rows : columnsOf(rows);
  if (lines.length !== keys.flat().length) stop("#VALUE!");
  const mode = number(single(near));
  const at = position(single(wanted), keys.flat(), mode === 2 ? 0 : mode, mode === 2);
  if (at < 0) return missing === null ? stop("#N/A") : missing;
  return lines[at].length === 1 ? lines[at][0] : down ? [lines[at]] : lines[at].map((value) => [value]);
});

/** These decide which of their arguments are worked out, so they get the arguments as they are written. */
const LAZY: Record<string, { min: number; max: number; call: (args: Node[], work: (node: Node) => Result) => Result }> = {
  IF: { min: 2, max: 3, call: ([test, yes, no], work) => (truth(single(work(test))) ? work(yes) : no ? work(no) : false) },
  IFS: {
    min: 2, max: ANY,
    call: (args, work) => {
      for (let i = 0; i + 1 < args.length; i += 2) if (truth(single(work(args[i])))) return work(args[i + 1]);
      return stop("#N/A");
    },
  },
  IFERROR: { min: 2, max: 2, call: ([value, other], work) => attempt(() => work(value), () => work(other)) },
  IFNA: { min: 2, max: 2, call: ([value, other], work) => attempt(() => work(value), (found) => (found.code === "#N/A" ? work(other) : found)) },
  ISERROR: { min: 1, max: 1, call: ([value], work) => attempt(() => (work(value), false), () => true) },
};
function attempt(work: () => Result, otherwise: (error: CellError) => Result): Result {
  let result: Result;
  try {
    result = work();
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    result = error.value;
  }
  return result instanceof CellError ? otherwise(result) : result;
}

/** The functions that the engine knows, by name. */
export const FUNCTION_NAMES = [...Object.keys(FUNCTIONS), ...Object.keys(LAZY)].sort();

/** The answer of a formula, which is written without its = sign. Throws a FormulaError when it cannot be read. */
export function evaluate(formula: string, source: Source): Value {
  const work = (node: Node): Result => {
    switch (node.is) {
      case "value":
        if (node.value instanceof CellError) throw new Stop(node.value);
        return node.value;
      case "range": {
        const { sheet, left, top, right, bottom } = node.range;
        const last = bottom === MAX_ROW ? Math.max(top, source.lastRow(sheet)) : bottom;
        const rows = Array.from({ length: last - top + 1 }, (_, r) => Array.from({ length: right - left + 1 }, (_, c) => source.read(sheet, left + c, top + r) ?? null));
        if (source.read(sheet, left, top) === undefined) stop("#REF!");
        if (rows.length > 1 || rows[0].length > 1) return rows;
        const [[value]] = rows;
        if (value instanceof CellError) throw new Stop(value);
        // A table of one cell, so that a function can tell a cell from a number that is written in the formula.
        return [[value]];
      }
      case "negative": return each(work(node.of), (value) => -number(value));
      case "percent": return each(work(node.of), (value) => number(value) / 100);
      case "two": return both(work(node.a), work(node.b), (a, b) => operate(node.op, a, b));
      case "call": {
        const { name, args } = node;
        const known = LAZY[name] ?? FUNCTIONS[name];
        if (!known) return stop("#NAME?");
        if (args.length < known.min || args.length > known.max) throw new FormulaError(`${name} has ${args.length} argument${args.length === 1 ? "" : "s"}, and needs ${known.min === known.max ? known.min : known.max === ANY ? `at least ${known.min}` : `${known.min} to ${known.max}`}.`);
        return LAZY[name] ? LAZY[name].call(args, work) : FUNCTIONS[name].call(args.map(name === "COUNT" || name === "COUNTA" ? (arg) => attempt(() => work(arg), (found) => found) : work));
      }
    }
  };
  const node = parse(formula);
  const result = attempt(() => work(node), (found) => found);
  if (!isTable(result)) return result;
  return result.length === 1 && result[0].length === 1 ? result[0][0] ?? 0 : error("#SPILL!");
}

/** Does something with each value. An error in one place of a range leaves the others. */
const guard = (work: () => Value) => attempt(work, (found) => found) as Value;
const each = (value: Result, work: (value: Value) => Value): Result => (isTable(value) ? value.map((row) => row.map((cell) => guard(() => work(cell)))) : work(value));
function both(a: Result, b: Result, work: (a: Value, b: Value) => Value): Result {
  if (!isTable(a) && !isTable(b)) return work(a, b);
  const [x, y] = [table(a), table(b)];
  const [rows, columns] = [Math.max(x.length, y.length), Math.max(x[0].length, y[0].length)];
  if (rows === 1 && columns === 1) return work(x[0][0], y[0][0]);
  const pick = (from: Table, r: number, c: number) => from[from.length === 1 ? 0 : r]?.[from[0].length === 1 ? 0 : c] ?? null;
  return Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => guard(() => work(pick(x, r, c), pick(y, r, c)))));
}

/** A value as a cell shows it, with at most ten digits. */
export function showValue(value: Value): string {
  if (value === null) return "";
  if (value instanceof CellError) return value.code;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return typeof value === "number" ? String(Number(value.toPrecision(10))) : value;
}

/** What a learner types into a cell: a formula after "=", or a value. */
export function readEntry(typed: string): { formula: string } | { value: Value } {
  if (typed.startsWith("=")) return { formula: typed.slice(1) };
  if (typed.startsWith("'")) return { value: typed.slice(1) };
  const n = readNumber(typed);
  if (!Number.isNaN(n)) return { value: n };
  const upper = typed.trim().toUpperCase();
  return { value: upper === "" ? null : upper === "TRUE" ? true : upper === "FALSE" ? false : typed };
}
