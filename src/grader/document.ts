// Judges a Word document: styles, numbered headings, the table of contents, captions and tracked changes.
import type { OfficeCheck } from "../content/office.ts";
import { paragraphsOf, type Block, type Paragraph, type WordDocument } from "../office/docx.ts";
import { inWords, plain, sameText } from "./words.ts";

type Of<K extends OfficeCheck["check"]> = Extract<OfficeCheck, { check: K }>;

/** A number that was typed: "2", "2." or "2.1 " at the start. */
const TYPED = /^\d+(\.\d+)*\.?\s+/;
const bare = (text: string) => plain(text).replace(TYPED, "");
const short = (text: string) => (text.length > 50 ? `${text.slice(0, 47).trimEnd()}...` : text);
const styleName = (style: string) => style.replace(/(^|\s)\p{L}/gu, (letter) => letter.toUpperCase()) || "Normal";
/** The headings of the document. Word gives the word "Contents" above a table of contents a style of its own, which is based on Heading 1. */
const headingsOf = (document: WordDocument) => paragraphsOf(document).filter(({ heading, contents, style }) => heading !== undefined && !contents && !/^(toc|contents) heading$/.test(style));

export function checkHeadings(document: WordDocument, { title, one, two }: Of<"headings">): string[] {
  const paragraphs = paragraphsOf(document).filter(({ contents }) => !contents);
  const wanted: [string, string][] = [[title, "title"], ...one.map((text): [string, string] => [text, "heading 1"]), ...two.map((text): [string, string] => [text, "heading 2"])];
  return wanted.flatMap(([text, style]) => {
    const found = paragraphs.filter((paragraph) => bare(paragraph.text) === bare(text));
    if (found.length === 0) return [`There is no paragraph "${text}" any more. It has to be a paragraph of its own.`];
    const right = ({ heading, style: own }: Paragraph) => (heading === undefined ? own : `heading ${heading}`) === style;
    return found.some(right) ? [] : [`"${text}" has the style ${styleName(found[0].style)}. Give it the style ${styleName(style)}.`];
  });
}

export function checkNumbers(document: WordDocument): string[] {
  const headings = headingsOf(document);
  if (headings.length === 0) return ["No paragraph has a heading style yet, so there is nothing to number."];
  return headings.flatMap(({ text, heading, number }) => {
    if (text.trim() === "") return [`An empty line has the style Heading ${heading}. It gets a number and a line in the table of contents. Delete the line, or give it the style Normal.`];
    const name = `"${short(text)}"`;
    if (TYPED.test(text)) return [`The number in ${name} is typed. Delete it, and let the multilevel list number the heading.`];
    if (!number || number.format === "none" || number.format === "bullet") return [`${name} has no automatic number. Choose Home, Multilevel List, and the list that shows "1 Heading 1".`];
    // "%1.%2" is the number of the chapter and then its own.
    return heading !== 1 && !number.text.includes("%1") ? [`${name} is numbered by itself and not as a part of its chapter, such as 2.1. Use one multilevel list for all headings.`] : [];
  });
}

export function checkContents(document: WordDocument): string[] {
  const paragraphs = paragraphsOf(document);
  const entries = paragraphs.filter(({ contents, text }) => contents && text.trim() !== "");
  if (entries.length === 0 && !paragraphs.some(({ contents }) => contents)) return ["There is no table of contents that Word made. A list typed by hand does not count. Choose References, Table of Contents."];
  // An entry is "2.1", a tab, the heading, a tab and the page.
  const listed = entries.map(({ text }) => text.replace(/\t[^\t]*$/, "").trim().replace(TYPED, ""));
  const headings = headingsOf(document).map(({ text }) => text.trim()).filter(Boolean);
  const update = "Click it, choose Update Table (or press F9), and update the entire table.";
  const lost = headings.filter((text) => !listed.some((entry) => bare(entry) === bare(text)));
  const old = listed.filter((entry) => !headings.some((text) => bare(text) === bare(entry)));
  return [
    ...(headings.length === 0 ? ["The table of contents has nothing to list, because no paragraph has a heading style."] : []),
    ...(lost.length ? [`The table of contents does not list ${inWords(lost.map((text) => `"${short(text)}"`), "and")}. ${update}`] : []),
    ...(old.length ? [`The table of contents lists ${inWords(old.map((text) => `"${short(text)}"`), "and")}, which is not a heading now. ${update}`] : []),
  ];
}

const isText = (block: Block): block is Paragraph => block.is === "paragraph";
/** What a caption counts, such as "Table". */
const labelOf = (paragraph: Paragraph) => paragraph.fields.map((code) => /^SEQ\s+"?([^\s"\\]+)/i.exec(code)?.[1]).find(Boolean);

export function checkCaptions({ blocks }: WordDocument): string[] {
  /** The caption of a block, or else the paragraphs where it should be. */
  const near = (at: number) => {
    const full = (block: Block) => !isText(block) || block.text.trim() !== "" || block.pictures > 0;
    const around = [blocks[at], blocks.slice(at + 1).find(full), blocks.slice(0, at).reverse().find(full)].filter((block) => block !== undefined).filter(isText);
    return { caption: around.find((block) => labelOf(block) !== undefined), around };
  };
  const labels: string[] = [];
  const judge = (what: string, label: string, at: number): string[] => {
    if (at < 0) return [`The ${what} of the starter file is not in the document any more.`];
    const { caption, around } = near(at);
    if (!caption) {
      const typed = around.find(({ text }) => new RegExp(`^${label}\\s*\\d`, "i").test(text.trim()));
      return [typed ? `"${short(typed.text.trim())}" is typed by hand, so its number will not change. Delete it, select the ${what}, and choose References, Insert Caption.` : `The ${what} has no caption. Select it and choose References, Insert Caption, with the label ${label}.`];
    }
    labels.push(labelOf(caption)!.toLowerCase());
    // What is left after "Table 1:".
    return /\p{L}/u.test(caption.text.trim().replace(/^\S+\s*[\d.-]*/, "")) ? [] : [`The caption "${caption.text.trim()}" does not say what the ${what} shows. Type it after the number.`];
  };
  const problems = [
    ...judge("table", "Table", blocks.findIndex((block) => !isText(block))),
    ...judge("picture", "Figure", blocks.findIndex((block) => isText(block) && block.pictures > 0)),
  ];
  const [table, picture] = labels;
  return table !== undefined && table === picture ? [...problems, "The table and the picture have the same label, so they are counted together. Use the label Table for one and Figure for the other."] : problems;
}

const TRACK = "Undo the change, choose Review, Track Changes, and make it again.";
const starting = (document: WordDocument, id: string, text: "text" | "before") => paragraphsOf(document).find((paragraph) => plain(paragraph[text]).startsWith(plain(id)) && !paragraph.contents);

export function checkChanged(document: WordDocument, { paragraph: id, from, to }: Of<"changed">): string[] {
  const now = starting(document, id, "text");
  if (!now) return [`There is no paragraph that starts with ${id} any more.`];
  const [text, before] = [plain(now.text), plain(now.before)];
  if (!text.includes(plain(to))) return [`${id} does not say "${to}" yet. It says: "${now.text.trim()}"`];
  if (text.includes(plain(from))) return [`${id} says "${to}", and it still says "${from}" too. Delete that word.`];
  return before.includes(plain(from)) && !before.includes(plain(to)) ? [] : [`${id} has the new words, but Word did not track the change, so a reviewer cannot see what was there. ${TRACK}`];
}

export function checkDeleted(document: WordDocument, { paragraph: id }: Of<"deleted">): string[] {
  if (starting(document, id, "text")) return [`${id} is still there. Delete the whole paragraph while changes are tracked.`];
  return starting(document, id, "before") ? [] : [`${id} is gone without a trace, because changes were not tracked. ${TRACK}`];
}

export function checkKept(document: WordDocument, starter: WordDocument, { starts, except }: Of<"kept">): string[] {
  return paragraphsOf(starter).flatMap(({ text }) => {
    const [id] = text.trim().split(/[\s:]/);
    if (!id.startsWith(starts) || except.includes(id)) return [];
    const own = starting(document, id, "before");
    if (!own) return [`${id} is not in the document any more, and that change was not tracked. ${TRACK}`];
    return sameText(own.before, text) ? [] : [`${id} was changed without tracking. In the starter file it reads: "${text.trim()}"`];
  });
}
