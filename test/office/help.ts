import { readFileSync } from "node:fs";
import { crc32, inflateRawSync } from "node:zlib";
import { parse } from "yaml";
import { readUnit, type OfficeUnit } from "../../src/content/office.ts";

export type Bytes = Uint8Array<ArrayBuffer>;
/** A file of test/office. "real/..." was saved by Microsoft Office, and "good-..." and "bad-..." by LibreOffice (solve.py). */
export const sample = (name: string): Bytes => new Uint8Array(readFileSync(`test/office/${name}`));
export const starter = (name: string): Bytes => new Uint8Array(readFileSync(`public/office/${name}`));
export const unit = (name: string): OfficeUnit => readUnit(parse(readFileSync(`content/office/${name}.yaml`, "utf8")));

/** An archive whose parts are not compressed. */
export function zip(parts: Record<string, string | Uint8Array>): Bytes {
  const local: Buffer[] = [], directory: Buffer[] = [];
  let at = 0;
  for (const [path, content] of Object.entries(parts)) {
    const [name, data] = [Buffer.from(path), Buffer.from(content)];
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt32LE(crc32(data), 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    head.copy(entry, 16, 14, 28);
    entry.writeUInt32LE(at, 42);
    local.push(head, name, data);
    directory.push(entry, name);
    at += 30 + name.length + data.length;
  }
  const list = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...local, list, end]));
}

/** The parts of an archive. */
export function unzip(bytes: Bytes): Record<string, Buffer> {
  const file = Buffer.from(bytes);
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const parts: Record<string, Buffer> = {};
  let at = file.readUInt32LE(end + 16);
  for (let n = file.readUInt16LE(end + 10); n > 0; n--) {
    const [method, size, name, extra, comment, start] = [file.readUInt16LE(at + 10), file.readUInt32LE(at + 20), file.readUInt16LE(at + 28), file.readUInt16LE(at + 30), file.readUInt16LE(at + 32), file.readUInt32LE(at + 42)];
    const from = start + 30 + file.readUInt16LE(start + 26) + file.readUInt16LE(start + 28);
    const packed = file.subarray(from, from + size);
    parts[file.toString("utf8", at + 46, at + 46 + name)] = method ? inflateRawSync(packed) : packed;
    at += 46 + name + extra + comment;
  }
  return parts;
}

/** The same file after a change to the text of one of its parts, which has to change something. */
export function edit(bytes: Bytes, path: string, change: (text: string) => string): Bytes {
  const parts = unzip(bytes);
  const [before] = [parts[path].toString()];
  const after = change(before);
  if (after === before) throw new Error(`nothing changed in ${path}`);
  return zip({ ...parts, [path]: after });
}
