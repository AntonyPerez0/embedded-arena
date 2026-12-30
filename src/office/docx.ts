// Reads a Word document: paragraphs with their styles and numbers, tables, pictures, fields and tracked changes.
import { openPackage, readable } from "./package.ts";
import { all, find, val, type Xml } from "./xml.ts";

export type Paragraph = {
  is: "paragraph";
  /** The style's name in English, in lower case, such as "heading 1". Word keeps that name in every language. */
  style: string;
  /** 1 for Heading 1 and for a style that is based on it. */
  heading?: number;
  /** The number that Word puts before it. `text` has %1 for the number of the first level. */
  number?: { list: string; level: number; format: string; text: string };
  /** The text as it is with every tracked change accepted, and with every one rejected. */
  text: string;
  before: string;
  /** What is calculated in it, such as "SEQ Table \* ARABIC". */
  fields: string[];
  /** Whether it is a line of the table of contents. */
  contents: boolean;
  pictures: number;
};
export type Block = Paragraph | { is: "table"; paragraphs: Paragraph[] };
export type WordDocument = { blocks: Block[]; /** Whether changes are being tracked now. */ tracking: boolean };

/** Each paragraph of the document, also those in tables. */
export const paragraphsOf = ({ blocks }: Pick<WordDocument, "blocks">) => blocks.flatMap((block) => (block.is === "table" ? block.paragraphs : [block]));

type Style = { name: string; base?: string; numbering?: Xml };

/** The styles and lists of a document. */
class Looks {
  private readonly styles = new Map<string, Style>();
  private readonly normal: string;
  private readonly lists = new Map<string, Xml>();

  constructor(styles: Xml | undefined, numbering: Xml | undefined) {
    const paragraphs = all(styles, "style").filter(({ attrs }) => attrs.type === "paragraph");
    for (const style of paragraphs) {
      this.styles.set(style.attrs.styleId, { name: (val(style, "name") ?? "").toLowerCase(), base: val(style, "basedOn"), numbering: find(style, "pPr/numPr") });
    }
    this.normal = paragraphs.find(({ attrs }) => attrs.default === "1" || attrs.default === "true")?.attrs.styleId ?? "";
    const kinds = all(numbering, "abstractNum");
    for (const list of all(numbering, "num")) {
      const kind = kinds.find(({ attrs }) => attrs.abstractNumId === val(list, "abstractNumId"));
      // A list style keeps its levels in another list.
      const linked = val(kind, "numStyleLink");
      const levels = linked === undefined ? kind : kinds.find((other) => val(other, "styleLink") === linked);
      if (levels) this.lists.set(list.attrs.numId, levels);
    }
  }

  /** A style and those that it is based on. */
  private chain(id: string): Style[] {
    const found: Style[] = [];
    for (let style = this.styles.get(id); style && !found.includes(style); style = this.styles.get(style.base ?? "")) found.push(style);
    return found;
  }

  of(paragraph: Xml): Pick<Paragraph, "style" | "heading" | "number"> {
    const chain = this.chain(val(paragraph, "pPr/pStyle") ?? this.normal);
    const heading = chain.map(({ name }) => /^heading ([1-9])$/.exec(name)?.[1]).find(Boolean);
    const settings = [find(paragraph, "pPr/numPr"), ...chain.map(({ numbering }) => numbering)];
    const list = settings.map((numbering) => val(numbering, "numId")).find((id) => id !== undefined);
    const level = Number(settings.map((numbering) => val(numbering, "ilvl")).find((id) => id !== undefined) ?? (heading ? Number(heading) - 1 : 0));
    // List 0 means: no number here, whatever the style says.
    const look = list === undefined || list === "0" ? undefined : all(this.lists.get(list), "lvl").find(({ attrs }) => Number(attrs.ilvl) === level);
    return {
      style: chain[0]?.name ?? "",
      ...(heading && { heading: Number(heading) }),
      ...(look && { number: { list: list!, level, format: val(look, "numFmt") ?? "decimal", text: val(look, "lvlText") ?? "" } }),
    };
  }
}

/** Walks the body. Fields can go on over several paragraphs, as a table of contents does, so they are kept here. */
class Reader {
  readonly blocks: Block[] = [];
  private readonly open: { code: string; reading: boolean }[] = [];
  private readonly looks: Looks;

  constructor(looks: Looks) {
    this.looks = looks;
  }

  walk(node: Xml, into: Block[] = this.blocks) {
    for (const child of node.children) {
      if (child.name === "p") this.paragraph(child, into);
      else if (child.name === "tbl") {
        const inside: Block[] = [];
        this.walk(child, inside);
        into.push({ is: "table", paragraphs: paragraphsOf({ blocks: inside }) });
      } else this.walk(child, into);
    }
  }

  private inContents = () => this.open.some(({ code }) => /^\s*TOC\b/.test(code));

  private paragraph(node: Xml, into: Block[]) {
    const paragraph: Paragraph = { is: "paragraph", ...this.looks.of(node), text: "", before: "", fields: [], contents: this.inContents(), pictures: 0 };
    into.push(paragraph);
    const done = () => {
      const field = this.open.pop();
      if (field) paragraph.fields.push(field.code.trim());
    };
    const run = (at: Xml, inserted: boolean, deleted: boolean) => {
      for (const child of at.children) {
        const say = (text: string) => {
          if (!deleted) paragraph.text += text;
          if (!inserted) paragraph.before += text;
        };
        switch (child.name) {
          case "pPr": case "rPr": break;
          case "t": case "delText": say(child.text); break;
          case "tab": say("\t"); break;
          case "br": case "cr": say("\n"); break;
          case "noBreakHyphen": say("-"); break;
          case "ins": case "moveTo": run(child, true, deleted); break;
          case "del": case "moveFrom": run(child, inserted, true); break;
          case "fldSimple":
            this.open.push({ code: child.attrs.instr ?? "", reading: false });
            paragraph.contents ||= this.inContents();
            run(child, inserted, deleted);
            done();
            break;
          case "fldChar":
            if (child.attrs.fldCharType === "begin") this.open.push({ code: "", reading: true });
            else if (child.attrs.fldCharType === "separate") {
              const field = this.open.at(-1);
              if (field) field.reading = false;
              // The first line of a table of contents is in the paragraph where the field begins.
              paragraph.contents ||= this.inContents();
            }
            else done();
            break;
          case "instrText": {
            const field = this.open.at(-1);
            if (field?.reading) field.code += child.text;
            break;
          }
          case "drawing": case "pict": case "object":
            if (all(child, "blip", "imagedata", "chart").length > 0) paragraph.pictures++;
            // A caption under a picture that floats is in a text box.
            for (const box of all(child, "txbxContent")) this.walk(box, into);
            break;
          default: run(child, inserted, deleted);
        }
      }
    };
    run(node, false, false);
  }
}

export async function readDocument(bytes: Uint8Array<ArrayBuffer>): Promise<WordDocument> {
  const file = await openPackage(bytes, "docx");
  try {
    const links = await file.links(file.main);
    const linked = async (type: string) => {
      const link = links.find((link) => link.type === type);
      return link && file.part(link.target);
    };
    const reader = new Reader(new Looks(await linked("styles"), await linked("numbering")));
    const body = find(await file.part(file.main), "body");
    if (body) reader.walk(body);
    const tracking = find(await linked("settings"), "trackRevisions");
    return { blocks: reader.blocks, tracking: tracking !== undefined && !["0", "false"].includes(tracking.attrs.val) };
  } catch (error) {
    throw readable(error);
  }
}
