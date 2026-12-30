import { expect, test } from "vitest";
import { toUf2 } from "../../src/toolchain/uf2.ts";

test("a UF2 file has a page of the image in each block, with its address, its number and the RP2040's family", () => {
  const image = Uint8Array.from({ length: 600 }, (_, i) => i % 251);
  const file = toUf2(image, 0x10000000);
  expect(file).toHaveLength(3 * 512);
  const view = new DataView(file.buffer);
  const back = new Uint8Array(3 * 256);
  for (let i = 0; i < 3; i++) {
    const words = Array.from({ length: 8 }, (_, n) => view.getUint32(i * 512 + 4 * n, true));
    expect(words).toEqual([0x0a324655, 0x9e5d5157, 0x2000, 0x10000000 + i * 256, 256, i, 3, 0xe48bff56]);
    expect(view.getUint32(i * 512 + 508, true)).toBe(0x0ab16f30);
    back.set(file.subarray(i * 512 + 32, i * 512 + 32 + 256), i * 256);
  }
  expect([...back.subarray(0, 600)]).toEqual([...image]);
  // The last page is filled up with zeros.
  expect(back.subarray(600).every((byte) => byte === 0)).toBe(true);
  expect(toUf2(image.subarray(0, 512), 0)).toHaveLength(2 * 512);
});
