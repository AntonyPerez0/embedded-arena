// What all parts share: how a model is described, tinned legs, circuit boards and what burning does.
import { Color, CylinderGeometry, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, Path, Shape, Vector3, type BufferGeometry, type Material } from "three";
import { PITCH } from "../../circuit/catalog.ts";
import { onBench } from "../light.ts";
import { block, group, mesh, outline, printOnto, raise, rod } from "../shapes.ts";
import { draw, randomFrom, speckle } from "../textures.ts";

/** How far the legs go into the breadboard. */
export const LEG = 6;

/** A part's body, and what moves or changes on it. */
export type PartModel = {
  root: Group;
  /** Travels while the part is pressed. */
  plunger?: Group;
  /** Turns around its own y: a knob, a motor's shaft, a servo's arm. */
  rotor?: Group;
  /** Leans on its pins. */
  leaning?: Group;
  /** What lights up, by its name in the readings: "" for the whole part, or a chip or segment. */
  lamps?: Record<string, Lamp>;
  /** Show a display's memory: 128 x 64 pixels, eight rows to a byte. */
  screen?: (pixels: Uint8Array | null) => void;
  /** Where the leads of a motor or servo leave its body. */
  anchors?: Vector3[];
  /** Make it look burnt out. */
  burn?: () => void;
};
export type Lamp = { at: Vector3; color: Color; show: (light: number) => void };
export type Point3 = [number, number, number];

export const tin = onBench(new MeshStandardMaterial({ color: "#e4e4e0", metalness: 0.62, roughness: 0.34 }));
export const steel = onBench(new MeshStandardMaterial({ color: "#c4c5c4", metalness: 1, roughness: 0.33 }));
export const gold = onBench(new MeshStandardMaterial({ color: "#d9b062", metalness: 1, roughness: 0.3 }));
export const solder = onBench(new MeshStandardMaterial({ color: "#d4d6d8", metalness: 1, roughness: 0.24 }));
export const blackPlastic = onBench(new MeshStandardMaterial({ color: "#1b1b1d", roughness: 0.55 }));
export const whitePlastic = onBench(new MeshStandardMaterial({ color: "#e8e5dc", roughness: 0.45 }));

/** Cover materials with soot: a burnt copy of each, so that other parts keep theirs. */
export function sootOn(root: Group, amount = 0.85, keep: Material[] = [tin, steel, gold, solder]): void {
  const burnt = new Map<Material, Material>();
  root.traverse((object) => {
    if (!(object instanceof Mesh) || Array.isArray(object.material) || keep.includes(object.material) || !(object.material instanceof MeshStandardMaterial)) return;
    const old = object.material;
    if (!burnt.has(old)) {
      const copy = onBench(old.clone());
      copy.color.lerp(new Color("#0b0806"), amount);
      copy.roughness = 0.95;
      copy.bumpMap = speckle();
      copy.bumpScale = 1.2;
      if (copy instanceof MeshPhysicalMaterial) copy.clearcoat = 0;
      burnt.set(old, copy);
    }
    object.material = burnt.get(old)!;
  });
}

/** Two bent legs from their holes up to a body whose own legs are `pitch` apart at height `y`. */
export function bentLegs(span: number, pitch: number, y: number, radius: number, lean = 0): Mesh[] {
  return [-1, 1].map((side) => {
    const hole = side < 0 ? 0 : span;
    const end = span / 2 + (side * pitch) / 2;
    return mesh(rod([[hole, -LEG, 0], [hole, -0.6, 0], [hole, 0.5, 0], [hole * 0.5 + end * 0.5, y * 0.5, lean * 0.4], [end, y * 0.88, lean], [end, y + 0.8, lean]], radius, 8, 0.4), tin);
  });
}

/** Square header pins in a black strip, below a board whose underside is at `y`. */
export function header(count: number, y: number): Group {
  const root = new Group();
  for (let i = 0; i < count; i++) {
    root.add(mesh(block(0.64, LEG + y + 2.6, 0.64, 0.12, 0.05), gold, i * PITCH, -LEG));
    root.add(mesh(block(PITCH - 0.03, y - 0.05, 2.5, 0.15, 0.35), blackPlastic, i * PITCH, 0.03));
  }
  return root;
}

export type Ink = (text: string, x: number, z: number, size: number, align?: CanvasTextAlign, turn?: number) => void;

/** A small circuit board with a printed face, half-visible tracks, round holes, and a pad with solder for each pin. Its underside is at `y`. */
export function circuitBoard(options: {
  left: number; right: number; back: number; front: number; y: number; mask: string; track: string; pins: number; holes?: [x: number, z: number, radius: number][];
  paint: (ink: Ink, g: CanvasRenderingContext2D) => void; seed: number;
}): Group {
  const { left, right, back, front, y, mask, track, pins, holes = [], paint, seed } = options;
  const [width, depth] = [right - left, front - back];
  const scale = 1400 / Math.max(width, depth);
  const face = (surface: boolean) => draw(Math.round(width * scale), Math.round(depth * scale), (g) => {
    const color = (print: string, look: string) => (surface ? look : print);
    g.setTransform(scale, 0, 0, scale, -left * scale, -back * scale);
    g.fillStyle = color(mask, "rgb(0,90,0)");
    g.fillRect(left, back, width, depth);
    const random = randomFrom(seed);
    g.strokeStyle = color(track, "rgb(0,80,0)");
    g.lineWidth = 0.25;
    g.lineCap = "round";
    for (let i = 0; i < 26; i++) {
      let [x, z] = [i < pins ? i * PITCH : left + random() * width, i < pins ? 0 : back + random() * depth];
      g.beginPath();
      g.moveTo(x, z);
      for (let k = 0; k < 3; k++) {
        const bend = (random() - 0.5) * 3;
        g.lineTo((x += bend), (z += Math.abs(bend)));
        g.lineTo(x, (z += random() * 3));
      }
      g.stroke();
      g.fillStyle = color(track, "rgb(0,120,0)");
      g.beginPath();
      g.arc(x, z, 0.3, 0, 7);
      g.fill();
    }
    const disc = (x: number, z: number, radius: number, fill: string) => {
      g.fillStyle = fill;
      g.beginPath();
      g.arc(x, z, radius, 0, 7);
      g.fill();
    };
    for (let i = 0; i < pins; i++) disc(i * PITCH, 0, 0.95, color("#d8b264", "rgb(0,80,255)"));
    for (const [x, z, radius] of holes) disc(x, z, radius + 0.55, color("#d8b264", "rgb(0,80,255)"));
    g.fillStyle = g.strokeStyle = color("#eceee9", "rgb(0,160,0)");
    g.lineWidth = 0.14;
    paint((text, x, z, size, align = "center", turn = 0) => {
      g.save();
      g.translate(x, z);
      g.rotate(turn);
      g.font = `600 ${size}px "Inter Variable", Arial, sans-serif`;
      g.textAlign = align;
      g.textBaseline = "middle";
      g.fillText(text, 0, 0.04);
      g.restore();
    }, g);
  }, !surface);
  const [print, surface] = [face(false), face(true)];
  const shape = outline(new Shape(), (left + right) / 2, -(back + front) / 2, width, depth, 0.6);
  for (const [x, z, radius] of holes) shape.holes.push(new Path().absarc(x, -z, radius, 0, 2 * Math.PI, true));
  const top = onBench(new MeshPhysicalMaterial({ map: print, roughnessMap: surface, metalnessMap: surface, roughness: 1, metalness: 1, specularIntensity: 0.6, bumpMap: print, bumpScale: 0.5 }));
  const slab = mesh(printOnto(raise(shape, 1.2, 0, 10), left, back, width, depth), top, 0, y);
  slab.material = [top, onBench(new MeshStandardMaterial({ color: "#8d8a62", roughness: 0.8 }))] as never;
  const root = group(slab);
  for (let i = 0; i < pins; i++) root.add(mesh(new CylinderGeometry(0.34, 0.85, 0.6, 14, 3), solder, i * PITCH, y + 1.5));
  return root;
}

/** A chip with laser marking and legs along two or four sides. */
export function chip(width: number, depth: number, height: number, lines: string[], feet: { side: "x" | "z"; count: number; pitch: number; reach: number }): Group {
  const map = draw(256, Math.round((256 * depth) / width), (g) => {
    const tall = g.canvas.height;
    g.fillStyle = "#1b1b1d";
    g.fillRect(0, 0, 256, tall);
    const random = randomFrom(lines.join("").length + 3);
    for (let i = 0; i < 2500; i++) {
      g.fillStyle = `rgba(255,255,255,${random() * 0.04})`;
      g.fillRect(random() * 256, random() * tall, 2, 2);
    }
    g.fillStyle = "#8d8d90";
    g.textAlign = "center";
    const size = Math.min(tall / (lines.length + 1.2), 70);
    g.font = `500 ${size}px Arial, sans-serif`;
    lines.forEach((line, i) => g.fillText(line, 128, tall / 2 + (i - (lines.length - 1) / 2) * size * 1.05 + size * 0.35, 220));
    g.fillStyle = "#0b0b0c";
    g.beginPath();
    g.arc(28, tall - 28, 11, 0, 7);
    g.fill();
  });
  const body = mesh(printOnto(block(width, height, depth, 0.05, 0.06), -width / 2, -depth / 2, width, depth), onBench(new MeshStandardMaterial({ map, roughness: 0.5 })), 0, 0.06);
  const root = group(body);
  for (let i = 0; i < feet.count; i++) {
    for (const side of [-1, 1]) {
      const along = (i - (feet.count - 1) / 2) * feet.pitch;
      const out = side * ((feet.side === "x" ? width : depth) / 2 + feet.reach / 2);
      const [w, d] = feet.side === "x" ? [feet.reach, feet.pitch * 0.5] : [feet.pitch * 0.5, feet.reach];
      root.add(mesh(block(w, 0.14, d, 0.02, 0.02), solder, feet.side === "x" ? out : along, 0.02, feet.side === "x" ? along : out));
    }
  }
  return root;
}

const caps = onBench(new MeshStandardMaterial({ color: "#8a6a4a", roughness: 0.5 }));
const chipResistor = blackPlastic;
/** A tiny soldered resistor or capacitor. */
export function small(isCapacitor: boolean, along: "x" | "z", size = 1): Group {
  const [l, w, h] = [1.6 * size, 0.8 * size, (isCapacitor ? 0.75 : 0.45) * size];
  const root = group(mesh(block(l * 0.62, h, w, 0.03, 0.04), isCapacitor ? caps : chipResistor, 0, 0.02));
  for (const end of [-1, 1]) root.add(mesh(block(l * 0.24, h + 0.04, w + 0.04, 0.05, 0.06), solder, end * l * 0.4, 0.01));
  root.rotation.y = along === "x" ? 0 : Math.PI / 2;
  return root;
}

export function place<T extends Group | Mesh>(thing: T, x: number, y: number, z: number): T {
  thing.position.set(x, y, z);
  return thing;
}
export type { BufferGeometry };
