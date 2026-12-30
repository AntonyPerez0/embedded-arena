// The instruments on the bench: a multimeter, an oscilloscope, a power supply and a logic analyzer, and the tips of their leads.
// Each stands with the middle of its underside at the origin and faces the learner.
import {
  CanvasTexture, Color, CylinderGeometry, Group, InstancedMesh, LatheGeometry, Matrix4, MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, Shape, Vector2, Vector3,
  type BufferGeometry,
} from "three";
import { METER_MODES, type Lead, type MeterMode } from "../circuit/board.ts";
import { aloft, onBench } from "./light.ts";
import type { TIP } from "../physics/probe.ts";
import { block, group, mesh, outline, printOnto, raise, rod } from "./shapes.ts";
import { draw, randomFrom, speckle } from "./textures.ts";

/** `jacks` are where the leads leave, in the root's coordinates. */
export type InstrumentModel<S> = { root: Group; jacks: Vector3[]; show: (state: S) => void };

const lathe = (points: [number, number][], sides = 40) => new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), sides);
const rough = (color: string, roughness = 0.6, bump = 0.25) => onBench(new MeshStandardMaterial({ color, roughness, bumpMap: speckle(), bumpScale: bump }));
const steel = onBench(new MeshStandardMaterial({ color: "#c9cac9", metalness: 1, roughness: 0.3 }));
const brass = onBench(new MeshStandardMaterial({ color: "#d0ab62", metalness: 1, roughness: 0.3 }));
const black = rough("#1a1a1c", 0.55, 0.15);
const hole = onBench(new MeshStandardMaterial({ color: "#050506", roughness: 0.9 }));
const white = onBench(new MeshStandardMaterial({ color: "#e9e7df", roughness: 0.45 }));
const redPlastic = onBench(new MeshStandardMaterial({ color: "#b3201a", roughness: 0.42 }));
const greenPlastic = onBench(new MeshStandardMaterial({ color: "#2f7a3b", roughness: 0.42 }));

/** A stand-up shape: what was drawn on the ground becomes its front, with its depth behind it. */
const upright = (geometry: BufferGeometry, depth: number) => geometry.rotateX(Math.PI / 2).translate(0, 0, -depth);

type Pen = CanvasRenderingContext2D;
/** A canvas that is drawn in millimetres, with its middle at 0, 0. */
function sheet(width: number, height: number, dots: number, paint: (g: Pen) => void, isColor = true): CanvasTexture {
  return draw(Math.round(width * dots), Math.round(height * dots), (g) => {
    g.setTransform(dots, 0, 0, dots, (width / 2) * dots, (height / 2) * dots);
    paint(g);
  }, isColor);
}
function write(g: Pen, text: string, x: number, y: number, size: number, align: CanvasTextAlign = "center", weight = 600) {
  g.font = `${weight} ${size}px "Inter Variable", Arial, sans-serif`;
  g.textAlign = align;
  g.textBaseline = "middle";
  g.fillText(text, x, y);
}
/** The even speckle of moulded or painted fronts, with a few marks of use. */
function used(g: Pen, width: number, height: number, seed: number) {
  const random = randomFrom(seed);
  for (let i = 0; i < 60; i++) {
    g.strokeStyle = `rgba(255,255,255,${0.02 + random() * 0.06})`;
    g.lineWidth = 0.05 + random() * 0.12;
    const [x, y, turn, long] = [(random() - 0.5) * width, (random() - 0.5) * height, random() * 6.3, random() ** 3 * 18];
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(turn) * long, y + Math.sin(turn) * long);
    g.stroke();
  }
}

const SEGMENTS: Record<string, string> = {
  0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg", "-": "g", O: "abcdef", L: "def", E: "adefg", r: "eg", " ": "", F: "aefg",
};
/** One seven-segment figure in a cell of this height, from its top left corner. */
function figure(g: Pen, letter: string, x: number, y: number, height: number, lit: string, unlit: string) {
  const [h, w, t] = [height / 2, height * 0.5, height * 0.095];
  const bar = (name: string, x0: number, y0: number, x1: number, y1: number) => {
    g.strokeStyle = (SEGMENTS[letter] ?? "").includes(name) ? lit : unlit;
    g.beginPath();
    const [dx, dy] = [Math.sign(x1 - x0) * t * 0.62, Math.sign(y1 - y0) * t * 0.62];
    const slant = (v: number) => (height - v) * 0.1;
    g.moveTo(x + x0 + dx + slant(y0 + dy), y + y0 + dy);
    g.lineTo(x + x1 - dx + slant(y1 - dy), y + y1 - dy);
    g.stroke();
  };
  g.lineWidth = t;
  g.lineCap = "butt";
  bar("a", 0, 0, w, 0);
  bar("b", w, 0, w, h);
  bar("c", w, h, w, 2 * h);
  bar("d", 0, 2 * h, w, 2 * h);
  bar("e", 0, h, 0, 2 * h);
  bar("f", 0, 0, 0, h);
  bar("g", 0, h, w, h);
}
/** A number in seven-segment figures that ends at `right`. Points sit between the figures. */
function figures(g: Pen, text: string, right: number, y: number, height: number, cells: number, lit: string, unlit: string) {
  const letters: { letter: string; point: boolean }[] = [];
  for (const letter of text) {
    if (letter === "." && letters.length) letters[letters.length - 1].point = true;
    else letters.push({ letter, point: false });
  }
  while (letters.length < cells) letters.unshift({ letter: " ", point: false });
  const step = height * 0.76;
  letters.slice(-cells).forEach(({ letter, point }, i) => {
    const x = right - (cells - i) * step;
    figure(g, letter, x, y, height, lit, unlit);
    g.fillStyle = point ? lit : unlit;
    g.beginPath();
    g.arc(x + height * 0.6, y + height, height * 0.062, 0, 7);
    g.fill();
  });
}

const knobShape = (radius: number, ribs: number, depth: number) => {
  const shape = new Shape();
  const steps = ribs * 6;
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * 2 * Math.PI;
    const r = radius - depth * (0.5 + 0.5 * Math.cos(angle * ribs));
    if (i === 0) shape.moveTo(r, 0);
    else shape.lineTo(r * Math.cos(angle), r * Math.sin(angle));
  }
  return shape;
};
/** A ribbed knob that points out of a front, with its mark. */
function knob(radius: number, length: number, turn: number, material = black): Group {
  const root = group(mesh(raise(knobShape(radius, 20, radius * 0.05), length, radius * 0.08, 4), material), mesh(block(radius * 0.12, 0.12, radius * 0.75, 0.02, 0.02), white, 0, length, -radius * 0.55));
  root.rotation.set(Math.PI / 2, 0, 0);
  root.children.forEach((child) => (child.rotation.y = turn));
  const [, mark] = root.children;
  mark.position.set(-Math.sin(turn) * radius * 0.55, length, -Math.cos(turn) * radius * 0.55);
  return root;
}

const DIAL: Record<MeterMode, string> = { off: "OFF", volts: "V⎓", "ac volts": "V~", amps: "A⎓", ohms: "Ω", continuity: ")))", diode: "▶|" };
/** The angle of a mode on the dial, clockwise from the top. */
const dialAngle = (mode: MeterMode) => (METER_MODES.indexOf(mode) - 3) * 0.62;

/** A handheld multimeter that lies on its back, in a rubber holster. */
export function buildMeter(): InstrumentModel<{ mode: MeterMode; text: string; unit: string }> {
  const [width, depth, height] = [75, 150, 35];
  const rubber = rough("#c8860f", 0.72, 0.5);
  const holster = outline(new Shape(), 0, 0, width, depth, 11);
  const root = group(mesh(raise(holster, height - 6, 3, 10), rubber));
  // Ribs where a hand holds it.
  for (const side of [-1, 1]) for (let i = 0; i < 7; i++) root.add(mesh(block(1.6, 17, 3.2, 0.6, 0.7), rubber, side * (width / 2 - 0.2), 6, 6 + i * 6));
  const [w, d] = [64, 138];
  const dial = { z: 14, r: 21 };
  const print = sheet(w, d, 14, (g) => {
    g.fillStyle = "#2c2e31";
    g.fillRect(-w / 2, -d / 2, w, d);
    used(g, w, d, 3);
    g.fillStyle = "#e7e6e0";
    write(g, "DIGITAL MULTIMETER", 0, -25.8, 2.5);
    for (const mode of METER_MODES) {
      const angle = dialAngle(mode);
      const [x, y] = [Math.sin(angle), -Math.cos(angle)];
      g.strokeStyle = "#e7e6e0";
      g.lineWidth = 0.45;
      g.beginPath();
      g.moveTo(x * (dial.r + 1.2), dial.z + y * (dial.r + 1.2));
      g.lineTo(x * (dial.r + 3), dial.z + y * (dial.r + 3));
      g.stroke();
      g.fillStyle = mode === "off" ? "#e2574c" : mode === "ohms" || mode === "continuity" || mode === "diode" ? "#e8c15a" : "#e7e6e0";
      write(g, DIAL[mode], x * (dial.r + 7), dial.z + y * (dial.r + 6), mode === "off" ? 3 : 4.2);
    }
    g.fillStyle = "#e7e6e0";
    write(g, "10 A", -20, 48.4, 2.8);
    write(g, "COM", 0, 48.4, 2.8);
    write(g, "V Ω A", 20, 48.4, 2.8);
    g.lineWidth = 0.3;
    g.strokeStyle = "#a9a8a2";
    g.beginPath();
    g.roundRect(-29, 45.6, 58, 21, 3);
    g.stroke();
  });
  const top = height - 3;
  const face = printOnto(raise(outline(new Shape(), 0, 0, w, d, 8), 6, 0.8, 10), -w / 2, -d / 2, w, d);
  root.add(mesh(face, onBench(new MeshStandardMaterial({ map: print, roughness: 0.56, bumpMap: speckle(), bumpScale: 0.12 })), 0, top - 6));

  // The window, set into a dark frame.
  const lcd = { w: 53, d: 27, z: -44 };
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [lcd.w * 14, lcd.d * 14];
  const glass = new CanvasTexture(canvas);
  glass.colorSpace = SRGBColorSpace;
  glass.anisotropy = 8;
  root.add(mesh(block(lcd.w + 5, 0.9, lcd.d + 5, 0.35, 2.5), black, 0, top - 0.3, lcd.z));
  root.add(mesh(printOnto(block(lcd.w, 0.5, lcd.d, 0.1, 1), -lcd.w / 2, -lcd.d / 2, lcd.w, lcd.d), onBench(new MeshPhysicalMaterial({ map: glass, roughness: 0.16, clearcoat: 0.6, clearcoatRoughness: 0.05 })), 0, top + 0.16, lcd.z));
  for (const [x, color] of [[-20, "#3c4045"], [-6.7, "#3c4045"], [6.7, "#3c4045"], [20, "#a5781a"]] as const) root.add(mesh(block(8.5, 1.8, 4.4, 0.5, 1.5), rough(color, 0.6, 0.2), x, top - 0.2, -20.6));

  const turning = new Group();
  turning.add(mesh(lathe([[dial.r, 0], [dial.r, 1], [dial.r - 0.8, 1.8], [0.001, 1.8]], 64), black), mesh(raise(outline(new Shape(), 0, 0, 8.5, 36, 3.8), 9, 1.2, 8), black, 0, 1.4), mesh(block(1.3, 0.25, 11, 0.08, 0.3), white, 0, 10.35, -10.5));
  turning.position.set(0, top, dial.z);
  root.add(turning);

  const jacks: Vector3[] = [];
  for (const [x, material] of [[20, redPlastic], [0, black], [-20, redPlastic]] as const) {
    root.add(mesh(lathe([[4.8, 0], [4.8, 1.4], [4.4, 1.8], [2.6, 1.8], [2.3, 1.5], [2.3, 0]], 32), material, x, top, 57), mesh(new CylinderGeometry(2.3, 2.3, 0.2, 24), hole, x, top + 0.2, 57));
    jacks.push(new Vector3(x, top + 1.5, 57));
  }
  const show = ({ mode, text, unit }: { mode: MeterMode; text: string; unit: string }) => {
    turning.rotation.y = -dialAngle(mode);
    const g = canvas.getContext("2d")!;
    g.setTransform(14, 0, 0, 14, canvas.width / 2, canvas.height / 2);
    const back = g.createLinearGradient(-26, -13, 26, 13);
    back.addColorStop(0, "#a9b3a0");
    back.addColorStop(1, "#97a18f");
    g.fillStyle = back;
    g.fillRect(-30, -20, 60, 40);
    const [ink, ghost] = [mode === "off" ? "rgba(22,26,22,0)" : "#171b18", "rgba(22,26,22,0.055)"];
    // The shadow that the figures throw on the reflector behind them.
    figures(g, text, 13.5, -4.5, 10.8, 5, mode === "off" ? "rgba(0,0,0,0)" : "rgba(20,26,20,0.16)", "rgba(0,0,0,0)");
    figures(g, text, 13, -5, 10.8, 5, ink, ghost);
    if (mode !== "off") {
      g.fillStyle = ink;
      write(g, unit, 20, 3.8, 5, "center", 700);
      write(g, { off: "", volts: "DC", "ac volts": "AC", amps: "DC", ohms: "", continuity: ")))", diode: "▶|" }[mode], 20, -5.5, 3.6);
      write(g, "AUTO", -21, -10.6, 2.6);
    }
    glass.needsUpdate = true;
  };
  show({ mode: "off", text: "", unit: "" });
  return { root, jacks: jacks.slice(0, 2), show };
}

/** Lead entries on a front plate at z = 0: a ring with a dark middle. */
function socket(x: number, y: number, material: MeshStandardMaterial): Group {
  const root = group(mesh(lathe([[4.8, 0], [4.8, 1.2], [3.9, 1.2], [3.9, 8.2], [3.6, 8.6], [1.9, 8.6], [1.9, 6], [0.001, 6]], 32), material), mesh(new CylinderGeometry(1.9, 1.9, 0.1, 20), hole, 0, 6.2));
  root.position.set(x, y, 0);
  root.rotation.x = Math.PI / 2;
  return root;
}

function feet(root: Group, x: number, z: number) {
  for (const a of [-1, 1]) for (const b of [-1, 1]) root.add(mesh(new CylinderGeometry(6, 6.6, 5, 24), black, a * x, 2.5, b * z));
}

/** A two-channel oscilloscope: a large screen on the left, and the knobs and sockets on the right. */
export function buildScope(): InstrumentModel<HTMLCanvasElement | null> {
  const [width, height, depth] = [310, 150, 110];
  const root = new Group();
  const shell = rough("#d3d2cc", 0.6, 0.3);
  const dark = rough("#4a4e53", 0.6, 0.3);
  const lift = 5;
  const [h, front] = [height - lift, depth / 2];
  const body = mesh(upright(raise(outline(new Shape(), 0, 0, width, h, 9), depth - 6, 2, 8), depth - 6), shell, 0, lift + h / 2, front - 4);
  const bezel = mesh(upright(raise(outline(new Shape(), 0, 0, width - 1, h - 1, 9), 6, 1.6, 8), 6), dark, 0, lift + h / 2, front);
  root.add(body, bezel);
  feet(root, 125, 38);
  root.add(mesh(rod([[-112, height - 3, -15], [-108, height + 14, -15], [-95, height + 21, -15], [95, height + 21, -15], [108, height + 14, -15], [112, height - 3, -15]], 5, 14, 0.3), dark));
  const vents = new InstancedMesh(block(3, 0.4, 44, 0.05, 1.4), hole, 24);
  for (let i = 0; i < 24; i++) vents.setMatrixAt(i, new Matrix4().makeTranslation(-69 + i * 6, height - 0.2, -15));
  root.add(vents);

  const middle = lift + h / 2;
  const plate = (x: number, y: number, w: number, tall: number, map: CanvasTexture) => {
    const flat = mesh(new PlaneGeometry(w, tall), onBench(new MeshStandardMaterial({ map, roughness: 0.58, bumpMap: speckle(), bumpScale: 0.12 })), x, y, front + 0.06);
    root.add(flat);
    return flat;
  };
  // Knobs and what is printed at them, from the middle of the right half.
  const right = 73;
  const knobs: [x: number, y: number, radius: number, turn: number, label: string][] = [
    [-44, 10, 9, 0.6, "VOLTS/DIV"], [-44, -19, 6, 0, "POSITION"], [-12, 10, 9, -0.9, "VOLTS/DIV"], [-12, -19, 6, 0.3, "POSITION"], [23, 10, 10, -0.3, "TIME/DIV"], [23, -19, 6, 0, "POSITION"], [55, 10, 7, 0.8, "LEVEL"],
  ];
  const buttons: [number, number, string, string][] = [[-44, 45, "CH 1", "#d5b021"], [-12, 45, "CH 2", "#3aa7c4"], [23, 45, "CURSOR", "#55595e"], [55, 45, "RUN", "#3d8d49"], [23, 59, "MEASURE", "#55595e"], [55, 59, "SINGLE", "#55595e"], [55, -19, "MENU", "#55595e"], [-44, 59, "AUTO", "#55595e"], [-12, 59, "SAVE", "#55595e"]];
  plate(right, middle, 150, h - 8, sheet(150, h - 8, 8, (g) => {
    g.fillStyle = "#54585d";
    g.fillRect(-75, -75, 150, 150);
    used(g, 150, h, 8);
    g.strokeStyle = "rgba(225,226,220,0.55)";
    g.lineWidth = 0.35;
    for (const [x, y, w, tall, title] of [[-28, 0, 60, 74, "VERTICAL"], [23, 0, 34, 74, "HORIZONTAL"], [57.5, 0, 31, 74, "TRIGGER"]] as const) {
      g.beginPath();
      g.roundRect(x - w / 2, y - tall / 2 + 1, w, tall, 3);
      g.stroke();
      g.fillStyle = "#e3e4df";
      write(g, title, x, -33, 2.9);
    }
    g.fillStyle = "#d9dad5";
    for (const [x, y, radius, , label] of knobs) {
      write(g, label, x, -y + radius + 5, 2.5);
      for (let i = -5; i <= 5; i++) {
        const angle = i * 0.27;
        g.beginPath();
        g.moveTo(x + Math.sin(angle) * (radius + 1), -y - Math.cos(angle) * (radius + 1));
        g.lineTo(x + Math.sin(angle) * (radius + 2.2), -y - Math.cos(angle) * (radius + 2.2));
        g.stroke();
      }
    }
    for (const [x, y, label] of buttons) write(g, label, x, -y + 5.4, 2.2);
    write(g, "1 MΩ  15 pF  300 V", -28, 63, 2.3);
    g.fillStyle = "#e6c22e";
    write(g, "CH 1", -44, 41, 3.2);
    g.fillStyle = "#45bcd9";
    write(g, "CH 2", -12, 41, 3.2);
    g.fillStyle = "#d9dad5";
    write(g, "GND", 23, 45, 2.8);
    write(g, "PROBE COMP", 55, 45, 2.3);
  }));
  for (const [x, y, radius, turn] of knobs) {
    const made = knob(radius, radius * 1.45, turn);
    made.position.set(right + x, middle + y, front);
    root.add(made);
  }
  for (const [x, y, , color] of buttons) root.add(mesh(upright(block(10.5, 2.6, 5, 0.6, 1.4), 0), rough(color, 0.5, 0.15), right + x, middle + y, front));

  // Two bayonet sockets, a post for the ground, and the loops that give a test signal.
  const jacks: Vector3[] = [];
  const low = middle - 52;
  for (const x of [-44, -12]) {
    const bnc = group(mesh(lathe([[7, 0], [7, 1.2], [4.9, 1.3], [4.9, 12.5], [4.1, 12.7], [4.1, 3]], 36), steel), mesh(new CylinderGeometry(3.1, 3.1, 9, 24), white, 0, 5), mesh(new CylinderGeometry(0.75, 0.75, 9.6, 12), brass, 0, 5.2));
    for (const side of [-1, 1]) bnc.add(mesh(new CylinderGeometry(1, 1, 1.8, 14).rotateZ(Math.PI / 2), steel, side * 5.4, 8.8));
    bnc.rotation.x = Math.PI / 2;
    bnc.position.set(right + x, low, front);
    root.add(bnc);
    jacks.push(new Vector3(right + x, low, front + 12));
  }
  const post = socket(right + 23, low, black);
  post.position.z = front;
  root.add(post);
  jacks.push(new Vector3(right + 23, low, front + 8.5));
  for (const x of [50, 60]) root.add(mesh(rod([[right + x - 2, low, front - 1], [right + x - 2, low, front + 5], [right + x + 2, low, front + 5], [right + x + 2, low, front - 1]], 0.55, 8, 0.2), brass));

  // The screen lies a little behind a black frame.
  const screen = { w: 130, h: 104, x: -78 };
  root.add(mesh(upright(raise(outline(new Shape(), 0, 0, screen.w + 11, screen.h + 15, 4), 1.6, 0.6, 6), 0), black, screen.x, middle + 2, front - 0.3));
  const lit = onBench(new MeshPhysicalMaterial({ color: "#060708", roughness: 0.14, emissive: "#000000" }));
  const pane = mesh(new PlaneGeometry(screen.w, screen.h), lit, screen.x, middle + 5, front + 1.36);
  pane.castShadow = false;
  root.add(pane);
  const names = mesh(new PlaneGeometry(screen.w, 7), onBench(new MeshStandardMaterial({ roughness: 0.55, map: sheet(screen.w, 7, 10, (g) => {
    g.fillStyle = "#1a1a1c";
    g.fillRect(-80, -10, 160, 20);
    g.fillStyle = "#c9cac5";
    write(g, "DIGITAL OSCILLOSCOPE", -62, 0, 3, "left");
    write(g, "2 CHANNEL   100 MHz", 62, 0, 2.6, "right", 500);
  }) })), screen.x, middle - 52.3, front + 1.36);
  root.add(names);
  let shown: HTMLCanvasElement | null = null;
  return {
    root, jacks,
    show(canvas) {
      if (canvas !== shown) {
        lit.emissiveMap?.dispose();
        lit.emissiveMap = canvas && new CanvasTexture(canvas);
        if (lit.emissiveMap) {
          lit.emissiveMap.colorSpace = SRGBColorSpace;
          lit.emissiveMap.anisotropy = 8;
        }
        lit.emissive.set(canvas ? "#ffffff" : "#000000");
        lit.emissiveIntensity = 1.15;
        lit.needsUpdate = true;
        shown = canvas;
      }
      if (lit.emissiveMap) lit.emissiveMap.needsUpdate = true;
    },
  };
}

/** A bench supply: volts in red and amps in green, a coarse knob for each, and two binding posts. */
export function buildSupply(): InstrumentModel<{ volts: number; amps: number; on: boolean; limited: boolean }> {
  const [width, height, depth] = [130, 160, 200];
  const lift = 5;
  const [h, front] = [height - lift, depth / 2];
  const middle = lift + h / 2;
  const root = new Group();
  root.add(mesh(upright(raise(outline(new Shape(), 0, 0, width, h, 3), depth - 5, 0.8, 5), depth - 5), rough("#3c4247", 0.5, 0.4), 0, middle, front - 4));
  root.add(mesh(upright(raise(outline(new Shape(), 0, 0, width + 2, h + 2, 5), 5, 1.4, 6), 5), rough("#24272a", 0.6, 0.3), 0, middle, front));
  feet(root, 50, 82);
  const vents = new InstancedMesh(block(2.6, 0.4, 60, 0.05, 1.2), hole, 14);
  for (let i = 0; i < 14; i++) vents.setMatrixAt(i, new Matrix4().makeTranslation(-39 + i * 6, height - 0.2, -20));
  root.add(vents);
  const [w, tall] = [120, h - 8];
  root.add(mesh(new PlaneGeometry(w, tall), onBench(new MeshStandardMaterial({ roughness: 0.55, bumpMap: speckle(), bumpScale: 0.12, map: sheet(w, tall, 9, (g) => {
    g.fillStyle = "#d8d7d1";
    g.fillRect(-w / 2, -tall / 2, w, tall);
    used(g, w, tall, 5);
    g.fillStyle = "#2b2d30";
    write(g, "DC POWER SUPPLY", -54, -67, 4, "left", 700);
    write(g, "30 V   3 A", 54, -67, 3.4, "right");
    write(g, "VOLTAGE", -30, 5.6, 3.2);
    write(g, "CURRENT", 30, 5.6, 3.2);
    write(g, "C.V.", -30, -12.5, 2.8);
    write(g, "C.C.", 30, -12.5, 2.8);
    write(g, "POWER", -44, 62, 2.8);
    write(g, "−", -14, 62, 6);
    write(g, "GND", 12, 62, 2.8);
    write(g, "+", 38, 62, 6);
    g.strokeStyle = "#2b2d30";
    g.lineWidth = 0.4;
    for (const x of [-30, 30]) {
      for (let i = -5; i <= 5; i++) {
        const angle = i * 0.27;
        g.beginPath();
        g.moveTo(x + Math.sin(angle) * 13, 25 - Math.cos(angle) * 13);
        g.lineTo(x + Math.sin(angle) * 14.6, 25 - Math.cos(angle) * 14.6);
        g.stroke();
      }
    }
  }) })), 0, middle, front + 0.06));

  const canvas = document.createElement("canvas");
  const size = { w: 112, h: 40 };
  [canvas.width, canvas.height] = [size.w * 9, size.h * 9];
  const readout = new CanvasTexture(canvas);
  readout.colorSpace = SRGBColorSpace;
  readout.anisotropy = 8;
  root.add(mesh(upright(raise(outline(new Shape(), 0, 0, size.w + 3, size.h + 3, 2.5), 1.6, 0.5, 5), 0), black, 0, middle + 39, front - 0.2));
  const pane = mesh(new PlaneGeometry(size.w, size.h), onBench(new MeshPhysicalMaterial({ color: "#0a0506", roughness: 0.18, emissive: "#ffffff", emissiveMap: readout, emissiveIntensity: 1.5 })), 0, middle + 39, front + 1.46);
  pane.castShadow = false;
  root.add(pane);

  const lamp = (x: number, color: string) => {
    const material = onBench(new MeshPhysicalMaterial({ color: new Color(color).multiplyScalar(0.35), roughness: 0.25, emissive: color, emissiveIntensity: 0 }));
    const bulb = mesh(lathe([[1.9, 0], [1.9, 1.4], [1.4, 2.4], [0.001, 2.9]], 20), material, x, middle + 12.3, front);
    bulb.rotation.x = Math.PI / 2;
    root.add(bulb);
    return material;
  };
  const [steady, limiting] = [lamp(-39, "#2fd04a"), lamp(21, "#ff2a18")];
  for (const [x, turn] of [[-30, 0.7], [30, 1.1]]) {
    const made = knob(11, 14, turn);
    made.position.set(x, middle - 25, front);
    root.add(made);
  }
  const power = mesh(upright(raise(outline(new Shape(), 0, 0, 13, 9, 1.2), 4, 0.8, 5), 0), rough("#a3221b", 0.45, 0.1), -44, middle - 52, front);
  root.add(mesh(upright(block(15.5, 1, 11.5, 0.3, 1.2), 0), black, -44, middle - 52, front), power);
  const jacks: Vector3[] = [];
  for (const [x, material] of [[38, redPlastic], [-14, black], [12, greenPlastic]] as const) {
    const post = group(mesh(new CylinderGeometry(5.6, 5.6, 2, 6), black, 0, 1), mesh(raise(knobShape(5.2, 14, 0.5), 9, 0.7, 3), material, 0, 3.4), mesh(new CylinderGeometry(2, 2, 13, 16), brass, 0, 6.6), mesh(new CylinderGeometry(1.7, 1.7, 0.1, 16), hole, 0, 13.12));
    post.position.set(x, middle - 48, front);
    post.rotation.x = Math.PI / 2;
    root.add(post);
    jacks.push(new Vector3(x, middle - 48, front + 12));
  }
  const show = ({ volts, amps, on, limited }: { volts: number; amps: number; on: boolean; limited: boolean }) => {
    const g = canvas.getContext("2d")!;
    g.setTransform(9, 0, 0, 9, canvas.width / 2, canvas.height / 2);
    g.fillStyle = "#050303";
    g.fillRect(-60, -30, 120, 60);
    figures(g, volts.toFixed(2), -0.5, -8.5, 17.5, 4, on ? "#ff2412" : "#6d130c", "rgba(255,60,40,0.035)");
    figures(g, amps.toFixed(3).slice(0, 5), 55, -5, 15, 4, on ? "#27ff4b" : "#0f5a1d", "rgba(60,255,90,0.035)");
    g.fillStyle = on ? "#ff2412" : "#6d130c";
    write(g, "V", 2, -13, 5, "left", 700);
    g.fillStyle = on ? "#27ff4b" : "#0f5a1d";
    write(g, "A", 52, -13, 5, "left", 700);
    readout.needsUpdate = true;
    steady.emissiveIntensity = on && !limited ? 2.4 : 0;
    limiting.emissiveIntensity = on && limited ? 2.8 : 0;
    power.position.z = front - (on ? 1.6 : 0);
  };
  show({ volts: 0, amps: 0, on: false, limited: false });
  return { root, jacks: jacks.slice(0, 2), show };
}

/** A small logic analyzer: a dark case with a row of header pins, one for each channel. */
export function buildLogic(): InstrumentModel<{ on: boolean }> {
  const [width, height, depth] = [55, 14, 28];
  const pitch = 5;
  const spot = (i: number) => (i - 4) * pitch;
  const face = sheet(width, depth, 22, (g) => {
    g.fillStyle = "#1f2226";
    g.fillRect(-width / 2, -depth / 2, width, depth);
    used(g, width, depth, 9);
    g.fillStyle = "#dfe0da";
    write(g, "LOGIC ANALYZER", -24, -8.6, 2.6, "left", 700);
    write(g, "8 CH   24 MHz", -24, -4.6, 1.9, "left", 500);
    write(g, "USB", 24, -8.6, 1.7, "right");
    for (let i = 0; i < 9; i++) write(g, i < 8 ? String(i) : "GND", spot(i), 9.4, i < 8 ? 2.4 : 1.7);
    ["#1b1b1c", "#5d3420", "#b81d18", "#dc5f12", "#e5b80f", "#23833a", "#1c51a6", "#643a93", "#85878a"].forEach((color, i) => {
      g.fillStyle = color;
      g.fillRect(spot(i) - 1.6, 11.4, 3.2, 0.9);
    });
  });
  const root = group(mesh(printOnto(raise(outline(new Shape(), 0, 0, width, depth, 2.5), height - 0.6, 0.8, 6), -width / 2, -depth / 2, width, depth), onBench(new MeshStandardMaterial({ map: face, roughness: 0.5, bumpMap: speckle(), bumpScale: 0.15 })), 0, 0.6));
  root.add(mesh(block(width - 6, 0.7, depth - 6, 0.1, 2), black));
  root.add(mesh(block(9 * pitch + 2, 4, 1.6, 0.2, 0.4), black, 0, 5, depth / 2 - 0.3));
  for (let i = 0; i < 9; i++) root.add(mesh(new CylinderGeometry(0.36, 0.36, 7, 8).rotateX(Math.PI / 2), brass, spot(i), 7, depth / 2 + 3));
  const lamp = onBench(new MeshStandardMaterial({ color: "#1e4a26", roughness: 0.3, emissive: "#35ff5a", emissiveIntensity: 0 }));
  root.add(mesh(new CylinderGeometry(0.9, 0.9, 0.3, 16), lamp, 21, height - 0.05, -2));
  return { root, jacks: Array.from({ length: 9 }, (_, i) => new Vector3(spot(i), 7, depth / 2 + 6)), show: ({ on }) => void (lamp.emissiveIntensity = on ? 2.4 : 0) };
}

/** The plug that a lead has at its instrument. The jack is at the origin, and the cable leaves at y = 18. */
export function buildBoot(lead: Lead, color: string): Group {
  const plastic = rough(color, 0.5, 0.2);
  const cuff: [number, number][] = [[2.1, 11], [2.1, 11.7], [1.75, 11.8], [1.75, 12.6], [1.95, 12.7], [1.95, 13.4], [1.6, 13.5], [1.6, 14.3], [1.75, 14.4], [1.75, 15.1], [1.4, 15.2], [1.3, 18.2], [0.001, 18.3]];
  if (lead.startsWith("logic")) return group(mesh(block(2.48, 17, 2.48, 0.14, 0.22), plastic, 0, -5.8), mesh(lathe([[1, 11], [0.9, 18.2], [0.001, 18.3]], 16), plastic));
  if (lead === "scope.1" || lead === "scope.2") return group(mesh(lathe([[5.2, -10], [7.1, -9.8], [7.2, -3], [6.6, -2.6], [6.6, 1], [5.4, 2.2], [3, 2.4]]), steel), mesh(lathe([[3, 2], [3, 8], ...cuff], 28), plastic));
  // A banana plug in its shroud, with a ribbed grip.
  return group(mesh(lathe([[2.2, -4], [2.2, 0.1], [4.1, 0.2], [4.3, 0.6], [4.3, 5], [3.7, 5.6], [3.7, 9.6], [3.1, 10.8], ...cuff], 32), plastic));
}

/** The end of a lead. Its metal tip is at the origin, and the cable leaves at the top. */
export function buildTip(style: keyof typeof TIP, color: string): Group {
  const plastic = rough(color, 0.46, 0.15);
  if (style === "probe") {
    const grip = new InstancedMesh(new CylinderGeometry(4.02, 4.02, 0.7, 24, 1, true), black, 6);
    for (let i = 0; i < 6; i++) grip.setMatrixAt(i, new Matrix4().makeTranslation(0, 28 + i * 2.1, 0));
    return group(
      mesh(lathe([[0.001, 0], [0.35, 0.9], [0.95, 3.4], [1, 15.5]], 20), steel),
      aloft(mesh(lathe([[0.001, 14.6], [1.05, 14.6], [1.9, 14.8], [2.3, 15.6], [2.9, 21.4], [3.1, 22], [5.2, 22.4], [5.6, 23], [5.2, 23.7], [3.7, 24.3], [3.7, 26.6], [3.95, 27.2], [3.95, 40.5], [3.6, 42], [3.4, 52], [2.7, 54], [2.3, 57], [2.0, 57.1], [2.0, 57.8], [2.2, 57.9], [2.1, 59], [1.8, 59.1], [1.8, 59.8], [2, 59.9], [1.7, 61.9], [0.001, 62.2]], 32), plastic)),
      aloft(grip),
    );
  }
  if (style === "hook") {
    return group(
      mesh(rod([[0.75, 1.3, 0], [0.5, 0.2, 0], [0, 0, 0], [-0.35, 0.5, 0], [-0.3, 2, 0], [-0.1, 6, 0]], 0.28, 8, 0.4), steel),
      aloft(mesh(lathe([[0.001, 3.6], [0.55, 3.6], [0.95, 3.7], [1.25, 9], [1.45, 17], [2.3, 19], [2.5, 20], [2.5, 27.4], [2.2, 28.2], [0.001, 28.4]], 24), plastic)),
      aloft(mesh(lathe([[1.2, 28], [1.2, 32], [2.7, 32.4], [2.8, 33], [2.8, 34.2], [1.7, 35.2], [1.4, 39.8], [0.001, 40.1]], 24), plastic)),
    );
  }
  // An oscilloscope's probe: a sprung hook, a grey body with finger guards, and a ring in the channel's colour.
  const grey = rough("#4a4d52", 0.55, 0.2);
  return group(
    mesh(rod([[1, 1.6, 0], [0.7, 0.3, 0], [0, 0, 0], [-0.45, 0.7, 0], [-0.35, 2.4, 0], [0, 7, 0]], 0.38, 8, 0.4), steel),
    aloft(mesh(lathe([[0.001, 4.4], [0.8, 4.4], [1.3, 4.6], [2.3, 11], [2.9, 13], [4.5, 13.4], [4.7, 14], [4.4, 14.6], [3.2, 15], [3.2, 18]], 28), grey)),
    aloft(mesh(lathe([[3, 18], [3.4, 18], [3.6, 18.3], [3.6, 21.5], [3.4, 21.8], [3, 21.8]], 28), plastic)),
    aloft(mesh(lathe([[3.2, 21.8], [3.3, 24], [2.8, 33], [2.1, 34.5], [1.9, 39.6], [0.001, 40.1]], 28), grey)),
  );
}
