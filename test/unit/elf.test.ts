import { expect, test } from "vitest";
import { flashImage } from "../../src/toolchain/elf.ts";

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
