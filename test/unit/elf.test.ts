import { expect, test } from "vitest";
import { flashImage, readSections } from "../../src/toolchain/elf.ts";

type Segment = { type: number; address: number; bytes: number[] };

/** A minimal ELF file with these segments. The run address is junk, because only the load address decides where bytes go in flash. */
function elf(segments: Segment[]): Uint8Array {
  const header = 52;
  const entry = 32;
  const data = header + entry * segments.length;
  const file = new Uint8Array(data + segments.reduce((n, s) => n + s.bytes.length, 0));
  const view = new DataView(file.buffer);
  view.setUint32(28, header, true);
  view.setUint16(42, entry, true);
  view.setUint16(44, segments.length, true);
  let at = data;
  segments.forEach((s, i) => {
    [s.type, at, 0x20000000, s.address, s.bytes.length].forEach((value, n) => view.setUint32(header + i * entry + n * 4, value, true));
    file.set(s.bytes, at);
    at += s.bytes.length;
  });
  return file;
}

const LOAD = 1;

test("places each loaded segment at its flash address and fills the gaps with zeros", () => {
  const image = flashImage(elf([
    { type: LOAD, address: 0x1000, bytes: [1, 2] },
    { type: LOAD, address: 0x1004, bytes: [3] },
  ]), 0x1000);
  expect([...image]).toEqual([1, 2, 0, 0, 3]);
});

test("leaves out what is not in flash: other segment types, empty ones and RAM below the base", () => {
  const image = flashImage(elf([
    { type: 6, address: 0x1008, bytes: [9] },
    { type: LOAD, address: 0x2000, bytes: [] },
    { type: LOAD, address: 0x0fff, bytes: [7] },
    { type: LOAD, address: 0x1000, bytes: [5] },
  ]), 0x1000);
  expect([...image]).toEqual([5]);
});

test("a program with nothing to load is empty", () => {
  expect(flashImage(elf([]), 0x1000)).toHaveLength(0);
});

test("reads a file that sits inside a larger buffer", () => {
  const file = elf([{ type: LOAD, address: 0x1000, bytes: [8] }]);
  const larger = new Uint8Array(file.length + 3);
  larger.set(file, 3);
  expect([...flashImage(larger.subarray(3), 0x1000)]).toEqual([8]);
});

/** An ELF file with nothing but sections. The last one holds the names. */
function withSections(sections: { name: string; type: number; bytes: number[] }[]): Uint8Array {
  const all = [...sections, { name: ".shstrtab", type: 3, bytes: [] as number[] }];
  const names = all.map(({ name }) => `${name}\0`).join("");
  all[all.length - 1].bytes = [...new TextEncoder().encode(names)];
  const table = 52;
  let at = table + 40 * all.length;
  const file = new Uint8Array(at + all.reduce((sum, { bytes }) => sum + bytes.length, 0));
  const view = new DataView(file.buffer);
  view.setUint32(32, table, true);
  view.setUint16(46, 40, true);
  view.setUint16(48, all.length, true);
  view.setUint16(50, all.length - 1, true);
  let name = 0;
  all.forEach((section, i) => {
    // name, type, flags, address, offset, size
    [name, section.type, 0, 0, at, section.bytes.length].forEach((value, n) => view.setUint32(table + 40 * i + 4 * n, value, true));
    file.set(section.bytes, at);
    at += section.bytes.length;
    name += section.name.length + 1;
  });
  return file;
}

test("finds sections by name, and one that only takes room in memory is empty", () => {
  const file = withSections([{ name: ".debug_info", type: 1, bytes: [1, 2, 3] }, { name: ".debug_str", type: 1, bytes: [4] }, { name: ".bss", type: 8, bytes: [9, 9] }]);
  const larger = new Uint8Array(file.length + 5);
  larger.set(file, 5);
  for (const elf of [file, larger.subarray(5)]) {
    const found = readSections(elf);
    expect([...found.keys()]).toEqual([".debug_info", ".debug_str", ".bss", ".shstrtab"]);
    expect([...found.get(".debug_info")!]).toEqual([1, 2, 3]);
    expect([...found.get(".debug_str")!]).toEqual([4]);
    expect([...found.get(".bss")!]).toEqual([]);
  }
});
