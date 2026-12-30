import {
  BufferGeometry, Float32BufferAttribute, InstancedMesh, Matrix4, MeshPhysicalMaterial, MeshStandardMaterial, Path, PlaneGeometry, Shape, type Group,
} from "three";
import { BREADBOARD, COLUMNS, HOLES, PITCH, RAILS, rowX } from "../circuit/board.ts";
import { onBench } from "./light.ts";
import { group, mesh, outline, printOnto, raise } from "./shapes.ts";
import { clouds, draw, randomFrom, speckle } from "./textures.ts";

const { width: W, depth: D, height: H } = BREADBOARD;
/** The width of the rim, which has round edges. The printed face lies within it. */
const EDGE = 0.9;
/** A hole's opening at the surface, and its shaft below the slope. */
const MOUTH = 1.5;
const SHAFT = 1.04;
/** The seams where the rail strips click onto the middle, and the trench. */
const SEAM_Z = 18.35;
const TRENCH = 2.9;

/** Scratches and scuffs that years on a bench leave, the same ones on the print and on its shine. */
function scratches(g: CanvasRenderingContext2D, color: (strength: number, dark: boolean) => string) {
  const random = randomFrom(23);
  g.lineCap = "round";
  for (let i = 0; i < 260; i++) {
    const [x, z] = [(random() - 0.5) * W, (random() - 0.5) * D];
    const turn = (random() - 0.5) * 1.4 + (random() < 0.3 ? 1.57 : 0);
    const long = 1 + random() ** 4 * 34;
    g.strokeStyle = color(0.25 + random() * 0.75, random() < 0.35);
    g.lineWidth = 0.03 + random() ** 3 * 0.12;
    g.beginPath();
    g.moveTo(x, z);
    g.quadraticCurveTo(x + Math.cos(turn) * long * 0.5 + random() - 0.5, z + Math.sin(turn) * long * 0.5 + random() - 0.5, x + Math.cos(turn) * long, z + Math.sin(turn) * long);
    g.stroke();
  }
  // Rubbed patches, made of many short strokes.
  for (let i = 0; i < 9; i++) {
    const [x, z] = [(random() - 0.5) * W * 0.95, (random() - 0.5) * D * 0.95];
    const turn = random() * 3;
    for (let k = 0; k < 34; k++) {
      const [px, pz] = [x + (random() - 0.5) * 11, z + (random() - 0.5) * 5];
      g.strokeStyle = color(0.2 + random() * 0.3, false);
      g.lineWidth = 0.05 + random() * 0.08;
      g.beginPath();
      g.moveTo(px, pz);
      g.lineTo(px + Math.cos(turn) * (1 + random() * 3), pz + Math.sin(turn) * (1 + random() * 3));
      g.stroke();
    }
  }
}

/** Where hands go, the plastic greys a little: along the rims and over the middle rows. */
function handling(random: () => number, stain: (x: number, z: number, r: number, color: string, strength: number) => void) {
  for (let i = 0; i < 40; i++) stain((random() - 0.5) * W, (random() < 0.5 ? -1 : 1) * (D / 2 - random() * 3), 2 + random() * 7, "98,98,95", 0.03 + random() * 0.07);
  for (let i = 0; i < 18; i++) stain((random() - 0.4) * W * 0.8, (random() - 0.5) * D * 0.7, 5 + random() * 11, "104,104,101", 0.03 + random() * 0.06);
}

/** The board's face as it is after some years: the print, a trace of yellowing, and faint grey marks from hands and plugs. 25 dots for each millimetre. */
function face() {
  const scale = 4096 / W;
  return draw(4096, Math.round(D * scale), (g) => {
    g.fillStyle = "#e4e1d8";
    g.fillRect(0, 0, 4096, 4096);
    g.setTransform(scale, 0, 0, scale, (W / 2) * scale, (D / 2) * scale);
    const random = randomFrom(41);
    const stain = (x: number, z: number, r: number, color: string, strength: number) => {
      const fade = g.createRadialGradient(x, z, 0, x, z, r);
      fade.addColorStop(0, `rgba(${color},${strength})`);
      fade.addColorStop(0.5, `rgba(${color},${strength * 0.5})`);
      fade.addColorStop(1, `rgba(${color},0)`);
      g.fillStyle = fade;
      g.fillRect(x - r, z - r, 2 * r, 2 * r);
    };
    // The sun has reached one end for longer than the other.
    const sun = g.createLinearGradient(-W / 2, 0, W / 2, D / 3);
    sun.addColorStop(0, "rgba(214,200,158,0.02)");
    sun.addColorStop(1, "rgba(214,200,158,0.14)");
    g.fillStyle = sun;
    g.fillRect(-W / 2, -D / 2, W, D);
    for (let i = 0; i < 26; i++) stain((random() - 0.5) * W, (random() - 0.5) * D, 6 + random() * 16, random() < 0.5 ? "128,128,122" : "255,254,250", 0.03 + random() * 0.05);
    handling(random, stain);
    g.textAlign = "center";
    g.textBaseline = "middle";
    const print = (text: string, x: number, z: number, size: number, weight = 580) => {
      g.font = `${weight} ${size}px "Inter Variable", Arial, sans-serif`;
      g.globalAlpha = 0.9 + random() * 0.1;
      g.fillText(text, x + (random() - 0.5) * 0.06, z);
      g.globalAlpha = 1;
    };
    g.fillStyle = "#2c2c2d";
    for (const side of [1, -1]) {
      for (let row = 1; row <= BREADBOARD.rows; row++) if (row === 1 || row % 5 === 0) print(String(row), rowX(row), side * 16.35, 1.75);
      [...COLUMNS].forEach((column, c) => print(column, side * rowX(0.93), HOLES.get(`${COLUMNS[c]}1`)!.z - 0.1, 1.85));
    }
    for (const { name, z } of RAILS) {
      const positive = name.endsWith("+");
      const outward = name === "top-" || name === "top+" ? -1 : 1;
      // The two lines enclose their pair of rails.
      const outer = Math.abs(z) > 9 * PITCH ? outward : -outward;
      g.fillStyle = g.strokeStyle = positive ? "#c22a25" : "#2450a3";
      g.lineWidth = 0.42;
      g.beginPath();
      g.moveTo(rowX(1.6), z + outer * 1.72);
      g.lineTo(rowX(62.4), z + outer * 1.72);
      g.stroke();
      for (const x of [rowX(1.15), rowX(62.85)]) print(positive ? "+" : "−", x, z, 2.9, 600);
      // The ink has come off in a few small specks.
      for (let i = 0; i < 90; i++) {
        g.fillStyle = `rgba(228,225,216,${0.1 + random() * 0.3})`;
        g.beginPath();
        g.ellipse((random() - 0.5) * W, z + outer * 1.72 + (random() - 0.5) * 0.4, 0.03 + random() ** 4 * 0.3, 0.02 + random() * 0.05, 0, 0, 7);
        g.fill();
      }
    }
    // Plugs leave a breath of grey around some holes, most in the middle rows.
    for (const { x, z } of HOLES.values()) {
      const use = random() ** 2.2 * (1 - 0.6 * Math.abs(x / W) * 2);
      if (use < 0.12) continue;
      stain(x + (random() - 0.5) * 0.4, z + (random() - 0.5) * 0.4, 1.3 + use * 0.8, "92,92,90", 0.05 + use * 0.2);
    }
    scratches(g, (strength, dark) => (dark ? `rgba(96,96,93,${strength * 0.24})` : `rgba(255,255,252,${strength * 0.5})`));
  });
}

/** How rough the face is: satin from the mould, polished by hands in places, dull where it is scuffed. */
function finish() {
  const scale = 2048 / W;
  const map = draw(2048, Math.round(D * scale), (g) => {
    g.fillStyle = "rgb(150,150,150)";
    g.fillRect(0, 0, 2048, 2048);
    g.globalAlpha = 0.55;
    g.drawImage(clouds(512, 150, 130, 5, 5).image as HTMLCanvasElement, 0, 0, 2048, 2048);
    g.globalAlpha = 1;
    g.setTransform(scale, 0, 0, scale, (W / 2) * scale, (D / 2) * scale);
    scratches(g, (strength, dark) => (dark ? `rgba(60,60,60,${strength * 0.6})` : `rgba(235,235,235,${strength * 0.8})`));
  }, false);
  return map;
}

/** A flat sheet with rectangular openings, cut along every edge of every opening, so that no two triangles leave a gap between them. */
function sheetWithout(openings: { x: number; z: number; width: number; depth: number }[], width: number, depth: number) {
  const cutsAlong = (size: number, edges: number[]) => [...new Set([-size / 2, size / 2, ...edges].sort((a, b) => a - b))].filter((v, i, all) => i === 0 || v - all[i - 1] > 1e-3);
  const xs = cutsAlong(width, openings.flatMap((o) => [o.x - o.width / 2, o.x + o.width / 2]));
  const zs = cutsAlong(depth, openings.flatMap((o) => [o.z - o.depth / 2, o.z + o.depth / 2]));
  const index: number[] = [];
  for (let j = 0; j < zs.length - 1; j++) {
    const z = (zs[j] + zs[j + 1]) / 2;
    const row = openings.filter((o) => Math.abs(o.z - z) < o.depth / 2);
    for (let i = 0; i < xs.length - 1; i++) {
      const x = (xs[i] + xs[i + 1]) / 2;
      if (row.some((o) => Math.abs(o.x - x) < o.width / 2)) continue;
      const a = j * xs.length + i;
      index.push(a, a + xs.length, a + 1, a + 1, a + xs.length, a + xs.length + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(zs.flatMap((z) => xs.flatMap((x) => [x, 0, z])), 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(zs.flatMap(() => xs.flatMap(() => [0, 1, 0])), 3));
  geometry.setIndex(index);
  return geometry;
}

/** A square funnel, a shaft below it, and nothing else: the plastic around one hole. */
function shaftGeometry() {
  const position: number[] = [];
  const ring = (half: number, y: number) => [[-half, y, -half], [half, y, -half], [half, y, half], [-half, y, half]];
  const shade = [0.94, 0.2, 0.015];
  const color: number[] = [];
  const rings = [ring(MOUTH / 2 + 0.03, 0.02), ring(SHAFT / 2, -0.42), ring(SHAFT / 2, -3.2)];
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < 4; i++) {
      const [a, b, c, d] = [rings[r][i], rings[r][(i + 1) % 4], rings[r + 1][(i + 1) % 4], rings[r + 1][i]];
      position.push(...a, ...c, ...b, ...a, ...d, ...c);
      for (const depth of [r, r + 1, r, r, r + 1, r + 1]) color.push(shade[depth], shade[depth], shade[depth]);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.computeVertexNormals();
  geometry.setAttribute("color", new Float32BufferAttribute(color, 3));
  return geometry;
}

/** The two springy leaves of the clip inside a hole, which bend towards each other. */
function clipGeometry() {
  const position: number[] = [];
  const half = SHAFT / 2;
  for (const side of [-1, 1]) {
    const profile = [[0.5, -0.75], [0.34, -1.0], [0.09, -1.9], [0.12, -3.2]].map(([x, y]) => [side * x, y]);
    for (let i = 0; i < profile.length - 1; i++) {
      const [[x0, y0], [x1, y1]] = [profile[i], profile[i + 1]];
      const quad = [[x0, y0, -half], [x0, y0, half], [x1, y1, half], [x1, y1, -half]];
      const order = side < 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      for (const k of order) position.push(...quad[k]);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function buildBreadboard(): Group {
  const surface = finish();
  const plastic = onBench(new MeshPhysicalMaterial({ map: face(), roughnessMap: surface, roughness: 0.95, bumpMap: surface, bumpScale: 0.3, specularIntensity: 0.8 }));
  const grain = speckle().clone();
  grain.repeat.set(0.06, 0.06);
  const bare = onBench(new MeshStandardMaterial({ color: "#e0ddd3", roughness: 0.52, bumpMap: grain, bumpScale: 0.12 }));
  const dark = onBench(new MeshStandardMaterial({ color: "#c9c5ba", roughness: 0.7 }));
  const metal = onBench(new MeshStandardMaterial({ color: "#a8a294", metalness: 0.85, roughness: 0.34 }));
  // Little light finds its way down a hole.
  const shaft = onBench(new MeshStandardMaterial({ color: "#e2dfd6", roughness: 0.5, vertexColors: true }));

  const cuts = [
    { z: 0, width: W - 6, depth: TRENCH, deep: 5 },
    { z: SEAM_Z, width: W - 1.2, depth: 0.22, deep: 1.2 },
    { z: -SEAM_Z, width: W - 1.2, depth: 0.22, deep: 1.2 },
  ];
  const openings = [
    ...cuts.map(({ z, width, depth }) => ({ x: 0, z, width, depth })),
    ...[...HOLES.values()].map(({ x, z }) => ({ x, z, width: MOUTH, depth: MOUTH })),
  ];
  // The sheet reaches over the rim's inner edge, which is round too.
  const skin = printOnto(sheetWithout(openings, W - EDGE, D - EDGE), -W / 2, -D / 2, W, D);

  // The body is hollow at the top: a rim with the wall below it. The skin closes it.
  const rim = outline(new Shape(), 0, 0, W, D, 1.2);
  rim.holes.push(outline(new Path(), 0, 0, W - 2 * EDGE, D - 2 * EDGE, 0.01));
  // A second skin just below the first, a little aside, so that nothing dark shows through where triangles meet.
  const board = group(mesh(skin, plastic, 0, H), mesh(skin, bare, 0.03, H - 0.012), mesh(raise(rim, H, 0.4), bare));

  for (const { z, width, depth, deep } of cuts) {
    for (const side of [-1, 1]) {
      const wall = mesh(new PlaneGeometry(width, deep), bare, 0, H - deep / 2, z + (side * depth) / 2);
      wall.rotation.y = side > 0 ? Math.PI : 0;
      const end = mesh(new PlaneGeometry(depth, deep), bare, (side * width) / 2, H - deep / 2, z);
      end.rotation.y = (-side * Math.PI) / 2;
      board.add(wall, end);
    }
    const floor = mesh(new PlaneGeometry(width, depth), dark, 0, H - deep, z);
    floor.rotation.x = -Math.PI / 2;
    board.add(floor);
  }
  // The tabs that join one breadboard to the next.
  for (const x of [-52, 0, 52]) board.add(mesh(raise(outline(new Shape(), 0, 0, 5, 2.4, 0.5), 5.2, 0.2), bare, x, 0.4, D / 2 + 0.4));
  for (const z of [-15, 15]) board.add(mesh(raise(outline(new Shape(), 0, 0, 2.4, 5, 0.5), 5.2, 0.2), bare, W / 2 + 0.4, 0.4, z));

  const floor = mesh(new PlaneGeometry(W - 2, D - 2), onBench(new MeshStandardMaterial({ color: "#15140f", roughness: 0.9 })), 0, H - 5.4);
  floor.rotation.x = -Math.PI / 2;
  board.add(floor);

  const place = new Matrix4();
  for (const [geometry, material] of [[shaftGeometry(), shaft], [clipGeometry(), metal]] as const) {
    const all = new InstancedMesh(geometry, material, HOLES.size);
    [...HOLES.values()].forEach(({ x, z }, i) => all.setMatrixAt(i, place.makeTranslation(x, H, z)));
    all.receiveShadow = true;
    all.frustumCulled = false;
    board.add(all);
  }
  return board;
}
