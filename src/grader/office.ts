// Judges a file for one task of the Office page, or the spreadsheet in the page. Nothing here sends anything anywhere.
import type { OfficeCheck, OfficeTask } from "../content/office.ts";
import { readDocument, type WordDocument } from "../office/docx.ts";
import type { FileKind } from "../office/package.ts";
import { readDeck, type Deck } from "../office/pptx.ts";
import type { Workbook } from "../office/sheet.ts";
import { readWorkbook } from "../office/xlsx.ts";
import { checkNotes, checkShort, checkShows, checkSlideNumbers, checkSlides } from "./deck.ts";
import { checkCaptions, checkChanged, checkContents, checkDeleted, checkHeadings, checkKept, checkNumbers } from "./document.ts";
import { checkChart, checkData, checkFormula, checkPivot } from "./workbook.ts";

/** Each problem is a sentence for the learner. Without one the check is passed. */
export type Judged = { name: string; problems: string[] };

type Files = { xlsx: Workbook; docx: WordDocument; pptx: Deck };
type Bytes = Uint8Array<ArrayBuffer>;
const READ: { [K in FileKind]: (bytes: Bytes) => Promise<Files[K]> } = { xlsx: readWorkbook, docx: readDocument, pptx: readDeck };

function judgeWorkbook(book: Workbook, starter: Workbook, check: OfficeCheck): string[] {
  switch (check.check) {
    case "data": return checkData(book, starter, check);
    case "formula": return checkFormula(book, check);
    case "pivot": return checkPivot(book, starter, check);
    case "chart": return checkChart(book, check);
    default: throw new Error(`${check.check} is not for a workbook`);
  }
}

function judgeDocument(document: WordDocument, starter: WordDocument, check: OfficeCheck): string[] {
  switch (check.check) {
    case "headings": return checkHeadings(document, check);
    case "numbers": return checkNumbers(document);
    case "contents": return checkContents(document);
    case "captions": return checkCaptions(document);
    case "changed": return checkChanged(document, check);
    case "deleted": return checkDeleted(document, check);
    case "kept": return checkKept(document, starter, check);
    default: throw new Error(`${check.check} is not for a document`);
  }
}

function judgeDeck(deck: Deck, check: OfficeCheck): string[] {
  switch (check.check) {
    case "slides": return checkSlides(deck, check);
    case "short": return checkShort(deck, check);
    case "shows": return checkShows(deck, check);
    case "slideNumbers": return checkSlideNumbers(deck);
    case "notes": return checkNotes(deck, check);
    default: throw new Error(`${check.check} is not for a deck`);
  }
}

/** Judges a learner's file beside the starter file that it was made from. Throws a FileProblem when it cannot be opened. */
export async function gradeFile({ checks }: Pick<OfficeTask, "checks">, kind: FileKind, own: Bytes, starter: Bytes): Promise<Judged[]> {
  const judge = async <K extends FileKind>(kind: K, how: (own: Files[K], starter: Files[K], check: OfficeCheck) => string[]) => {
    const [mine, theirs] = [await READ[kind](own), await READ[kind](starter)];
    return checks.map((check) => ({ name: check.name, problems: how(mine, theirs, check) }));
  };
  if (kind === "xlsx") return judge(kind, judgeWorkbook);
  return kind === "docx" ? judge(kind, judgeDocument) : judge(kind, (deck, _, check) => judgeDeck(deck, check));
}

/** Judges the spreadsheet in the page, which is one sheet. */
export const gradeSheet = ({ checks }: Pick<OfficeTask, "checks">, sheet: Workbook["sheets"][number]): Judged[] =>
  checks.map((check) => ({ name: check.name, problems: check.check === "formula" ? checkFormula({ sheets: [sheet], pivots: [], charts: [] }, check, sheet.name) : [] }));
