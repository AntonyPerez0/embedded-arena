import { describe, expect, test } from "vitest";
import { paragraphsOf, readDocument } from "../../src/office/docx.ts";
import { showValue } from "../../src/office/formula.ts";
import { MAX_FILE, type FileKind } from "../../src/office/package.ts";
import { readDeck } from "../../src/office/pptx.ts";
import { readWorkbook } from "../../src/office/xlsx.ts";
import { parseXml } from "../../src/office/xml.ts";
import { edit, sample, starter, unzip, zip, type Bytes } from "../office/help.ts";

const READ = { xlsx: readWorkbook, docx: readDocument, pptx: readDeck };
const refused = (kind: FileKind, bytes: Bytes) => READ[kind](bytes).then(() => "opened", (error: Error) => `${error.constructor.name}: ${error.message}`);

describe("files that Microsoft Office saved", () => {
  test("Excel: a formula that was filled down is written once, and each cell gets its own", async () => {
    const { sheets } = await readWorkbook(sample("real/VLookupFullColumn.xlsx"));
    expect(sheets.map(({ name }) => name)).toEqual(["Sheet1", "Sheet2", "Sheet3"]);
    const { cells } = sheets[0];
    expect([cells.get("B4"), cells.get("B5")!.formula, cells.get("B40")!.formula]).toEqual([{ value: "Value1", formula: "VLOOKUP(A4,$D:$E,2,0)" }, "VLOOKUP(A5,$D:$E,2,0)", "VLOOKUP(A40,$D:$E,2,0)"]);
    expect(showValue(cells.get("B40")!.value)).toBe("#N/A");
  });

  test("Excel: a pivot table that reads a table by its name, and a chart with titles on its axes", async () => {
    const { pivots, charts } = await readWorkbook(sample("real/DataTableCities.xlsx"));
    expect(pivots).toEqual([{ source: { sheet: "Table", ref: "C2:F15" }, rows: ["City"], columns: [], values: [{ field: "Latitude", by: "sum" }, { field: "Longitude", by: "sum" }, { field: "Population", by: "sum" }] }]);
    expect(charts).toEqual([{ kinds: ["scatter"], title: { shown: false, text: "" }, x: { shown: true, text: "Longitude" }, y: { shown: true, text: "Latitude" }, series: [{ x: "Table!$E$3:$E$14", y: "Table!$D$3:$D$14" }, { x: "Table!$K$3:$K$14", y: "Table!$J$3:$J$14" }, { x: "Formula!$B$5", y: "Formula!$A$5" }, { x: "Formula!$B$9", y: "Formula!$A$9" }] }]);
  });

  test("Excel: rows and columns of a pivot table, an automatic chart title, and cells without an address", async () => {
    const { pivots } = await readWorkbook(sample("real/ExcelPivotTableSample.xlsx"));
    expect(pivots[0]).toEqual({ source: { sheet: "Tabelle1", ref: "A1:C4" }, rows: ["Field1"], columns: ["Field3"], values: [{ field: "Field2", by: "sum" }] });
    const { charts } = await readWorkbook(sample("real/SimpleScatterChart.xlsx"));
    expect(charts[0]).toMatchObject({ title: { shown: true, text: "" }, x: { shown: false } });
    const { sheets } = await readWorkbook(sample("real/InlineString.xlsx"));
    expect(sheets[0].cells.size).toBeGreaterThan(0);
  });

  test("Excel: an empty v is no value, but a formula may give a text without a character", async () => {
    const v = async (type: string, value: string) => {
      const bytes = edit(starter("test-log.xlsx"), "xl/worksheets/sheet3.xml", (text) => text.replace(/<c r="B3"[^>]*\/>|<c r="B3"[^>]*>.*?<\/c>/, `<c r="B3"${type}><f>A1</f>${value}</c>`));
      return (await readWorkbook(bytes)).sheets[2].cells.get("B3");
    };
    for (const type of ["", ' t="n"', ' t="s"', ' t="b"', ' t="e"']) for (const empty of ["<v></v>", "<v/>", ""]) expect(await v(type, empty), type + empty).toEqual({ value: null, formula: "A1" });
    expect(await v(' t="str"', "<v></v>")).toEqual({ value: "", formula: "A1" });
    expect(await v("", "<v>0</v>")).toEqual({ value: 0, formula: "A1" });
  });

  test("Word: a table of contents, and the headings that it lists", async () => {
    const all = paragraphsOf(await readDocument(sample("real/toc.docx")));
    const contents = all.filter((paragraph) => paragraph.contents && paragraph.text);
    expect([contents.length, contents[0].text, contents[10].text]).toEqual([11, "Article 1\t92", "Article 11\t4"]);
    expect(all.filter(({ heading, style }) => heading === 1 && style === "heading 1")).toHaveLength(11);
    // Word bases this one on Heading 1.
    expect(all.find(({ text }) => text === "Contents")).toMatchObject({ style: "toc heading", heading: 1, contents: false });
  });

  test("Word: tracked changes, numbered headings and a caption", async () => {
    const changed = await readDocument(sample("real/58067.docx"));
    expect(changed.tracking).toBe(true);
    const all = paragraphsOf(changed);
    expect(all[2]).toMatchObject({ style: "heading 2", text: "", before: "This is another Test." });
    expect(all.at(-1)).toMatchObject({ text: "This is a whole paragraph where one word is deleted.", before: "This is a whole paragraph where only one word is deleted." });
    const numbered = paragraphsOf(await readDocument(sample("real/numbered-headings.docx"))).filter(({ heading }) => heading === 2);
    expect(numbered[0]).toMatchObject({ text: "Implicitly typed local variables", number: { level: 1, format: "decimal", text: "%1.%2" } });
    const { blocks, tracking } = await readDocument(sample("real/captions.docx"));
    expect(tracking).toBe(false);
    const table = blocks.findIndex(({ is }) => is === "table");
    expect(blocks[table + 1]).toMatchObject({ style: "caption", text: "Table 1", fields: ["SEQ Table \\* ARABIC"] });
    expect(blocks.filter((block) => block.is === "paragraph" && block.pictures > 0).length).toBeGreaterThan(0);
  });

  test("PowerPoint: titles, lines, a picture, a chart and the slide number", async () => {
    const { slides } = await readDeck(sample("real/layouts.pptx"));
    expect(slides).toHaveLength(10);
    expect(slides[0]).toEqual({ title: "Centered Title", lines: ["subtitle"], figures: [], numbered: false, notes: "" });
    expect(slides[8]).toMatchObject({ title: "Picture with Caption", lines: ["Some text"], figures: [{ is: "picture" }] });
    expect(slides.map(({ numbered }) => numbered).indexOf(true)).toBe(9);
    expect((await readDeck(sample("real/bar-chart.pptx"))).slides).toEqual([{ title: "My Bar Chart", lines: [], figures: [{ is: "chart", alt: "" }], numbered: false, notes: "" }]);
  });
});

describe("files that cannot be checked", () => {
  const book = starter("test-log.xlsx");

  test("each says what it is and what to do", async () => {
    const save = "In Excel, choose File, Save As, and pick the type .xlsx.";
    expect(await refused("xlsx", new Uint8Array())).toBe("FileProblem: This file is empty. Save it again and drop the new copy.");
    expect(await refused("xlsx", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toBe(`FileProblem: This file has a password, or it is in the old format of Office 2003. Remove the password if there is one. ${save}`);
    expect(await refused("xlsx", new Uint8Array(Buffer.from("Run,Board\n1,A\n")))).toBe(`FileProblem: This is not an Excel workbook. If its name starts with "~$", it is only the mark that Excel leaves while the real file is open. ${save}`);
    expect(await refused("xlsx", starter("requirements.docx"))).toBe("FileProblem: This is a Word document. This task needs an Excel workbook.");
    expect(await refused("docx", starter("design-review.pptx"))).toBe("FileProblem: This is a PowerPoint presentation. This task needs a Word document.");
    expect(await refused("pptx", book)).toBe("FileProblem: This is an Excel workbook. This task needs a PowerPoint presentation.");
    expect(await refused("xlsx", zip({ mimetype: "application/vnd.oasis.opendocument.spreadsheet" }))).toBe("FileProblem: This is an OpenDocument file. This task needs an Excel workbook. Save it as .xlsx.");
    expect(await refused("xlsx", zip({ "a.txt": "hello" }))).toBe("FileProblem: This file is damaged: it has no document in it. Open it, save it again, and drop the new copy.");
    expect(await refused("xlsx", edit(book, "[Content_Types].xml", (text) => text.replace("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml", "application/vnd.ms-excel.sheet.binary.macroEnabled.main")))).toBe(`FileProblem: This is a binary workbook (.xlsb). ${save}`);
    expect(await refused("xlsx", new Uint8Array(MAX_FILE + 1))).toContain("larger than 50 MB");
    expect(await refused("xlsx", new Uint8Array(MAX_FILE))).toContain("This is not an Excel workbook");
  });

  test("a file that is cut off or scrambled is called damaged", async () => {
    expect(await refused("xlsx", book.slice(0, 5000))).toContain("damaged: its end is missing");
    const scrambled = book.slice();
    scrambled.fill(7, 60, 9000);
    expect(await refused("xlsx", scrambled)).toContain("FileProblem: This file is damaged");
    expect(await refused("xlsx", edit(book, "xl/workbook.xml", (text) => text.slice(0, 300)))).toContain("FileProblem: This file is damaged");
    expect(await refused("xlsx", edit(book, "xl/worksheets/sheet1.xml", (text) => text.replace('r="A1"', 'r="?"')))).toContain("damaged: a part of it has a cell at an impossible place");
    const sheet = Object.keys(unzip(book)).find((path) => path.endsWith("sheet2.xml"))!;
    expect(await refused("xlsx", edit(book, sheet, (text) => text.replace("</sheetData>", "</row>")))).toContain("closes row at the wrong place");
  });
});

test("XML: names lose their prefix, links keep one, and only one of two alternatives counts", () => {
  const xml = parseXml(`<?xml version="1.0"?><!-- c --><x:a xmlns:x="u" xmlns:rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships" rel:id='rId1' x:val="a &amp; &#66;&#x43; &lt;">
    <mc:AlternateContent><mc:Choice><b/></mc:Choice><mc:Fallback><c/></mc:Fallback></mc:AlternateContent><d>1<![CDATA[<2>]]></d></x:a>`);
  expect(xml).toMatchObject({ name: "a", attrs: { "r:id": "rId1", val: "a & BC <" }, children: [{ name: "b" }, { name: "d", text: "1<2>" }] });
  for (const broken of ["", "<a>", "<a></b>", "<a/><b/>", "a < b", "</a>"]) expect(() => parseXml(broken), broken).toThrow();
});
