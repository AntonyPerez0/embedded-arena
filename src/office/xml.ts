// A small XML reader for the parts of Office files. There is no DOMParser outside a page, and the tests run in Node.

/** An element. Names have no prefix, because each program picks its own. */
export type Xml = {
  name: string;
  /** By name without a prefix, except for a link to another part, which is "r:id" or "r:embed". */
  attrs: Record<string, string>;
  children: Xml[];
  /** The text directly in it. */
  text: string;
};

export class XmlError extends Error {}

const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<!\[CDATA\[(?<cdata>[\s\S]*?)\]\]>|<\/(?<close>[^\s>]+)\s*>|<(?<open>[^\s/>!?]+)(?<attrs>(?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(?<empty>\/?)>|(?<text>[^<]+)/y;
const ATTRIBUTE = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

const plain = (text: string) =>
  text.includes("&")
    ? text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex, decimal, name) => (name ? ENTITIES[name] ?? whole : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(decimal))))
    : text;
const local = (name: string) => name.slice(name.indexOf(":") + 1);

export function parseXml(source: string): Xml {
  const root: Xml = { name: "", attrs: {}, children: [], text: "" };
  const open = [root];
  /** The prefix for links to other parts. It is "r" in every file seen so far, but the file may say otherwise. */
  let links = "r";
  let at = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (at < source.length) {
    TOKEN.lastIndex = at;
    const groups = TOKEN.exec(source)?.groups;
    if (!groups) throw new XmlError(`cannot be read at character ${at}`);
    at = TOKEN.lastIndex;
    const top = open[open.length - 1];
    if (groups.text !== undefined) top.text += plain(groups.text);
    else if (groups.cdata !== undefined) top.text += groups.cdata;
    else if (groups.close !== undefined) {
      if (open.length === 1 || local(groups.close) !== top.name) throw new XmlError(`closes ${groups.close} at the wrong place`);
      open.pop();
      // Office writes some things twice, for new programs and for old ones. Only one of them counts.
      if (top.name === "AlternateContent") {
        const chosen = top.children.find(({ name }) => name === "Choice") ?? top.children.find(({ name }) => name === "Fallback");
        open[open.length - 1].children.splice(-1, 1, ...(chosen?.children ?? []));
      }
    } else if (groups.open !== undefined) {
      const attrs: Record<string, string> = {};
      for (const [, name, double, single] of groups.attrs.matchAll(ATTRIBUTE)) {
        const value = plain(double ?? single);
        if (name.startsWith("xmlns:") && value.endsWith("/officeDocument/2006/relationships")) links = name.slice(6);
        attrs[name.startsWith(`${links}:`) ? `r:${local(name)}` : local(name)] = value;
      }
      const element: Xml = { name: local(groups.open), attrs, children: [], text: "" };
      top.children.push(element);
      if (!groups.empty) open.push(element);
    }
  }
  if (open.length !== 1 || root.children.length !== 1) throw new XmlError("is not complete");
  return root.children[0];
}

/** The first element on a path of children, such as "pPr/numPr/numId". */
export function find(node: Xml | undefined, path: string): Xml | undefined {
  return path.split("/").reduce<Xml | undefined>((at, name) => at?.children.find((child) => child.name === name), node);
}

/** The `val` of an element, which is how Office writes most settings. */
export const val = (node: Xml | undefined, path: string) => find(node, path)?.attrs.val;

/** Every element with one of the names below this one, in the order of the file. */
export function all(node: Xml | undefined, ...names: string[]): Xml[] {
  return node ? node.children.flatMap((child) => [...(names.includes(child.name) ? [child] : []), ...all(child, ...names)]) : [];
}
