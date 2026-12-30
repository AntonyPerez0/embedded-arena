import { CylinderGeometry, Group, InstancedMesh, LatheGeometry, Matrix4, MeshPhysicalMaterial, MeshStandardMaterial, Path, Shape, Vector2, type BufferGeometry, type Mesh } from "three";
import { PICO_PINS, PITCH } from "../circuit/board.ts";
import { onBench } from "./light.ts";
import { block, group, mesh, printOnto, raise, rod } from "./shapes.ts";
import { draw, randomFrom, speckle } from "./textures.ts";

const LENGTH = 51;
const WIDTH = 21;
const THICK = 1;
/** Heights above the breadboard: the bottom of the circuit board rests on the pin header's plastic strip. */
const UNDER = 2.54;
const TOP = UNDER + THICK;
/** From the USB end to pin 1, and from the long edge to the row of pins. */
const PIN_1 = (LENGTH - 19 * PITCH) / 2;
const PIN_IN = (WIDTH - 7 * PITCH) / 2;

/**
 * Places on the board are given as in its datasheet, with the USB socket at the top: u to the right of the middle, v down from the top edge.
 * On the bench the Pico lies with its USB socket to the left, so v runs to the right and u away from the learner.
 */
const place = (u: number, v: number) => ({ x: v - LENGTH / 2, z: -u });
const pinPlace = (i: number) => (i < 20 ? { u: PIN_IN - WIDTH / 2, v: PIN_1 + i * PITCH } : { u: WIDTH / 2 - PIN_IN, v: PIN_1 + (39 - i) * PITCH });

const HOLES = [[-5.7, 2], [5.7, 2], [-5.7, 49], [5.7, 49]];
const DEBUG = [-2.54, 0, 2.54].map((u) => ({ u, v: LENGTH - 1.61 }));

/** The circuit board's face and, in a second picture, how rough (green) and metallic (blue) it is. */
function face() {
  const scale = 4096 / LENGTH;
  const paint = (surface: boolean) => (g: CanvasRenderingContext2D) => {
    const color = (print: string, look: string) => (surface ? look : print);
    const mask = color("#0f4d2c", "rgb(0,92,0)");
    const gold = color("#d9b062", "rgb(0,78,255)");
    const ink = color("#f1f2ec", "rgb(0,165,0)");
    g.fillStyle = mask;
    g.fillRect(0, 0, 4096, 4096);
    // Draw in datasheet coordinates, in millimetres.
    g.setTransform(0, -scale, scale, 0, 0, (WIDTH / 2) * scale);
    const random = randomFrom(3);
    // Copper below the solder mask: a poured ground plane with tracks that show as slightly lighter lines.
    g.strokeStyle = color("#17603a", "rgb(0,86,0)");
    g.lineCap = "round";
    g.lineJoin = "round";
    for (let i = 0; i < 40; i++) {
      const pin = pinPlace(i);
      if (PICO_PINS[i] === "GND") continue;
      g.lineWidth = i > 34 ? 0.5 : 0.2;
      const side = Math.sign(pin.u);
      const lane = side * (4.1 + random() * 3.2);
      const chip = 26 + ((pin.v - 25.5) / 25) * 3;
      g.beginPath();
      g.moveTo(pin.u, pin.v);
      g.lineTo(lane, pin.v + side * 0.4);
      g.lineTo(side * 3.9, chip);
      g.lineTo(side * 3, chip);
      g.stroke();
    }
    for (let i = 0; i < 90; i++) {
      // Vias.
      const [u, v] = [(random() - 0.5) * 13, 4 + random() * 44];
      g.fillStyle = color("#1f7047", "rgb(0,95,0)");
      g.beginPath();
      g.arc(u, v, 0.24, 0, 7);
      g.fill();
      g.fillStyle = color("#0a2f1b", "rgb(0,130,0)");
      g.beginPath();
      g.arc(u, v, 0.1, 0, 7);
      g.fill();
    }
    const pad = (u: number, v: number, w: number, h: number, r = 0.15) => {
      g.fillStyle = color("#0b3a21", "rgb(0,110,0)");
      g.beginPath();
      g.roundRect(u - w / 2 - 0.08, v - h / 2 - 0.08, w + 0.16, h + 0.16, r);
      g.fill();
      g.fillStyle = gold;
      g.beginPath();
      g.roundRect(u - w / 2, v - h / 2, w, h, r);
      g.fill();
    };
    for (let i = 0; i < 40; i++) {
      const { u, v } = pinPlace(i);
      const ground = PICO_PINS[i] === "GND";
      pad(u + Math.sign(u) * 0.33, v, 2.5, 1.65, i === 0 || ground ? 0.12 : 0.8);
    }
    for (const { u, v } of DEBUG) pad(u, v, 1.65, 3.2, u === 0 ? 0.12 : 0.8);
    for (const [u, v] of HOLES) {
      g.fillStyle = color("#0c4226", "rgb(0,120,0)");
      g.beginPath();
      g.arc(u, v, 1.75, 0, 7);
      g.fill();
    }
    // Print. Names run inwards from their pads, as on the real board's underside.
    g.fillStyle = g.strokeStyle = ink;
    g.textBaseline = "middle";
    const print = (text: string, u: number, v: number, size: number, align: CanvasTextAlign = "center", turn = 0, weight = 600) => {
      g.save();
      g.translate(u, v);
      g.rotate(turn);
      g.font = `${weight} ${size}px "Inter Variable", Arial, sans-serif`;
      g.textAlign = align;
      g.fillText(text, 0, 0.05);
      g.restore();
    };
    PICO_PINS.forEach((name, i) => {
      const { u, v } = pinPlace(i);
      const side = Math.sign(u);
      // The mounting holes leave no room inwards at the corners, so these names lie along the edge.
      if (v < 2 || v > LENGTH - 2) print(name, side * 7.28, v < 2 ? 1.75 : LENGTH - 1.75, 0.98, "center", Math.PI / 2);
      else print(name.replace("ADC_VREF", "VREF"), u - side * 1.6, v, name.length > 4 ? 1.05 : 1.3, side < 0 ? "left" : "right");
    });
    print("LED", -2.35, 7.35, 0.85, "left");
    print("BOOTSEL", -1.1, 16.1, 0.8);
    print("Raspberry Pi Pico © 2020", 1.35, 40.2, 0.95, "center", Math.PI / 2);
    print("DEBUG", 0, 46.4, 0.8);
    g.lineWidth = 0.12;
    // Outlines around the chips, and a dot at pin 1.
    for (const [u, v, w, h] of [[0, 26, 7.7, 7.7], [-0.6, 19.5, 3.7, 2.9], [0.2, 33.2, 4.2, 3.4], [1.7, 9.9, 3.4, 3.4]]) g.strokeRect(u - w / 2, v - h / 2, w, h);
    g.beginPath();
    g.arc(-4.35, 22.2, 0.22, 0, 7);
    g.fill();
  };
  const height = Math.round(WIDTH * scale);
  return { print: draw(4096, height, paint(false)), surface: draw(4096, height, paint(true), false) };
}

/** Marking that a laser burnt into black plastic. */
function marking(size: number, lines: [text: string, y: number, size: number][], dot?: [number, number]) {
  return draw(size, size, (g) => {
    g.fillStyle = "#1b1b1d";
    g.fillRect(0, 0, size, size);
    const random = randomFrom(11);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = `rgba(255,255,255,${random() * 0.035})`;
      g.fillRect(random() * size, random() * size, 2, 2);
    }
    g.fillStyle = "#86868a";
    g.textAlign = "center";
    for (const [text, y, px] of lines) {
      g.font = `500 ${px * size}px Arial, sans-serif`;
      g.fillText(text, size / 2, y * size);
    }
    if (dot) {
      g.fillStyle = "#0c0c0d";
      g.beginPath();
      g.arc(dot[0] * size, dot[1] * size, size * 0.035, 0, 7);
      g.fill();
    }
  });
}

export type PicoModel = { root: Group; /** The green LED's lens. It lights up. */ lamp: Mesh<BufferGeometry, MeshStandardMaterial> };

/** A Pico with its pins down. The origin is pin 1, at the breadboard's surface. */
export function buildPico(): PicoModel {
  const { print, surface } = face();
  const mask = onBench(new MeshPhysicalMaterial({ map: print, roughnessMap: surface, metalnessMap: surface, roughness: 1, metalness: 1, specularIntensity: 0.6, bumpMap: print, bumpScale: 0.6 }));
  const edge = onBench(new MeshStandardMaterial({ color: "#5f7a4c", roughness: 0.75 }));
  const steel = onBench(new MeshStandardMaterial({ color: "#cfd0cf", metalness: 1, roughness: 0.27 }));
  const solder = onBench(new MeshStandardMaterial({ color: "#d4d6d8", metalness: 1, roughness: 0.22 }));
  const gold = onBench(new MeshStandardMaterial({ color: "#d9b062", metalness: 1, roughness: 0.3 }));
  const black = onBench(new MeshStandardMaterial({ color: "#1a1a1b", roughness: 0.55 }));
  const plastic = onBench(new MeshStandardMaterial({ color: "#e9e6dc", roughness: 0.45 }));

  // The board, with half holes along its edges.
  const shape = new Shape();
  const [hl, hw] = [LENGTH / 2, WIDTH / 2];
  const notch = 0.42;
  shape.moveTo(-hl, -hw);
  for (let i = 0; i < 20; i++) {
    const x = place(0, PIN_1 + i * PITCH).x;
    shape.lineTo(x - notch, -hw);
    shape.absarc(x, -hw, notch, Math.PI, 0, true);
  }
  shape.lineTo(hl, -hw);
  shape.lineTo(hl, hw);
  for (let i = 19; i >= 0; i--) {
    const x = place(0, PIN_1 + i * PITCH).x;
    shape.lineTo(x + notch, hw);
    shape.absarc(x, hw, notch, 0, Math.PI, true);
  }
  shape.lineTo(-hl, hw);
  shape.closePath();
  for (const [u, v] of HOLES) {
    const { x, z } = place(u, v);
    shape.holes.push(new Path().absarc(x, -z, 1.05, 0, 2 * Math.PI, true));
  }
  const slab = printOnto(raise(shape, THICK, 0, 10), -hl, -hw, LENGTH, WIDTH);
  const board = mesh(slab, mask, 0, UNDER);
  board.material = [mask, edge] as never;
  const root = group(board);

  const add = (part: Mesh | Group, u: number, v: number, y = TOP) => {
    const { x, z } = place(u, v);
    part.position.set(x, y, z);
    root.add(part);
    return part;
  };

  const pins = Array.from({ length: 40 }, (_, i) => place(pinPlace(i).u, pinPlace(i).v));
  const at = new Matrix4();
  const many = (geometry: BufferGeometry, material: MeshStandardMaterial, y: number, spots = pins) => {
    const all = new InstancedMesh(geometry, material, spots.length);
    spots.forEach(({ x, z }, i) => all.setMatrixAt(i, at.makeTranslation(x, y, z)));
    all.castShadow = all.receiveShadow = true;
    root.add(all);
  };
  many(block(0.64, 10, 0.64, 0.12, 0.05), gold, -6 + UNDER + 0.2 + 0.0);
  many(new CylinderGeometry(0.36, 0.86, 0.62, 14, 3), solder, TOP + 0.31);
  // Gilding inside the half holes at the edge.
  many(new CylinderGeometry(notch, notch, THICK + 0.02, 14, 1, true), gold, UNDER + THICK / 2, pins.map(({ x, z }) => ({ x, z: Math.sign(z) * hw })));
  many(new CylinderGeometry(0.46, 0.46, 0.03, 16), onBench(new MeshStandardMaterial({ color: "#3a2c12", roughness: 0.6 })), TOP + 0.006, DEBUG.map(({ u, v }) => place(u, v)));
  for (const side of [-1, 1]) add(mesh(block(20 * PITCH - 0.1, UNDER - 0.02, 2.5, 0.12, 0.3), black), side * (WIDTH / 2 - PIN_IN), LENGTH / 2, 0.01);

  // Micro-USB socket: a folded steel shell with rounded lower corners, open to the left, with the contact tongue inside.
  const profile = (path: Shape | Path, grow: number) => {
    const [w, h] = [3.75 + grow, 2.7 + grow];
    path.moveTo(-w + 0.5, h);
    path.lineTo(w - 0.5, h);
    path.quadraticCurveTo(w, h, w, h - 0.5);
    path.lineTo(w, 1.15);
    path.lineTo(w - 0.95, -grow);
    path.lineTo(-w + 0.95, -grow);
    path.lineTo(-w, 1.15);
    path.lineTo(-w, h - 0.5);
    path.quadraticCurveTo(-w, h, -w + 0.5, h);
    return path;
  };
  const shellShape = profile(new Shape(), 0) as Shape;
  shellShape.holes.push(profile(new Path(), -0.28) as Path);
  const depth = 5.6;
  const shell = raise(shellShape, depth, 0.06);
  // Raised, its depth points up. Lay it down so that the depth runs along the board.
  shell.rotateZ(-Math.PI / 2);
  shell.rotateX(-Math.PI / 2);
  add(mesh(shell, steel), 0, -1.3, TOP + 0.02);
  add(mesh(block(0.5, 2.3, 6.6, 0.05), black), 0, 3.6, TOP + 0.15);
  add(mesh(block(3.6, 0.6, 4.6, 0.08), black), 0, 1.4, TOP + 1.25);
  for (const [u, v] of [[-1.7, 2.4], [1.7, 2.4]]) add(mesh(block(1.5, 0.02, 0.55, 0.005), onBench(new MeshStandardMaterial({ color: "#4b4b4a", metalness: 0.8, roughness: 0.5 }))), u, v, TOP + 2.715);
  for (const side of [-1, 1]) for (const v of [0.9, 3.6]) add(mesh(block(1.4, 0.45, 0.9, 0.15, 0.3), solder), side * 3.95, v, TOP - 0.05);

  // BOOTSEL: a steel frame around a white button.
  add(mesh(block(4.1, 0.55, 3.1, 0.06, 0.25), plastic), -1.3, 13);
  add(mesh(block(3.5, 1.35, 3.05, 0.1, 0.2), steel), -1.3, 13);
  add(mesh(block(2.0, 2.1, 1.55, 0.18, 0.7), plastic), -1.3, 13);
  for (const side of [-1, 1]) add(mesh(block(0.7, 0.2, 2.4, 0.05), solder), -1.3, 13 + side * 2.15);

  // Chips.
  const chip = (width: number, height: number, tall: number, u: number, v: number, map: ReturnType<typeof marking>) => {
    const body = printOnto(block(width, tall, height, 0.05, 0.08), -width / 2, -height / 2, width, height);
    add(mesh(body, onBench(new MeshStandardMaterial({ map, roughness: 0.48, bumpMap: map, bumpScale: 0.3 }))), u, v, TOP + 0.05);
  };
  chip(7, 7, 0.85, 0, 26, marking(512, [["RP2-B2", 0.36, 0.125], ["21/24", 0.54, 0.1], ["PCA391.00", 0.71, 0.1]], [0.1, 0.9]));
  chip(2.4, 3.2, 0.6, -0.6, 19.5, marking(256, [["25Q16", 0.45, 0.15], ["JVUXIQ", 0.65, 0.13]], [0.14, 0.86]));
  chip(2.8, 2.8, 0.8, 1.7, 9.9, marking(256, [["RT6150", 0.5, 0.17], ["B33", 0.72, 0.15]], [0.14, 0.86]));
  const feet: { x: number; z: number }[][] = [[], []];
  for (let i = 0; i < 14; i++) {
    const along = (i - 6.5) * 0.4;
    for (const side of [-1, 1]) {
      feet[0].push(place(along, 26 + side * 3.5));
      feet[1].push(place(side * 3.5, 26 + along));
    }
  }
  many(block(0.36, 0.22, 0.2, 0.02, 0.02), solder, TOP + 0.02, feet[0]);
  many(block(0.2, 0.22, 0.36, 0.02, 0.02), solder, TOP + 0.02, feet[1]);
  add(mesh(block(2.5, 0.2, 3.2, 0.03, 0.1), plastic), 0.2, 33.2);
  add(mesh(block(2.3, 0.7, 3.0, 0.12, 0.3), steel), 0.2, 33.2);
  // The regulator's coil.
  add(mesh(block(2.4, 1.2, 2.6, 0.2, 0.3), onBench(new MeshStandardMaterial({ color: "#3d3d40", roughness: 0.7 }))), 2.0, 14.3);

  // Small resistors (black) and capacitors (brown), with tinned ends.
  const random = randomFrom(21);
  const brown = onBench(new MeshStandardMaterial({ color: "#8a6a4a", roughness: 0.5 }));
  const small = (u: number, v: number, along: boolean, capacitor: boolean, scale = 1) => {
    const [l, w, h] = [1.05 * scale, 0.55 * scale, (capacitor ? 0.55 : 0.36) * scale];
    const body = group(mesh(block(l * 0.62, h, w, 0.03, 0.04), capacitor ? brown : black, 0, 0.02));
    for (const end of [-1, 1]) body.add(mesh(block(l * 0.24, h + 0.03, w + 0.03, 0.05, 0.06), solder, end * l * 0.4, 0.01));
    body.rotation.y = (along ? 0 : Math.PI / 2) + (random() - 0.5) * 0.06;
    add(body, u, v);
  };
  for (const [u, v, along, capacitor, scale] of [
    [2.6, 19.2, 1, 1, 1], [2.6, 20.4, 1, 1, 1], [3.1, 17.6, 0, 1, 1.4], [-3.2, 18.6, 0, 0, 1], [-3.2, 21, 1, 0, 1],
    [-2.9, 31, 0, 1, 1], [-1.4, 31, 0, 1, 1], [2.9, 31, 0, 1, 1], [-2.9, 32.6, 1, 1, 1], [3.1, 33, 1, 1, 1], [-2.9, 34.4, 1, 0, 1], [3.1, 35, 1, 0, 1], [-0.8, 36, 0, 0, 1], [0.8, 36, 0, 0, 1],
    [0, 8.5, 0, 1, 1.5], [-2.2, 9.0, 0, 0, 1], [-2.9, 37.4, 1, 0, 1],
  ] as const) small(u, v, !!along, !!capacitor, scale);

  // The green LED: a 0603 part.
  const lampMaterial = onBench(new MeshStandardMaterial({ color: "#c9d6a8", roughness: 0.25 }));
  add(mesh(block(1.6, 0.3, 0.8, 0.03, 0.05), plastic), -3.2, 5.9);
  const lamp = add(mesh(block(0.95, 0.62, 0.72, 0.08, 0.12), lampMaterial), -3.2, 5.9) as PicoModel["lamp"];
  for (const end of [-1, 1]) add(mesh(block(0.35, 0.34, 0.84, 0.05), solder), -3.2, 5.9 + end * 0.68);

  root.position.set(LENGTH / 2 - PIN_1, 0, -(WIDTH / 2 - PIN_IN));
  return { root: group(root), lamp };
}

/** The USB cable that powers the Pico: a moulded plug and a lead that runs off the table to the left. `x` and `y` are where the socket opens. */
export function buildCable(x: number, y: number): Group {
  const [long, deep, tall] = [17, 10.4, 7.2];
  const grain = speckle().clone();
  grain.repeat.set(1 / 16, 1 / 16);
  const rubber = onBench(new MeshStandardMaterial({ color: "#232325", roughness: 0.6, bumpMap: grain, bumpScale: 0.7 }));
  // The top has the sign for USB pressed into it, a frame around that, and the dust and scratches of a cable that lives in a drawer.
  const paint = (surface: boolean) => (g: CanvasRenderingContext2D) => {
    g.fillStyle = surface ? "#999999" : "#27272a";
    g.fillRect(0, 0, 1024, 640);
    const random = randomFrom(51);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = `rgba(${random() < 0.6 ? "200,198,192" : "0,0,0"},${random() ** 2 * 0.26})`;
      g.fillRect(random() * 1024, random() * 640, 1 + random() * 3, 1 + random() * 3);
    }
    for (let i = 0; i < 40 && !surface; i++) {
      const [px, py] = [random() * 1024, random() * 640];
      g.strokeStyle = `rgba(190,188,182,${0.05 + random() * 0.16})`;
      g.lineWidth = 1 + random();
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(px + (random() - 0.5) * 320, py + (random() - 0.5) * 70);
      g.stroke();
    }
    const dot = 1024 / long;
    g.setTransform(dot, 0, 0, dot, 512, 320);
    g.strokeStyle = g.fillStyle = surface ? "#1c1c1c" : "#1a1a1c";
    g.lineWidth = 0.32;
    g.lineCap = "round";
    g.beginPath();
    g.roundRect(-6.4, -3.2, 12.8, 6.4, 1.3);
    g.moveTo(-3.6, 0);
    g.lineTo(3, 0);
    g.moveTo(-2, 0);
    g.lineTo(-0.7, -1.4);
    g.lineTo(0.7, -1.4);
    g.moveTo(-0.9, 0);
    g.lineTo(0.4, 1.4);
    g.lineTo(1.5, 1.4);
    g.stroke();
    g.beginPath();
    g.arc(-3.8, 0, 0.65, 0, 7);
    g.moveTo(3, -0.6);
    g.lineTo(4.2, 0);
    g.lineTo(3, 0.6);
    g.arc(0.9, -1.4, 0.42, 0, 7);
    g.rect(1.3, 1, 0.8, 0.8);
    g.fill();
  };
  const print = draw(1024, 640, paint(false));
  const press = draw(1024, 640, paint(true), false);
  const cover = onBench(new MeshStandardMaterial({ map: print, roughness: 0.6, bumpMap: press, bumpScale: 1.6 }));
  // Two halves with the seam of the mould between them.
  const half = tall / 2 - 0.05;
  const plug = group(
    mesh(printOnto(block(long, half, deep, 1.1, 2.2), -long / 2, -deep / 2, long, deep), cover, x - 10.2, y + 0.05),
    mesh(block(long, half, deep, 1.1, 2.2), rubber, x - 10.2, y - tall / 2),
    mesh(block(long - 0.3, 0.3, deep - 0.3, 0.05, 2.1), rubber, x - 10.2, y - 0.15),
  );
  // The sleeve that keeps the cable from kinking, cut into rings.
  const sleeve: Vector2[] = [new Vector2(3.1, 0)];
  for (let i = 0; i < 5; i++) for (const [r, h] of [[0, 1.1], [-0.55, 1.2], [-0.55, 1.75], [-0.12, 1.85]]) sleeve.push(new Vector2(3.1 - i * 0.2 + r, i * 1.85 + h));
  sleeve.push(new Vector2(1.7, 9.4));
  const collar = mesh(new LatheGeometry(sleeve, 28).rotateZ(Math.PI / 2), rubber, x - 18.2, y);
  // The shell is folded from steel sheet: a seam along it, two springs that catch in the socket, and the marks of use.
  const worn = draw(256, 512, (g) => {
    g.fillStyle = "#d2d3d1";
    g.fillRect(0, 0, 256, 512);
    const random = randomFrom(8);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgba(${random() < 0.5 ? "255,255,255" : "70,70,72"},${random() * 0.22})`;
      g.fillRect(0, random() * 512, 256, 0.6 + random() * 2);
    }
    g.fillStyle = "#1c1c1c";
    g.fillRect(0, 254, 256, 5);
    for (const at of [128, 384]) g.fillRect(70, at - 34, 110, 68);
    g.fillStyle = "#b4b5b3";
    for (const at of [128, 384]) g.fillRect(70, at - 24, 98, 48);
  });
  const steel = onBench(new MeshStandardMaterial({ map: worn, metalness: 1, roughness: 0.36 }));
  const tip = mesh(printOnto(block(3, 1.8, 6.6, 0.1, 0.3), -1.5, -3.3, 3, 6.6), steel, x - 0.6, y - 0.9);
  const lead = mesh(rod([[x - 25, y, 0], [x - 36, y - 1.5, -1], [x - 52, y - 8.6, -8], [x - 70, 1.8, -24], [x - 92, 1.8, -44], [x - 125, -0.2, -58], [x - 200, -0.2, -52], [x - 420, -0.2, -90], [x - 830, -0.2, -140]], 1.8, 14), rubber);
  return group(plug, collar, tip, lead);
}
