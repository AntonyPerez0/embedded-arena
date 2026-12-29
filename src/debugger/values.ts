// Shows the bytes of a variable the way its type means them.
import type { Type } from "./dwarf.ts";

export type Value = { name: string; type: string; text: string; address: number | null; size: number; inside: Value[] };
/** The bytes at an address, or null where there is no memory that can be read. */
export type Read = (address: number, size: number) => Uint8Array | null;

export const hex = (value: number, digits = 8) => `0x${(value >>> 0).toString(16).padStart(digits, "0")}`;
/** Show this many elements of an array, and go this deep into structs and pointers. */
const ELEMENTS = 64;
const DEEP = 4;
const TEXT = 80;

const printable = (byte: number) => (byte >= 32 && byte < 127 ? String.fromCharCode(byte) : byte === 10 ? "\\n" : byte === 13 ? "\\r" : `\\x${byte.toString(16).padStart(2, "0")}`);

/** The text up to its closing zero, in quotes. */
function quoted(bytes: Uint8Array): string {
  const end = bytes.indexOf(0);
  return `"${[...bytes.subarray(0, end < 0 ? bytes.length : end)].map(printable).join("")}"${end < 0 ? " and no closing zero" : ""}`;
}

function scalar(type: Type, bytes: Uint8Array, bits?: { from: number; count: number }): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type.kind === "number" && type.as === "float") return String(type.size === 4 ? Number(view.getFloat32(0, true).toPrecision(7)) : view.getFloat64(0, true));
  const isSigned = type.kind === "number" ? type.as === "signed" : type.kind === "enum";
  let whole = [...bytes].reduceRight((sum, byte) => sum * 256n + BigInt(byte), 0n);
  const width = bits?.count ?? type.size * 8;
  if (bits) whole = (whole >> BigInt(bits.from)) & ((1n << BigInt(width)) - 1n);
  const value = isSigned ? BigInt.asIntN(width, whole) : whole;
  if (type.kind === "enum") return `${type.values.get(Number(value)) ?? type.values.get(Number(whole)) ?? "no such name"} (${value})`;
  if (type.kind === "number" && type.as === "bool") return value === 0n ? "false" : value === 1n ? "true" : `${value}, which is not a bool`;
  if (type.kind === "number" && type.as === "char" && bits === undefined) return `${value} '${printable(bytes[0])}'`;
  return String(value);
}

const isChar = (type: Type) => type.kind === "number" && type.as === "char" && type.size === 1;

export function show(name: string, type: Type, address: number, read: Read, bits?: { from: number; count: number }, depth = 0): Value {
  const value = (text: string, inside: Value[] = []): Value => ({ name, type: type.name, text, address, size: type.size, inside });
  const nested = (label: string, of: Type, at: number, field?: { from: number; count: number }) => show(label, of, at, read, field, depth + 1);
  if (type.kind === "opaque") return value("");
  const bytes = read(address, type.size);
  if (!bytes) return value(`cannot be read at ${hex(address)}`);
  switch (type.kind) {
    case "pointer": {
      const at = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
      const { to } = type;
      if (isChar(to)) {
        const text = at === 0 ? null : read(at, TEXT) ?? read(at, 1);
        return value(text ? `${hex(at)} ${quoted(text)}` : hex(at));
      }
      return value(hex(at), at === 0 || to.kind === "opaque" || depth >= DEEP || !read(at, to.size) ? [] : [nested(`*${name}`, to, at)]);
    }
    case "array": {
      if (isChar(type.of)) return value(quoted(bytes));
      const inside = depth >= DEEP ? [] : Array.from({ length: Math.min(type.count, ELEMENTS) }, (_, i) => nested(`[${i}]`, type.of, address + i * type.of.size));
      const shown = inside.slice(0, 8).map(({ text }) => text || "…");
      return value(`{${shown.join(", ")}${type.count > shown.length ? ", …" : ""}}`, inside);
    }
    case "struct": {
      const inside = depth >= DEEP ? [] : type.members.map((member) => nested(member.name, member.type, address + member.offset, member.bits));
      return value(`{${inside.slice(0, 4).map((member) => `${member.name} = ${member.text || "…"}`).join(", ")}${inside.length > 4 || depth >= DEEP ? ", …" : ""}}`, inside);
    }
    default: return value(scalar(type, bytes, bits));
  }
}
