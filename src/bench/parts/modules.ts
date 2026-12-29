// The motor, the servo, the buzzer and the small boards with a chip on them.
import {
  CylinderGeometry, DataTexture, Group, LatheGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, NearestFilter, Path, RedFormat, Shape,
  Vector2, Vector3,
} from "three";
import { CATALOG, PITCH } from "../../circuit/catalog.ts";
import { onBench } from "../light.ts";
import { block, group, mesh, outline, printOnto, raise } from "../shapes.ts";
import { draw, randomFrom, speckle } from "../textures.ts";
import { LEG, blackPlastic, chip, circuitBoard, header, place, small, solder, sootOn, steel, tin, whitePlastic, type PartModel } from "./common.ts";

const lathe = (points: [number, number][], sides = 40) => new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), sides);

/** A 130-size toy motor on its flat side: a steel can, a white end cap with two terminals, and a pulley with a paper flag. */
export function buildMotor(): PartModel {
  const [r, flat, long, axis] = [10.05, 7.55, 25, 7.55];
  const angle = Math.asin(flat / r);
  const oval = (grow: number) => {
    const shape = new Shape();
    shape.absarc(0, 0, r + grow, -angle, angle, false);
    shape.absarc(0, 0, r + grow, Math.PI - angle, Math.PI + angle, false);
    shape.closePath();
    return shape;
  };
  /** Extruded upwards, then laid along x, with the flat sides below and above. */
  const along = (shape: Shape, length: number, bevel: number) => raise(shape, length, bevel, 28).rotateZ(-Math.PI / 2).rotateX(Math.PI / 2);
  const can = onBench(new MeshStandardMaterial({ color: "#b9bbbc", metalness: 1, roughness: 0.36, bumpMap: speckle(), bumpScale: 0.05 }));
  const cap = onBench(new MeshStandardMaterial({ color: "#e9e7df", roughness: 0.42 }));
  const brass = onBench(new MeshStandardMaterial({ color: "#c79a48", metalness: 1, roughness: 0.28 }));
  const body = group(mesh(along(oval(0), long - 5.4, 0.9), can, -7.1, axis), mesh(along(oval(-0.12), 5.6, 0.5), cap, -12.5, axis));
  const disc = (radius: number, length: number, x: number, material: MeshStandardMaterial) => mesh(new CylinderGeometry(radius, radius, length, 32).rotateZ(Math.PI / 2), material, x, axis);
  body.add(disc(3.1, 1.8, 13.2, can), disc(1.6, 0.3, 14.15, brass), disc(2.6, 1.4, -13, cap));
  // The rolled seam of the can, its two windows, and the tabs that hold the cap.
  for (const side of [-1, 1]) {
    body.add(mesh(block(5, 0.2, 2.2, 0.05, 0.8), onBench(new MeshStandardMaterial({ color: "#1a1a1b", roughness: 0.8 })), 4, axis + flat - 0.14, side * 4));
    body.add(mesh(block(1.6, 0.4, 2.4, 0.1, 0.2), can, -7.4, axis + flat - 0.35, side * 3.4));
    const tab = mesh(block(3.4, 3.4, 0.35, 0.05, 0.3), brass, -13.6, axis - 1.2, side * 5.6);
    body.add(tab, mesh(lathe([[1.15, 0], [0.9, 0.5], [0.4, 0.8], [0.001, 0.85]], 14), solder, -14.2, axis + 1.4, side * 5.6));
  }
  const spin = group(mesh(new CylinderGeometry(1, 1, 9, 20), steel, 0, 3.2), mesh(lathe([[0.95, 0], [3, 0], [3.1, 0.15], [3.1, 0.7], [2.5, 1.2], [2.5, 2.4], [3.1, 2.9], [3.1, 3.5], [3, 3.6], [0.95, 3.6]]), brass, 0, 3.2));
  // A strip of tape round the shaft, so that turning shows.
  spin.add(mesh(block(6.2, 2.6, 0.14, 0.02, 0.05), onBench(new MeshStandardMaterial({ color: "#d9b51f", roughness: 0.7 })), 4, 3.9), mesh(new CylinderGeometry(0.42, 0.42, 0.2, 12).rotateX(Math.PI / 2), steel, 0, 5, 2.5));
  const holder = group(spin);
  holder.position.set(11.5, axis, 0);
  holder.rotation.z = -Math.PI / 2;
  return { root: group(body, holder), rotor: spin, anchors: [new Vector3(-15, axis + 1.8, 5.6), new Vector3(-15, axis + 1.8, -5.6)], burn: () => sootOn(body, 0.55, [tin, solder, brass]) };
}

/** An SG90: a clear blue case in three layers, a gear tower and a white arm. */
export function buildServo(): PartModel {
  const [length, width] = [22.8, 12.2];
  const blue = onBench(new MeshPhysicalMaterial({ color: "#1d56b8", roughness: 0.24, clearcoat: 0.5, clearcoatRoughness: 0.15, transparent: true, opacity: 0.86 }));
  const inside = onBench(new MeshStandardMaterial({ color: "#23272e", roughness: 0.7 }));
  const body = new Group();
  const layer = (y: number, height: number) => mesh(block(length, height, width, 0.35, 0.9), blue, 0, y);
  body.add(layer(0, 4.3), layer(4.42, 14.6), layer(19.12, 3.5));
  // Through the case: the round motor, the circuit board and white gears.
  body.add(mesh(new CylinderGeometry(4.9, 4.9, 15, 28), steel, 5.4, 9.6), mesh(block(8, 3, 10, 0.1), onBench(new MeshStandardMaterial({ color: "#2c6b3d", roughness: 0.6 })), -5, 1), mesh(block(9, 11, 9.6, 0.1), inside, -5.4, 5));
  const ears = outline(new Shape(), 0, 0, 32.4, 12, 0.8);
  for (const side of [-1, 1]) ears.holes.push(new Path().absarc(side * 13.9, 0, 1.05, 0, 2 * Math.PI, true));
  const ear = mesh(raise(ears, 2.4, 0.25, 12), blue, 0, 15.8);
  body.add(ear);
  const tower = 5.4;
  body.add(mesh(new CylinderGeometry(5.7, 5.9, 4, 36), blue, tower, 24.5), mesh(new CylinderGeometry(2.6, 2.7, 4, 28), blue, tower - 6, 24.5));
  body.add(mesh(new CylinderGeometry(2.3, 2.3, 3.4, 21), whitePlastic, tower, 27.5));
  for (const x of [-1, 1]) for (const z of [-1, 1]) body.add(mesh(new CylinderGeometry(0.9, 0.9, 0.3, 14), steel, x * 10, 22.7, z * 4.7));
  const label = draw(512, 256, (g) => {
    g.fillStyle = "#c9ccd0";
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = "#1c2430";
    g.textAlign = "center";
    g.font = "700 84px Arial, sans-serif";
    g.fillText("SG90", 256, 108);
    g.font = "600 38px Arial, sans-serif";
    g.fillText("Micro servo 9g", 256, 170);
    g.font = "500 28px Arial, sans-serif";
    g.fillText("4.8 V   0.1 s / 60°", 256, 216);
  });
  const paper = onBench(new MeshStandardMaterial({ map: label, roughness: 0.4 }));
  for (const side of [-1, 1]) {
    const sticker = mesh(printOnto(block(18, 0.06, 9, 0.02, 0.4), -9, -4.5, 18, 9).rotateX(Math.PI / 2), paper, 0, 10, (side * width) / 2 + (side > 0 ? -0.01 : 0.01));
    if (side < 0) sticker.rotation.y = Math.PI;
    body.add(sticker);
  }
  body.add(mesh(block(2.4, 1.6, 4.4, 0.3, 0.4), blackPlastic, -11.8, 1.9));
  // The arm tapers from its hub, with small holes for a wire.
  const arm = new Shape();
  arm.absarc(0, 0, 3.5, 0.55, 2 * Math.PI - 0.55, false);
  arm.lineTo(15.4, -1.9);
  arm.absarc(15.6, 0, 1.95, -Math.PI / 2, Math.PI / 2, false);
  arm.closePath();
  for (let i = 0; i < 6; i++) arm.holes.push(new Path().absarc(5.6 + i * 2, 0, 0.45, 0, 2 * Math.PI, true));
  const rotor = group(mesh(raise(arm, 1.5, 0.25, 14), whitePlastic, 0, 1.8), mesh(new CylinderGeometry(3.3, 3.4, 3.4, 28), whitePlastic, 0, 1.7), mesh(new CylinderGeometry(1.7, 1.7, 0.5, 24), steel, 0, 3.5), mesh(block(2.6, 0.12, 0.45, 0.02, 0.02), blackPlastic, 0, 3.72));
  rotor.position.set(tower, 27, 0);
  return {
    root: group(body, rotor), rotor, anchors: [-1.27, 0, 1.27].map((z) => new Vector3(-13, 2.7, z)),
    burn: () => sootOn(body, 0.7),
  };
}

/** A 12 mm buzzer: a black drum with a hole in its lid and a plus sign at the first leg. */
export function buildPiezo(): PartModel {
  const top = draw(512, 512, (g) => {
    g.fillStyle = "#1a1a1b";
    g.fillRect(0, 0, 512, 512);
    g.fillStyle = "#c9c9c4";
    g.fillRect(62, 250, 52, 12);
    g.fillRect(82, 230, 12, 52);
  });
  const drum = onBench(new MeshStandardMaterial({ color: "#1a1a1b", roughness: 0.42 }));
  const lid = onBench(new MeshStandardMaterial({ map: top, roughness: 0.42, bumpMap: speckle(), bumpScale: 0.08 }));
  const body = group(mesh(lathe([[5.4, 0], [5.95, 0.1], [6, 0.3], [6, 7.6], [5.85, 8.0], [5.5, 8.2], [1.25, 8.2], [1.15, 8.1], [1.15, 5]], 56), drum));
  body.add(mesh(printOnto(new LatheGeometry([new Vector2(5.5, 8.21), new Vector2(1.28, 8.21)], 56), -6, -6, 12, 12), lid), mesh(new CylinderGeometry(1.15, 1.15, 0.1, 20), onBench(new MeshStandardMaterial({ color: "#8a6f3c", metalness: 0.9, roughness: 0.4 })), 0, 5.1));
  body.position.set(1.5 * PITCH, 0.35, 0);
  const root = group(body);
  for (const x of [0, 3 * PITCH]) root.add(mesh(new CylinderGeometry(0.3, 0.3, LEG + 0.6, 12), tin, x, -LEG / 2 + 0.3));
  return { root, burn: () => sootOn(body, 0.6) };
}

/** Where the board of a module lies on its header. */
const RAISED = 2.54;

function buildScreen(width: number, depth: number): { panel: Mesh; show: (pixels: Uint8Array | null) => void } {
  const data = new Uint8Array(128 * 64);
  const make = (sharp: boolean) => {
    const texture = new DataTexture(data, 128, 64, RedFormat);
    texture.magFilter = sharp ? NearestFilter : LinearFilter;
    texture.minFilter = sharp ? NearestFilter : LinearMipmapLinearFilter;
    texture.generateMipmaps = !sharp;
    texture.unpackAlignment = 1;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    return texture;
  };
  const uniforms = { oledSharp: { value: make(true) }, oledSoft: { value: make(false) }, oledOn: { value: 0 } };
  const material = onBench(new MeshPhysicalMaterial({ color: "#050608", roughness: 0.12, ior: 1.5 }));
  const patch = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    patch(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 oledAt;").replace("#include <begin_vertex>", `#include <begin_vertex>\noledAt = vec2(position.x / ${width.toFixed(3)} + 0.5, position.z / ${depth.toFixed(3)} + 0.5);`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 oledAt; uniform sampler2D oledSharp; uniform sampler2D oledSoft; uniform float oledOn;")
      .replace("#include <emissivemap_fragment>", /* glsl */ `
        vec2 oledCell = oledAt * vec2(128.0, 64.0);
        vec2 oledSpan = fwidth(oledCell);
        float oledBlur = clamp(max(oledSpan.x, oledSpan.y) * 2.2 - 0.35, 0.0, 1.0);
        vec2 oledEdge = abs(fract(oledCell) - 0.5);
        vec2 oledInk = 1.0 - smoothstep(vec2(0.43) - oledSpan * 0.5, vec2(0.43) + oledSpan * 0.5, oledEdge);
        float oledLight = mix(texture2D(oledSharp, oledAt).r * oledInk.x * oledInk.y, texture2D(oledSoft, oledAt).r * 0.8, oledBlur);
        totalEmissiveRadiance += vec3(0.62, 0.9, 1.0) * (oledLight * 2.3 + 0.004) * oledOn;`);
  };
  material.customProgramCacheKey = () => "oled";
  const panel = mesh(block(width, 0.04, depth, 0.01, 0.01), material);
  panel.castShadow = false;
  return {
    panel,
    show(pixels) {
      uniforms.oledOn.value = pixels ? 1 : 0;
      if (!pixels) return;
      for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) data[y * 128 + x] = (pixels[(y >> 3) * 128 + x] >> (y & 7)) & 1 ? 255 : 0;
      uniforms.oledSharp.value.needsUpdate = uniforms.oledSoft.value.needsUpdate = true;
    },
  };
}

/** Fingerprints and dust that only show where the glass shines. */
const smudges = () => draw(512, 384, (g) => {
  g.fillStyle = "#1c1c1c";
  g.fillRect(0, 0, 512, 384);
  const random = randomFrom(77);
  g.lineWidth = 2;
  for (const [x, y, turn] of [[380, 270, 0.6], [120, 120, -0.4]]) {
    for (let k = 3; k < 17; k++) {
      g.strokeStyle = `rgba(150,150,150,${0.12 + random() * 0.14})`;
      g.beginPath();
      g.ellipse(x, y, k * 3.4, k * 4.6, turn, random() * 2, 3 + random() * 3);
      g.stroke();
    }
  }
}, false);

export function buildOled(): PartModel {
  const middle = 1.5 * PITCH;
  const names = CATALOG.oled.legs.map(({ name }) => name);
  const [left, right, back, front] = [middle - 13.5, middle + 13.5, -1.4, 25.6];
  const corners: [number, number, number][] = [[left + 2, back + 2, 1], [right - 2, back + 2, 1], [left + 2, front - 2, 1], [right - 2, front - 2, 1]];
  const board = circuitBoard({
    left, right, back, front, y: RAISED, mask: "#123a78", track: "#1a4a92", pins: 4, holes: corners, seed: 8,
    paint: (ink) => names.forEach((name, i) => ink(name, i * PITCH, 2.05, 0.95)),
  });
  const top = RAISED + 1.2;
  const center = 13.7;
  const { panel, show } = buildScreen(21.74, 10.86);
  const glass = onBench(new MeshPhysicalMaterial({ color: "#07080b", roughness: 1, roughnessMap: smudges(), ior: 1.52 }));
  const unit = group(
    mesh(printOnto(block(26.7, 1.45, 19.26, 0.06, 0.12), -13.35, -9.63, 26.7, 19.26), glass),
    // The glass is thinner over the ledge where the ribbon is glued on.
    place(panel, 0, 1.43, -2.2),
    mesh(block(12, 0.12, 4.6, 0.03, 0.05), onBench(new MeshPhysicalMaterial({ color: "#7a4a12", roughness: 0.35, transparent: true, opacity: 0.92 })), 0, 1.44, 7.9),
    mesh(block(7.2, 0.3, 0.9, 0.04, 0.05), onBench(new MeshStandardMaterial({ color: "#2b2c33", metalness: 0.5, roughness: 0.25 })), 0, 1.42, 6),
  );
  place(unit, middle, top, center);
  const module = group(board, unit);
  return { root: group(header(4, RAISED), module), screen: show, burn: () => (show(null), sootOn(module, 0.6)) };
}

export function buildThermometer(): PartModel {
  const names = CATALOG.thermometer.legs.map(({ name }) => name);
  const middle = 1.5 * PITCH;
  const board = circuitBoard({
    left: middle - 6.4, right: middle + 6.4, back: -1.4, front: 11.4, y: RAISED, mask: "#8e1b1f", track: "#a5282b", pins: 4, holes: [[middle, 9.2, 1.1]], seed: 4,
    paint: (ink) => {
      names.forEach((name, i) => ink(name, i * PITCH, 1.95, 1.05));
      ink("TMP102", middle - 3.6, 9.9, 1.05);
    },
  });
  const top = RAISED + 1.2;
  board.add(place(chip(1.6, 1.2, 0.55, ["SDP"], { side: "z", count: 3, pitch: 0.5, reach: 0.25 }), middle, top, 5.6));
  board.add(place(small(true, "z", 0.8), middle - 2.8, top, 5.4), place(small(false, "z", 0.8), middle + 2.6, top, 5.4), place(small(false, "z", 0.8), middle + 4.2, top, 5.4));
  return { root: group(header(4, RAISED), board), burn: () => sootOn(board, 0.7) };
}

export function buildAccelerometer(): PartModel {
  const names = CATALOG.accelerometer.legs.map(({ name }) => name);
  const middle = 3.5 * PITCH;
  const [left, right, back, front] = [middle - 10.15, middle + 10.15, -1.4, 13.8];
  const board = circuitBoard({
    left, right, back, front, y: RAISED, mask: "#17408c", track: "#2152a8", pins: 8, holes: [[left + 2.6, front - 2.6, 1.5], [right - 2.6, front - 2.6, 1.5]], seed: 6,
    paint: (ink, g) => {
      names.forEach((name, i) => ink(name, i * PITCH, 2.7, 1.15, "center", -Math.PI / 2));
      ink("ADXL345", middle, 12.6, 1.2);
      // The two axes in the plane of the board.
      g.beginPath();
      g.moveTo(right - 6.6, 10.4);
      g.lineTo(right - 6.6, 7.4);
      g.moveTo(right - 6.6, 10.4);
      g.lineTo(right - 3.8, 10.4);
      g.stroke();
      ink("Y", right - 6.6, 6.7, 1);
      ink("X", right - 3.1, 10.4, 1);
    },
  });
  const top = RAISED + 1.2;
  board.add(place(chip(5, 3, 0.95, ["345B", "#2217"], { side: "z", count: 6, pitch: 0.8, reach: 0.12 }), middle, top, 8.2));
  board.add(place(chip(2.9, 1.6, 0.95, ["4B2X"], { side: "z", count: 3, pitch: 0.95, reach: 0.6 }), left + 4, top, 7));
  for (const [x, z, isCapacitor] of [[-3.8, 7.4, 1], [-3.8, 9.4, 1], [3.9, 7.2, 0], [3.9, 9.4, 1], [5.6, 5.8, 0], [-1.6, 5.6, 0], [1.4, 5.6, 0]] as const) board.add(place(small(!!isCapacitor, "z", 0.8), middle + x, top, z));
  const pins = header(8, RAISED);
  const leaning = group(board);
  return { root: group(pins, leaning), leaning, burn: () => sootOn(board, 0.7) };
}

