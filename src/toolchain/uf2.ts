/** What fits in one block: a page of the Pico's flash. */
const PAGE = 256;
const BLOCK = 512;
const HAS_FAMILY = 0x2000;
const RP2040 = 0xe48bff56;

/** A flash image as the file that a Pico in BOOTSEL mode takes: blocks of 512 bytes, each with one page and the address where it goes. */
export function toUf2(image: Uint8Array, base: number): Uint8Array<ArrayBuffer> {
  const count = Math.ceil(image.length / PAGE);
  const file = new Uint8Array(count * BLOCK);
  const view = new DataView(file.buffer);
  for (let i = 0; i < count; i++) {
    const at = i * BLOCK;
    [0x0a324655, 0x9e5d5157, HAS_FAMILY, base + i * PAGE, PAGE, i, count, RP2040].forEach((word, n) => view.setUint32(at + 4 * n, word, true));
    file.set(image.subarray(i * PAGE, (i + 1) * PAGE), at + 32);
    view.setUint32(at + BLOCK - 4, 0x0ab16f30, true);
  }
  return file;
}
