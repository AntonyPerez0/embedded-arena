// Reads what the compiler wrote into an ELF file about the source: its functions, variables and types (DWARF 4, as Clang writes it).
// The LLVM tools that are here have no dwarfdump, and objdump shows only code and lines.
import { readSections } from "../toolchain/elf.ts";

export type Member = { name: string; offset: number; type: Type; bits?: { from: number; count: number } };
/** `name` is the one that the source uses, such as "uint8_t". */
export type Type = { name: string; size: number } & (
  | { kind: "number"; as: "signed" | "unsigned" | "float" | "bool" | "char" }
  | { kind: "enum"; values: ReadonlyMap<number, string> }
  | { kind: "pointer"; readonly to: Type }
  | { kind: "array"; count: number; readonly of: Type }
  | { kind: "struct"; readonly members: Member[] }
  /** Void, a function, or something that this reader does not know. */
  | { kind: "opaque" }
);
/** Where a variable is. A register's number, or an address, which is counted from a register's value when `base` is set. */
export type Place = { register: number } | { address: number; base?: number };
export type Variable = { name: string; type: Type; line: number; place: Place | null };
/** Variables that exist only in a range of addresses, and the blocks inside it. */
export type Scope = { low: number; high: number; variables: Variable[]; inner: Scope[] };
export type SourceFunction = Scope & { name: string; file: string };
export type DebugInfo = { functions: SourceFunction[]; globals: Variable[] };

const TAG = {
  array: 0x01, class: 0x02, enumeration: 0x04, parameter: 0x05, block: 0x0b, member: 0x0d, pointer: 0x0f, reference: 0x10, unit: 0x11, struct: 0x13, typedef: 0x16, union: 0x17,
  inherits: 0x1c, subrange: 0x21, base: 0x24, const: 0x26, enumerator: 0x28, subprogram: 0x2e, variable: 0x34, volatile: 0x35, namespace: 0x39, rvalue: 0x42, atomic: 0x47,
};
const AT = {
  location: 0x02, name: 0x03, size: 0x0b, low: 0x11, high: 0x12, constant: 0x1c, upper: 0x2f, origin: 0x31, count: 0x37, offset: 0x38, encoding: 0x3e, file: 0x3a, line: 0x3b,
  frameBase: 0x40, specification: 0x47, type: 0x49, bitSize: 0x0d, bitOffset: 0x6b,
};
const ENCODING: Record<number, Extract<Type, { kind: "number" }>["as"]> = { 0x02: "bool", 0x04: "float", 0x05: "signed", 0x06: "signed", 0x07: "unsigned", 0x08: "unsigned" };

type Entry = { offset: number; tag: number; values: Map<number, number | string | Uint8Array>; children: Entry[] };

class Reader {
  at: number;
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  constructor(bytes: Uint8Array, at = 0) {
    this.bytes = bytes;
    this.at = at;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  u8 = () => this.view.getUint8(this.at++);
  u16 = () => this.view.getUint16((this.at += 2) - 2, true);
  u32 = () => this.view.getUint32((this.at += 4) - 4, true);
  u64 = () => this.u32() + this.u32() * 2 ** 32;
  leb(signed = false): number {
    let value = 0;
    let scale = 1;
    let byte: number;
    do {
      byte = this.u8();
      value += (byte & 0x7f) * scale;
      scale *= 128;
    } while (byte & 0x80);
    return signed && byte & 0x40 ? value - scale : value;
  }
  text(): string {
    const start = this.at;
    this.at = this.bytes.indexOf(0, start) + 1;
    return new TextDecoder().decode(this.bytes.subarray(start, this.at - 1));
  }
  take(length: number): Uint8Array {
    return this.bytes.subarray(this.at, (this.at += length));
  }
}

type Abbreviation = { tag: number; hasChildren: boolean; attributes: [name: number, form: number][] };

function readAbbreviations(bytes: Uint8Array, at: number): Map<number, Abbreviation> {
  const reader = new Reader(bytes, at);
  const found = new Map<number, Abbreviation>();
  for (let code = reader.leb(); code !== 0; code = reader.leb()) {
    const entry: Abbreviation = { tag: reader.leb(), hasChildren: reader.u8() === 1, attributes: [] };
    for (let name = reader.leb(), form = reader.leb(); name !== 0 || form !== 0; name = reader.leb(), form = reader.leb()) entry.attributes.push([name, form]);
    found.set(code, entry);
  }
  return found;
}

function readValue(reader: Reader, form: number, unit: number, strings: Uint8Array): number | string | Uint8Array {
  switch (form) {
    case 0x01: case 0x06: case 0x17: return reader.u32(); // addr, data4, sec_offset
    case 0x0b: case 0x0c: return reader.u8(); // data1, flag
    case 0x05: return reader.u16();
    case 0x07: case 0x20: return reader.u64(); // data8, ref_sig8
    case 0x0d: return reader.leb(true);
    case 0x0f: return reader.leb();
    case 0x08: return reader.text();
    case 0x0e: return new Reader(strings, reader.u32()).text();
    case 0x10: return reader.u32(); // ref_addr
    case 0x11: return unit + reader.u8();
    case 0x12: return unit + reader.u16();
    case 0x13: return unit + reader.u32();
    case 0x15: return unit + reader.leb();
    case 0x0a: return reader.take(reader.u8());
    case 0x03: return reader.take(reader.u16());
    case 0x04: return reader.take(reader.u32());
    case 0x09: case 0x18: return reader.take(reader.leb()); // block, exprloc
    case 0x19: return 1; // flag_present
    default: throw new Error(`the debug information has a form that is not known here: ${form}`);
  }
}

/** A location expression with one operation, which is all that Clang writes for variables in memory or in a register. */
function readPlace(expression: unknown, frame: Place | null): Place | null {
  if (!(expression instanceof Uint8Array) || expression.length === 0) return null;
  const reader = new Reader(expression);
  const op = reader.u8();
  let place: Place | null = null;
  if (op === 0x03) place = { address: reader.u32() };
  else if (op >= 0x50 && op <= 0x5f) place = { register: op - 0x50 };
  else if (op >= 0x70 && op <= 0x7f) place = { base: op - 0x70, address: reader.leb(true) };
  else if (op === 0x91 && frame && "register" in frame) place = { base: frame.register, address: reader.leb(true) };
  return reader.at === expression.length ? place : null;
}

export function readDebugInfo(elf: Uint8Array): DebugInfo {
  const sections = readSections(elf);
  const info = sections.get(".debug_info") ?? new Uint8Array();
  const strings = sections.get(".debug_str") ?? new Uint8Array();
  const abbreviations = sections.get(".debug_abbrev") ?? new Uint8Array();
  const entries = new Map<number, Entry>();
  const units: Entry[] = [];
  const reader = new Reader(info);
  while (reader.at < info.length) {
    const unit = reader.at;
    const end = unit + 4 + reader.u32();
    if (reader.u16() !== 4) throw new Error("the debug information is not DWARF 4");
    const known = readAbbreviations(abbreviations, reader.u32());
    reader.at++; // the size of an address
    const open: Entry[] = [];
    while (reader.at < end) {
      const offset = reader.at;
      const code = reader.leb();
      if (code === 0) {
        open.pop();
        continue;
      }
      const { tag, hasChildren, attributes } = known.get(code)!;
      const entry: Entry = { offset, tag, values: new Map(attributes.map(([name, form]) => [name, readValue(reader, form, unit, strings)])), children: [] };
      entries.set(offset, entry);
      (open.length > 0 ? open[open.length - 1].children : units).push(entry);
      if (hasChildren) open.push(entry);
    }
  }

  const number = (entry: Entry, attribute: number) => {
    const value = entry.values.get(attribute);
    return typeof value === "number" ? value : undefined;
  };
  /** The name of an entry, or of the declaration that it belongs to. */
  const nameOf = (entry: Entry): string => {
    const own = entry.values.get(AT.name);
    if (typeof own === "string") return own;
    const other = entries.get(number(entry, AT.specification) ?? number(entry, AT.origin) ?? -1);
    return other ? nameOf(other) : "";
  };
  const typeRef = (entry: Entry): number | undefined => {
    const own = number(entry, AT.type);
    if (own !== undefined) return own;
    const other = entries.get(number(entry, AT.specification) ?? number(entry, AT.origin) ?? -1);
    return other && typeRef(other);
  };

  const types = new Map<number | undefined, Type>([[undefined, { kind: "opaque", name: "void", size: 0 }]]);
  const typeAt = (offset: number | undefined): Type => {
    const known = types.get(offset);
    if (known) return known;
    const made = makeType(entries.get(offset!)!);
    types.set(offset, made);
    return made;
  };
  const makeType = (entry: Entry): Type => {
    const name = nameOf(entry);
    const size = number(entry, AT.size) ?? 0;
    const target = number(entry, AT.type);
    // Types can contain each other, so what is inside is only looked up when somebody asks.
    switch (entry.tag) {
      // uint8_t is an unsigned char, and a number to the learner. Only plain char is text.
      case TAG.base: return { kind: "number", name, size, as: name === "char" ? "char" : ENCODING[number(entry, AT.encoding)!] ?? "unsigned" };
      case TAG.enumeration: return { kind: "enum", name: name || "enum", size, values: new Map(entry.children.filter(({ tag }) => tag === TAG.enumerator).map((value) => [number(value, AT.constant)!, nameOf(value)])) };
      case TAG.pointer: case TAG.reference: case TAG.rvalue: {
        const mark = entry.tag === TAG.pointer ? "*" : "&";
        return { kind: "pointer", get name() { return `${typeAt(target).name} ${mark}`; }, size: 4, get to() { return typeAt(target); } };
      }
      case TAG.array: {
        const counts = entry.children.filter(({ tag }) => tag === TAG.subrange).map((range) => number(range, AT.count) ?? (number(range, AT.upper) ?? -1) + 1);
        return counts.reduceRight((of: Type, count): Type => ({ kind: "array", name: `${of.name.replace(/( \[.*)?$/, (rest) => ` [${count}]${rest.trim()}`)}`, size: count * of.size, count, of }), typeAt(target));
      }
      case TAG.struct: case TAG.class: case TAG.union: {
        let members: Member[] | undefined;
        return { kind: "struct", name: name || "struct", size, get members() { return (members ??= membersOf(entry)); } };
      }
      case TAG.typedef: return named(typeAt(target), name);
      case TAG.const: return named(typeAt(target), `const ${typeAt(target).name}`);
      case TAG.volatile: return named(typeAt(target), `volatile ${typeAt(target).name}`);
      case TAG.atomic: return named(typeAt(target), `_Atomic ${typeAt(target).name}`);
      default: return { kind: "opaque", name: name || "function", size };
    }
  };
  /** The same type under another name. What it looks up later stays that way. */
  const named = (type: Type, name: string): Type => Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(type), name: { value: name, enumerable: true } }) as Type;
  const membersOf = (entry: Entry): Member[] => entry.children
    .filter(({ tag, values }) => (tag === TAG.member && !values.has(AT.constant)) || tag === TAG.inherits)
    .flatMap((member): Member[] => {
      const type = typeAt(typeRef(member));
      const bits = number(member, AT.bitSize);
      const from = number(member, AT.bitOffset) ?? 0;
      // A base class brings its members along.
      if (member.tag === TAG.inherits) return type.kind === "struct" ? type.members.map((inner) => ({ ...inner, offset: inner.offset + (number(member, AT.offset) ?? 0) })) : [];
      if (bits === undefined) return [{ name: nameOf(member), offset: number(member, AT.offset) ?? 0, type }];
      const unit = type.size * 8;
      return [{ name: nameOf(member), offset: Math.floor(from / unit) * type.size, type, bits: { from: from % unit, count: bits } }];
    });

  const variable = (entry: Entry, frame: Place | null): Variable => ({ name: nameOf(entry), type: typeAt(typeRef(entry)), line: number(entry, AT.line) ?? 0, place: readPlace(entry.values.get(AT.location), frame) });
  const scope = (entry: Entry, frame: Place | null, outer: { low: number; high: number }): Scope => {
    const low = number(entry, AT.low) ?? outer.low;
    const length = number(entry, AT.high);
    const range = { low, high: length === undefined ? outer.high : low + length };
    return {
      ...range,
      variables: entry.children.filter(({ tag }) => tag === TAG.variable || tag === TAG.parameter).map((child) => variable(child, frame)).filter(({ name }) => name !== ""),
      inner: entry.children.filter(({ tag }) => tag === TAG.block).map((child) => scope(child, frame, range)),
    };
  };
  const found: DebugInfo = { functions: [], globals: [] };
  const visit = (entry: Entry, file: string) => {
    // The linker gives address 0 to what nothing uses.
    if (entry.tag === TAG.subprogram && number(entry, AT.low)) {
      found.functions.push({ ...scope(entry, readPlace(entry.values.get(AT.frameBase), null), { low: 0, high: 0 }), name: nameOf(entry), file });
    } else if (entry.tag === TAG.variable) {
      const made = variable(entry, null);
      if (made.name && made.place && "address" in made.place && made.place.address) found.globals.push(made);
    } else if (entry.tag === TAG.unit || entry.tag === TAG.namespace) for (const child of entry.children) visit(child, file);
  };
  for (const unit of units) visit(unit, nameOf(unit));
  return found;
}
