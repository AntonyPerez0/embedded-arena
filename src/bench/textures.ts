// Print and surface detail, drawn in code.
import { CanvasTexture, RepeatWrapping, SRGBColorSpace, type Texture } from "three";

/** Always the same numbers, so that the bench looks the same each time. */
export function randomFrom(seed: number): () => number {
  let state = (seed * 7919 + 17) % 2147483647;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

export function draw(width: number, height: number, paint: (g: CanvasRenderingContext2D) => void, isColor = true): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d")!);
  const texture = new CanvasTexture(canvas);
  if (isColor) texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Cloudy grey noise around `middle` (0 to 255), with finer and finer detail. It repeats without a seam. */
export function clouds(size: number, middle: number, spread: number, seed: number, coarsest = 4): Texture {
  const random = randomFrom(seed);
  const total = new Float32Array(size * size);
  let weight = 1;
  for (let cells = coarsest; cells <= size / 2; cells *= 2) {
    const grid = Array.from({ length: cells * cells }, () => random() - 0.5);
    const at = (x: number, y: number) => grid[(y % cells) * cells + (x % cells)];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const [u, v] = [(x * cells) / size, (y * cells) / size];
        const [i, j] = [Math.floor(u), Math.floor(v)];
        const ease = (t: number) => t * t * (3 - 2 * t);
        const [s, t] = [ease(u - i), ease(v - j)];
        total[y * size + x] += weight * ((at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t);
      }
    }
    weight *= 0.62;
  }
  const texture = draw(size, size, (g) => {
    const image = g.createImageData(size, size);
    total.forEach((v, i) => {
      image.data.fill(Math.max(0, Math.min(255, middle + v * spread)), 4 * i, 4 * i + 3);
      image.data[4 * i + 3] = 255;
    });
    g.putImageData(image, 0, 0);
  }, false);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  return texture;
}

/** Fine even grain without larger clouds, as on moulded plastic, rubber or ash. It repeats without a seam. */
export const speckle = (() => {
  let texture: Texture | undefined;
  return () => {
    if (texture) return texture;
    const random = randomFrom(31);
    texture = draw(256, 256, (g) => {
      const image = g.createImageData(256, 256);
      const raw = Float32Array.from({ length: 65536 }, () => random());
      for (let i = 0; i < 65536; i++) {
        const [x, y] = [i % 256, i >> 8];
        const at = (dx: number, dy: number) => raw[((y + dy + 256) % 256) * 256 + ((x + dx + 256) % 256)];
        const v = 0.4 * at(0, 0) + 0.15 * (at(1, 0) + at(-1, 0) + at(0, 1) + at(0, -1));
        image.data.fill(255 * v, 4 * i, 4 * i + 3);
        image.data[4 * i + 3] = 255;
      }
      g.putImageData(image, 0, 0);
    }, false);
    texture.wrapS = texture.wrapT = RepeatWrapping;
    return texture;
  };
})();
