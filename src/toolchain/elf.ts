const PT_LOAD = 1;

/** The bytes that a 32-bit little-endian ELF program puts in memory from address `base` on, as a programmer would write them to flash. */
export function flashImage(elf: Uint8Array, base: number): Uint8Array {
  const view = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
  const table = view.getUint32(28, true);
  const entrySize = view.getUint16(42, true);
  const segments = Array.from({ length: view.getUint16(44, true) }, (_, i) => {
    const at = table + i * entrySize;
    const field = (n: number) => view.getUint32(at + n * 4, true);
    // Where it is loaded from (the physical address) is in flash, also for data that is copied to RAM at start-up.
    return { type: field(0), offset: field(1), address: field(3), size: field(4) };
  }).filter((s) => s.type === PT_LOAD && s.size > 0 && s.address >= base);
  const image = new Uint8Array(Math.max(0, ...segments.map((s) => s.address - base + s.size)));
  for (const s of segments) image.set(elf.subarray(s.offset, s.offset + s.size), s.address - base);
  return image;
}

/** The sections of a 32-bit little-endian ELF program by name, such as ".debug_info". One without contents in the file is empty. */
export function readSections(elf: Uint8Array): Map<string, Uint8Array> {
  const SHT_NOBITS = 8;
  const view = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
  const table = view.getUint32(32, true);
  const entrySize = view.getUint16(46, true);
  const headers = Array.from({ length: view.getUint16(48, true) }, (_, i) => {
    const field = (n: number) => view.getUint32(table + i * entrySize + n * 4, true);
    return { name: field(0), type: field(1), offset: field(4), size: field(5) };
  });
  const names = headers[view.getUint16(50, true)];
  const nameAt = (at: number) => {
    const start = names.offset + at;
    return new TextDecoder().decode(elf.subarray(start, elf.indexOf(0, start)));
  };
  return new Map(headers.map(({ name, type, offset, size }) => [nameAt(name), type === SHT_NOBITS ? new Uint8Array() : elf.subarray(offset, offset + size)]));
}

/** Where a variable of a 32-bit little-endian ELF program is in memory, and how many bytes it has. Undefined when the program has none of that name. */
export function findVariable(elf: Uint8Array, name: string): { address: number; size: number } | undefined {
  const STT_OBJECT = 1;
  const sections = readSections(elf);
  const [table, names] = [sections.get(".symtab"), sections.get(".strtab")];
  if (!table || !names) return undefined;
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const wanted = new TextEncoder().encode(`${name}\0`);
  for (let at = 0; at < table.length; at += 16) {
    const start = view.getUint32(at, true);
    if ((table[at + 12] & 15) === STT_OBJECT && wanted.every((byte, i) => names[start + i] === byte)) return { address: view.getUint32(at + 4, true), size: view.getUint32(at + 8, true) };
  }
  return undefined;
}
