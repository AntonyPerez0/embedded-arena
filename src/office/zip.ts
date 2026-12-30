// Reads a ZIP archive, which is what an .xlsx, .docx or .pptx file is. The browser and Node both have the decompressor.

const END = 0x06054b50, ENTRY = 0x02014b50, LOCAL = 0x04034b50;
const STORED = 0, DEFLATED = 8;
/** No part of a learner's file is near this. It stops a small file that unpacks into something huge. */
const MAX_PART = 64 * 1024 * 1024;

type Entry = { method: number; size: number; at: number; encrypted: boolean };
export type Archive = {
  /** The paths of its parts, in lower case, because Office treats them alike. */
  has: (path: string) => boolean;
  /** The text of a part. Undefined when there is none. */
  text: (path: string) => Promise<string | undefined>;
};

export class ZipError extends Error {}

async function inflate(packed: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
    if (length > MAX_PART) {
      await reader.cancel();
      throw new ZipError("a part of it is too large");
    }
  }
  const all = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}

/** Throws a ZipError when the bytes are not a whole archive. */
export function openZip(bytes: Uint8Array<ArrayBuffer>): Archive {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The directory is announced at the end, before a comment of at most 64 KB.
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== END) end--;
  if (end < 0) throw new ZipError("its end is missing");
  const entries = new Map<string, Entry>();
  const decoder = new TextDecoder();
  try {
    let at = view.getUint32(end + 16, true);
    for (let n = view.getUint16(end + 10, true); n > 0; n--) {
      if (view.getUint32(at, true) !== ENTRY) throw new ZipError("its directory is damaged");
      const name = view.getUint16(at + 28, true);
      const path = decoder.decode(bytes.subarray(at + 46, at + 46 + name)).replaceAll("\\", "/").toLowerCase();
      entries.set(path, { encrypted: (view.getUint16(at + 8, true) & 1) === 1, method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), at: view.getUint32(at + 42, true) });
      at += 46 + name + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
  } catch (error) {
    throw error instanceof RangeError ? new ZipError("its directory is damaged") : error;
  }
  return {
    has: (path) => entries.has(path.toLowerCase()),
    async text(path) {
      const entry = entries.get(path.toLowerCase());
      if (!entry) return undefined;
      const { at, size, method, encrypted } = entry;
      if (encrypted || (method !== STORED && method !== DEFLATED)) throw new ZipError("it is packed in a way that Office does not use");
      if (at + 30 > bytes.length || view.getUint32(at, true) !== LOCAL) throw new ZipError("a part of it is damaged");
      const from = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
      const packed = bytes.subarray(from, from + size);
      try {
        return decoder.decode(method === STORED ? packed : await inflate(packed));
      } catch (error) {
        throw error instanceof ZipError ? error : new ZipError("a part of it is damaged");
      }
    },
  };
}
