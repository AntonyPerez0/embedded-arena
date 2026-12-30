import { describe, expect, test } from "vitest";
import { CellError, columnName, evaluate, FormulaError, FUNCTION_NAMES, functionsIn, meaning, readEntry, readRange, readsCells, shift, showValue } from "../../src/office/formula.ts";
import { calculate, cellsIn } from "../../src/office/sheet.ts";

/** What a formula shows in H1 of a sheet with these cells. */
const show = (formula: string, cells: Record<string, string> = {}) => showValue(calculate("S", { ...cells, H1: `=${formula}` }).sheet.cells.get("H1")!.value);
const LOG = { A1: "A", A2: "B", A3: "A", A4: "a", B1: "1", B2: "2", B3: "3", B4: "4", C1: "PASS", C2: "FAIL", C3: "FAIL", D1: "x", D3: "TRUE" };

const table = (cases: [string, string][], cells: Record<string, string> = {}) => test.each(cases)("=%s is %s", (formula, answer) => expect(show(formula, cells)).toBe(answer));

describe("operators", () => {
  table([
    ["1+2*3", "7"], ["(1+2)*3", "9"], ["10-4-3", "3"], ["2^3^2", "64"], ["-2^2", "4"], ["2^-1", "0.5"], ["50%", "0.5"], ["200*5%", "10"], ["--3", "3"], ["+3", "3"],
    ["1/0", "#DIV/0!"], ["1/4", "0.25"], ['"a"&1+1&"b"', "a2b"], ['"say ""hi"""', 'say "hi"'], ['"3"*2', "6"], ['"x"*2', "#VALUE!"], ["TRUE+1", "2"], ["1.5e3", "1500"], [".5+1", "1.5"],
    ["1=1", "TRUE"], ["1<>1", "FALSE"], ["2>2", "FALSE"], ["2>=2", "TRUE"], ["1<1", "FALSE"], ["1<=1", "TRUE"], ["3>2", "TRUE"], ["2<3", "TRUE"], ["0.1+0.2=0.3", "TRUE"], ['"abc"="ABC"', "TRUE"], ['"b">"a"', "TRUE"], ['"a"<"b"', "TRUE"], ['1<"a"', "TRUE"], ['"z"<FALSE', "TRUE"], ["TRUE>FALSE", "TRUE"],
    ["10^400", "#NUM!"], ["0^0", "1"], ["1=1=TRUE", "TRUE"], ["(-8)^(1/3)", "#NUM!"], ["1E300*1E300", "#NUM!"], ["#N/A", "#N/A"], ["NOPE", "#NAME?"], ["NOPE(1)", "#NAME?"],
  ]);
  table([["Z9+1", "1"], ['Z9=""', "TRUE"], ["Z9=0", "TRUE"], ["Z9=FALSE", "TRUE"], ["Z9", "0"], ['Z9&"x"', "x"], ["B1:B3", "#SPILL!"], ["B1:B3*2", "#SPILL!"], ["SUM(B1:B3*2)", "12"], ["SUM((B1:B4>2)*B1:B4)", "7"], ["Nope!A1", "#REF!"], ["S!B2", "2"], ["'S'!B2", "2"], ["SUM(B:B)", "10"], ["SUM($B$1:B2)", "3"], ["SUM(B4:B1)", "10"], ["XFE1", "#REF!"], ["A0", "#REF!"]], LOG);
});

describe("functions", () => {
  table([
    ["SUM(B1:B4,10)", "20"], ["sum(b1:b4)", "10"], ["SUM(B1;B2)", "3"], ["SUM(A1:B2)", "3"], ['SUM("3",TRUE)', "4"], ["PRODUCT(B2:B4)", "24"], ["AVERAGE(B1:B4)", "2.5"], ["AVERAGE(A1:A3)", "#DIV/0!"], ["MIN(B1:B4)", "1"], ["MAX(B1:B4)", "4"], ["MIN(A1:A3)", "0"], ["MAX(A1:A3)", "0"], ["MAX(-5,-3)", "-3"],
    ["MEDIAN(B1:B4)", "2.5"], ["MEDIAN(B1:B3)", "2"], ["MEDIAN(A1:A2)", "#NUM!"], ["ROUND(STDEV.S(B1:B4),4)", "1.291"], ["ROUND(STDEV.P(B1:B4),4)", "1.118"], ["STDEV(B1)", "#DIV/0!"], ["STDEVP(B1)", "0"], ["LARGE(B1:B4,1)", "4"], ["LARGE(B1:B4,2)", "3"], ["SMALL(B1:B4,2)", "2"], ["SMALL(B1:B4,5)", "#NUM!"],
    ["COUNT(A1:B4)", "4"], ["COUNT(B1,Z1,1/0)", "1"], ["COUNTA(A1:C4)", "11"], ["COUNTBLANK(D1:D4)", "2"],
    ['COUNTIF(C1:C4,"FAIL")', "2"], ['COUNTIF(B1:B4,">2")', "2"], ['COUNTIF(B1:B4,">=2")', "3"], ['COUNTIF(B1:B4,"<2")', "1"], ['COUNTIF(B1:B4,"<=2")', "2"], ["COUNTIF(B1:B4,2)", "1"], ['COUNTIF(B1:B4,"2")', "1"], ['COUNTIF(B1:B4,"=2")', "1"], ['COUNTIF(B1:B4,"<>2")', "3"], ["COUNTIF(A1:A4,A1)", "3"], ['COUNTIF(C1:C4,"F*")', "2"], ['COUNTIF(C1:C4,"?ASS")', "1"], ['COUNTIF(C1:C4,"P")', "0"], ['COUNTIF(B1:B4,">"&B2)', "2"], ['COUNTIF(C1:C4,"")', "1"], ['COUNTIF(C1:C4,"<>")', "3"], ["COUNTIF(D1:D4,TRUE)", "1"], ['COUNTIF(A1:A4,">A")', "1"], ["COUNTIF(D1:D4,D1)", "1"],
    ['COUNTIFS(A1:A4,"A",C1:C4,"FAIL")', "1"], ['COUNTIFS(A1:A4,"A",C1:C3,"FAIL")', "#VALUE!"], ['COUNTIFS(A1:A4,"A",C1:C4)', "#VALUE!"],
    ['SUMIF(A1:A4,"A",B1:B4)', "8"], ['SUMIF(B1:B4,">2")', "7"], ['AVERAGEIF(A1:A4,"B",B1:B4)', "2"], ['AVERAGEIF(A1:A4,"Q",B1:B4)', "#DIV/0!"], ['SUMIFS(B1:B4,A1:A4,"A",B1:B4,">1")', "7"], ['AVERAGEIFS(B1:B4,A1:A4,"A")', "2.666666667"], ['SUMIF(A1:A4,"A",B1:B3)', "#VALUE!"], ['MINIFS(B1:B4,A1:A4,"A",B1:B4,">1")', "3"], ['MAXIFS(B1:B4,A1:A4,"B")', "2"], ['MAXIFS(B1:B4,A1:A4,"Q")', "0"],
    ["SUMPRODUCT(B1:B2,B3:B4)", "11"], ["SUMPRODUCT(B1:B2,B3:B3)", "#VALUE!"], ['SUMPRODUCT((A1:A4="A")*(B1:B4>1))', "2"],
    ['IF(B1<2,"low","high")', "low"], ['IF(B2<2,"low","high")', "high"], ["IF(FALSE,1)", "FALSE"], ["IF(TRUE,1,1/0)", "1"], ['IF("x",1,2)', "#VALUE!"], ['IF("true",1,2)', "1"], ['IF("false",1,2)', "2"], ["IF(,1,2)", "2"], ["IFS(B1>1,10,B2>1,20)", "20"], ["IFS(FALSE,1)", "#N/A"], ["IFERROR(1/0,7)", "7"], ["IFERROR(5,7)", "5"], ["IFNA(#N/A,7)", "7"], ["IFNA(1/0,7)", "#DIV/0!"], ["ISERROR(1/0)", "TRUE"], ["ISERROR(1)", "FALSE"],
    ["AND(TRUE,B1=1)", "TRUE"], ["AND(TRUE,B1=2)", "FALSE"], ["OR(FALSE,B1=2)", "FALSE"], ["OR(FALSE,B1=1)", "TRUE"], ["AND(A1:B1)", "TRUE"], ["NOT(1=1)", "FALSE"],
    ["ROUND(2.5,0)", "3"], ["ROUND(-2.5)", "-3"], ["ROUND(1.005,2)", "1.01"], ["ROUND(1234,-2)", "1200"], ["ROUNDUP(1.21,1)", "1.3"], ["ROUNDDOWN(-1.29,1)", "-1.2"], ["ROUNDUP(3.3*100,0)", "330"], ["INT(-1.5)", "-2"], ["ABS(-3)", "3"], ["SQRT(16)", "4"], ["SQRT(-1)", "#NUM!"], ["POWER(2,10)", "1024"], ["MOD(-3,2)", "1"], ["MOD(5,0)", "#DIV/0!"], ["LOG10(1000)", "3"], ["LOG10(0)", "#NUM!"], ["LN(EXP(2))", "2"], ["ROUND(PI(),4)", "3.1416"],
    ['LEN("abc")', "3"], ['LEFT("abc",2)', "ab"], ['LEFT("abc")', "a"], ['RIGHT("abc",2)', "bc"], ['RIGHT("abc",0)', ""], ['MID("abcd",2,2)', "bc"], ['TRIM("  a   b ")', "a b"], ['UPPER("ab")', "AB"], ['LOWER("AB")', "ab"], ['CONCAT(A1:A2,"!")', "AB!"], ['VALUE("2.5")', "2.5"], ['VALUE("x")', "#VALUE!"], ["ISNUMBER(B1)", "TRUE"], ["ISNUMBER(A1)", "FALSE"], ["ISBLANK(Z1)", "TRUE"], ["ISBLANK(A1)", "FALSE"], ["_xlfn.CONCAT(1,2)", "12"],
  ], LOG);
});

describe("lookups", () => {
  const PARTS = { A1: "10", B1: "ten", C1: "3.2", A2: "50", B2: "fifty", C2: "3.1", A3: "100", B3: "hundred", C3: "3", E1: "Pico", F1: "4", E2: "Buzzer", F2: "1" };
  table([
    ["VLOOKUP(50,A1:C3,2,FALSE)", "fifty"], ["VLOOKUP(50,A1:C3,3,0)", "3.1"], ["VLOOKUP(60,A1:C3,2,FALSE)", "#N/A"], ["VLOOKUP(60,A1:C3,2,TRUE)", "fifty"], ["VLOOKUP(60,A1:C3,2)", "fifty"], ["VLOOKUP(5,A1:C3,2)", "#N/A"], ["VLOOKUP(500,A1:C3,2)", "hundred"], ["VLOOKUP(50,A1:C3,4,FALSE)", "#REF!"], ["VLOOKUP(50,A1:C3,0,FALSE)", "#VALUE!"], ["VLOOKUP(50,A:C,2,FALSE)", "fifty"], ['VLOOKUP("50",A1:C3,2,FALSE)', "#N/A"], ['VLOOKUP("pico",E1:F2,2,FALSE)', "4"], ['VLOOKUP("Bu*",E1:F2,2,FALSE)', "1"], ["VLOOKUP(#N/A,A1:C3,2,FALSE)", "#N/A"],
    ["HLOOKUP(10,A1:C3,3,FALSE)", "100"], ["MATCH(100,A1:A3,0)", "3"], ["MATCH(60,A1:A3)", "2"], ["MATCH(60,A1:A3,1)", "2"], ["MATCH(3.15,C1:C3,-1)", "1"], ["MATCH(7,A1:A3,0)", "#N/A"],
    ["INDEX(B1:B3,2)", "fifty"], ["INDEX(A1:C1,3)", "3.2"], ["INDEX(A1:C3,3,2)", "hundred"], ["INDEX(A1:C3,4,1)", "#REF!"], ["INDEX(A1:C3,1,4)", "#REF!"], ["SUM(INDEX(A1:C3,0,1))", "160"], ["INDEX(B1:B3,MATCH(100,A1:A3,0))", "hundred"],
    ["XLOOKUP(50,A1:A3,C1:C3)", "3.1"], ["XLOOKUP(60,A1:A3,C1:C3)", "#N/A"], ['XLOOKUP(60,A1:A3,C1:C3,"none")', "none"], ["XLOOKUP(60,A1:A3,C1:C3,,-1)", "3.1"], ["XLOOKUP(60,A1:A3,C1:C3,,1)", "3"], ['XLOOKUP("p*",E1:E2,F1:F2,,2)', "4"], ['XLOOKUP("p*",E1:E2,F1:F2)', "#N/A"], ["XLOOKUP(50,A1:A3,C1:C2)", "#VALUE!"], ["SUM(XLOOKUP(10,A1:A3,A1:C3))", "13.2"], ["XLOOKUP(3.2,A1:C1,A2:C2)", "3.1"],
  ], PARTS);
});

test("a formula that cannot be read says what is wrong", () => {
  const fails = (formula: string, message: string) => expect(() => evaluate(formula, { read: () => null, lastRow: () => 1 }), formula).toThrow(new FormulaError(message));
  fails("", "There is nothing after the = sign.");
  fails("1+", "The formula stops too early. Something is missing at its end.");
  fails("SUM(1,2", "A ( has no ) that closes it.");
  fails("(1", "A ( has no ) that closes it.");
  fails("1)", "There is a ) without a ( before it, or something is missing before the ).");
  fails('"a', "A text starts with a double quote and has none at its end.");
  fails("1 2", 'The formula cannot be read at "2".');
  fails("SUM(1 2)", 'The formula cannot be read at "2".');
  fails("ABS()", "ABS has 0 arguments, and needs 1.");
  fails("ABS(1,2)", "ABS has 2 arguments, and needs 1.");
  fails("IF(1)", "IF has 1 argument, and needs 2 to 3.");
  fails("COUNTIFS(1)", "COUNTIFS has 1 argument, and needs at least 2.");
});

test("a sheet works its cells out in any order, and finds a circle", () => {
  const { sheet, problems } = calculate("S", { A1: "=A2*2", A2: "=A3+1", A3: "4", B1: "=B2", B2: "=B1", C1: "=1+", D1: "'=x", E1: "5%", E2: "true", E3: " " });
  const values = Object.fromEntries([...sheet.cells].map(([cell, { value }]) => [cell, showValue(value)]));
  expect(values).toEqual({ A1: "10", A2: "5", A3: "4", B1: "#CIRC!", B2: "#CIRC!", C1: "#NAME?", D1: "=x", E1: "0.05", E2: "TRUE" });
  expect(problems).toEqual({ C1: "The formula stops too early. Something is missing at its end." });
  expect(sheet.cells.get("A1")).toEqual({ value: 10, formula: "A2*2" });
  expect(sheet.cells.get("A3")).toEqual({ value: 4 });
});

test("filling down moves what has no $, also in ranges, other sheets and whole columns", () => {
  expect(shift("A1+$B$1+C$1+$D1", 1, 2)).toBe("B3+$B$1+D$1+$D3");
  expect(shift("SUM(Log!A1:B9)&\"A1\"", 0, 1)).toBe('SUM(Log!A2:B10)&"A1"');
  expect(shift("VLOOKUP(A2,'My A1'!$A:B,2,0)", 1, 1)).toBe("VLOOKUP(B3,'My A1'!$A:C,2,0)");
  expect(shift("LOG10(A1)+Table1[A1]", 0, 1)).toBe("LOG10(A2)+Table1[A1]");
  expect(shift("A1+B2", 0, -1)).toBe("#REF!+B1");
  expect(shift("A1", 0, 0)).toBe("A1");
  expect(shift("Z1", 1, 0)).toBe("AA1");
});

test("ranges, names of cells and what is typed", () => {
  expect(readRange("Log!$C$4:A2")).toEqual({ sheet: "Log", left: 1, top: 2, right: 3, bottom: 4 });
  expect(readRange("'It''s'!B2")).toEqual({ sheet: "It's", left: 2, top: 2, right: 2, bottom: 2 });
  expect(readRange("A:B")).toEqual({ sheet: undefined, left: 1, top: 1, right: 2, bottom: 1048576 });
  for (const text of ["", "A", "A1:B", "A:B2", "1", "A0", "XFE1", "A1048577", "Table1[A]"]) expect(readRange(text), text).toBeUndefined();
  expect([1, 26, 27, 52, 53, 702, 703, 16384].map(columnName)).toEqual(["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA", "XFD"]);
  expect(cellsIn("S!A1:B2")).toEqual(["A1", "B1", "A2", "B2"]);
  expect(() => cellsIn("nothing")).toThrow("nothing is not a range");
  expect([readEntry("=A1"), readEntry("3.3"), readEntry("-1e3"), readEntry("3 V"), readEntry(""), readEntry("False")]).toEqual([{ formula: "A1" }, { value: 3.3 }, { value: -1000 }, { value: "3 V" }, { value: null }, { value: false }]);
});

test("what a formula uses is known without working it out", () => {
  expect(functionsIn('_xlfn._xlws.FILTER(A1:A2,sum (B1)>0)&"MAX(1)"')).toEqual(["FILTER", "SUM"]);
  expect([readsCells("SUM(A1)"), readsCells("SUM(Log[Vout V])"), readsCells("SUM(3,4)"), readsCells('"A1"')]).toEqual([true, true, false, false]);
  expect(FUNCTION_NAMES).toContain("IF");
  for (const code of ["#DIV/0!", "#N/A", "#NAME?", "#NUM!", "#REF!", "#VALUE!", "#SPILL!", "#CIRC!"]) expect(meaning(code)).not.toBe(meaning("#NULL!"));
  expect(new CellError("#N/A").code).toBe("#N/A");
});
