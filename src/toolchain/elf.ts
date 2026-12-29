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
