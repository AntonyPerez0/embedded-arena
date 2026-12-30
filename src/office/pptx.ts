// Reads a PowerPoint presentation: the title of each slide, its lines, what is shown on it, and the notes.
import { openPackage, readable, type Package } from "./package.ts";
import { drawnText } from "./xlsx.ts";
import { all, find, type Xml } from "./xml.ts";

export type Figure = { is: "picture" | "chart" | "table" | "diagram"; /** What a screen reader says. */ alt: string };
export type Slide = {
  /** The text in the title placeholder. Undefined when the slide has no such placeholder. */
  title?: string;
  /** The paragraphs with text outside the title, the footer and tables. */
  lines: string[];
  figures: Figure[];
  /** Whether it shows its number. */
  numbered: boolean;
  notes: string;
};
export type Deck = { slides: Slide[] };

const GRAPHICS: Record<string, Figure["is"]> = { chart: "chart", chartex: "chart", table: "table", diagram: "diagram" };
/** The placeholders that belong to every slide, not to what this one says. */
const FURNITURE = ["sldNum", "dt", "ftr", "hdr"];

function readSlide(node: Xml, notes: string): Slide {
  const slide: Slide = { lines: [], figures: [], numbered: false, notes };
  const shape = (at: Xml) => {
    const own = at.children.find(({ name }) => /^nv\w*Pr$/.test(name));
    const { descr = "", hidden } = find(own, "cNvPr")?.attrs ?? {};
    if (hidden === "1" || hidden === "true") return;
    const holder = find(own, "nvPr/ph")?.attrs.type;
    switch (at.name) {
      case "grpSp": case "spTree": return at.children.forEach(shape);
      case "pic": return void slide.figures.push({ is: "picture", alt: descr });
      case "graphicFrame": {
        const uri = find(at, "graphic/graphicData")?.attrs.uri ?? "";
        const is = GRAPHICS[uri.slice(uri.lastIndexOf("/") + 1)];
        return void (is && slide.figures.push({ is, alt: descr }));
      }
      case "sp": {
        const text = drawnText(find(at, "txBody"));
        if (holder === "title" || holder === "ctrTitle") slide.title = text.replace(/\s+/g, " ").trim();
        else if (all(find(at, "txBody"), "fld").some(({ attrs }) => attrs.type === "slidenum")) slide.numbered = true;
        else if (!FURNITURE.includes(holder ?? "")) slide.lines.push(...text.split("\n").map((line) => line.trim()).filter(Boolean));
      }
    }
  };
  const tree = find(node, "cSld/spTree");
  if (tree) shape(tree);
  return slide;
}

async function readNotes(file: Package, slide: string): Promise<string> {
  const link = (await file.links(slide)).find(({ type }) => type === "notesSlide");
  const notes = link && (await file.part(link.target));
  return all(notes, "sp").filter((shape) => find(shape, "nvSpPr/nvPr/ph")?.attrs.type === "body").map((shape) => drawnText(find(shape, "txBody"))).join("\n").trim();
}

export async function readDeck(bytes: Uint8Array<ArrayBuffer>): Promise<Deck> {
  const file = await openPackage(bytes, "pptx");
  try {
    const [deck, links] = [await file.part(file.main), await file.links(file.main)];
    const slides: Slide[] = [];
    for (const { attrs } of all(find(deck, "sldIdLst"), "sldId")) {
      const path = links.find(({ id }) => id === attrs["r:id"])?.target;
      const part = path && (await file.part(path));
      if (part) slides.push(readSlide(part, await readNotes(file, path)));
    }
    return { slides };
  } catch (error) {
    throw readable(error);
  }
}
