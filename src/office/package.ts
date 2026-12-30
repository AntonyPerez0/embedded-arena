// An Office file as a package: parts of XML, and the links between them. Says in words why a file cannot be opened.
import { all, parseXml, XmlError, type Xml } from "./xml.ts";
import { openZip, ZipError, type Archive } from "./zip.ts";

export type FileKind = "xlsx" | "docx" | "pptx";
export const FILE_KINDS: Record<FileKind, { app: string; a: string; format: string }> = {
  xlsx: { app: "Excel", a: "an Excel workbook", format: "spreadsheetml" },
  docx: { app: "Word", a: "a Word document", format: "wordprocessingml" },
  pptx: { app: "PowerPoint", a: "a PowerPoint presentation", format: "presentationml" },
};

/** The file is not one that can be checked. The message is for the learner. */
export class FileProblem extends Error {}

/** `type` is the last word of the relationship's type, such as "chart". */
export type Link = { id: string; type: string; target: string };
export type Package = {
  /** The path of the workbook, the document or the presentation. */
  main: string;
  part: (path: string) => Promise<Xml | undefined>;
  /** What a part links to inside the file. */
  links: (path: string) => Promise<Link[]>;
};

export const MAX_FILE = 50 * 1024 * 1024;

const resolve = (folder: string, target: string) => {
  const path: string[] = [];
  for (const name of (target.startsWith("/") ? target : `${folder}/${target}`).split("/")) {
    if (name === "..") path.pop();
    else if (name !== "" && name !== ".") path.push(name);
  }
  return path.join("/");
};

async function open(zip: Archive): Promise<Package> {
  const part = async (path: string) => {
    const text = await zip.text(path);
    return text === undefined ? undefined : parseXml(text);
  };
  const links = async (path: string) => {
    const cut = path.lastIndexOf("/") + 1;
    const file = await part(`${path.slice(0, cut)}_rels/${path.slice(cut)}.rels`);
    return all(file, "Relationship")
      .filter(({ attrs }) => attrs.TargetMode !== "External")
      .map(({ attrs }) => ({ id: attrs.Id, type: attrs.Type.slice(attrs.Type.lastIndexOf("/") + 1), target: resolve(path.slice(0, cut), attrs.Target) }));
  };
  const main = (await links("")).find(({ type }) => type === "officeDocument")?.target;
  if (!main) throw new ZipError("it has no document in it");
  return { main, part, links };
}

/** Opens a file that should be of one kind, and says what is wrong when it is not. */
export async function openPackage(bytes: Uint8Array<ArrayBuffer>, want: FileKind): Promise<Package> {
  const { app, a } = FILE_KINDS[want];
  const save = `In ${app}, choose File, Save As, and pick the type .${want}.`;
  if (bytes.length === 0) throw new FileProblem("This file is empty. Save it again and drop the new copy.");
  if (bytes.length > MAX_FILE) throw new FileProblem("This file is larger than 50 MB. The starter file is far smaller, so this is probably another file.");
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new FileProblem(`This file has a password, or it is in the old format of Office 2003. Remove the password if there is one. ${save}`);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new FileProblem(`This is not ${a}. If its name starts with "~$", it is only the mark that ${app} leaves while the real file is open. ${save}`);
  try {
    const zip = openZip(bytes);
    if (zip.has("mimetype")) throw new FileProblem(`This is an OpenDocument file. This task needs ${a}. Save it as .${want}.`);
    const file = await open(zip);
    const types = await file.part("[Content_Types].xml");
    // Most files name the type of each part. Some give one for every part with the same ending.
    const own = all(types, "Override").find(({ attrs }) => attrs.PartName.toLowerCase() === `/${file.main.toLowerCase()}`) ?? all(types, "Default").find(({ attrs }) => file.main.endsWith(`.${attrs.Extension}`));
    const type = own?.attrs.ContentType ?? "";
    if (type.includes("sheet.binary")) throw new FileProblem(`This is a binary workbook (.xlsb). ${save}`);
    const found = (Object.keys(FILE_KINDS) as FileKind[]).find((kind) => type.includes(FILE_KINDS[kind].format) || (kind === "xlsx" ? type.includes("ms-excel") : kind === "docx" ? type.includes("ms-word") : type.includes("ms-powerpoint")));
    if (found !== want) throw new FileProblem(found ? `This is ${FILE_KINDS[found].a}. This task needs ${a}.` : `This is not ${a}. ${save}`);
    return file;
  } catch (error) {
    throw readable(error);
  }
}

/** A damaged file in words for the learner. Any other error stays as it is. */
export const readable = (error: unknown) =>
  error instanceof ZipError || error instanceof XmlError
    ? new FileProblem(`This file is damaged: ${error instanceof XmlError ? "a part of it" : ""} ${error.message}.`.replace(/ {2,}/g, " ") + " Open it, save it again, and drop the new copy.")
    : error;
