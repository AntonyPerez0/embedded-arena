// Resistors, capacitors, diodes, transistors, sensors with two legs, the button and the potentiometer.
import {
  CylinderGeometry, Group, LatheGeometry, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, Path, PlaneGeometry, Shape, SphereGeometry, Vector2, type BufferGeometry,
} from "three";
import { PITCH, type DiodeModel } from "../../circuit/catalog.ts";
import { CLEAR_LAYER, onBench } from "../light.ts";
import { block, group, mesh, outline, printOnto, raise, rod } from "../shapes.ts";
import { draw, randomFrom, speckle } from "../textures.ts";
import { LEG, bentLegs, blackPlastic, sootOn, steel, tin, type PartModel, type Point3 } from "./common.ts";

const lathe = (points: [number, number][], sides = 36) => new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), sides);
/** Lay a texture along a turned body by distance, not by ring. Then lie it down along x. */
function lengthwise(geometry: BufferGeometry, length: number): BufferGeometry {
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) uv.setXY(i, position.getY(i) / length + 0.5, 1 - uv.getX(i));
  return geometry.rotateZ(-Math.PI / 2);
}

/** A body on its axis with a wire out of each end, laid between two holes, or stood on end when they are too close. */
function axial(body: Group, length: number, radius: number, wire: number, span: number, seed: number, roll?: number): Group {
  const random = randomFrom(seed);
  const root = new Group();
  const lean = (random() - 0.5) * 0.35;
  const turned = random() * 6;
  body.rotation.x = roll ?? turned;
  if (span >= length + 1) {
    const high = radius + 0.5 + random() * 0.4;
    const [a, b] = [span / 2 - length / 2, span / 2 + length / 2];
    const bend = Math.min(0.9, a * 0.6);
    body.position.set(span / 2, high, lean);
    const legs: Point3[][] = [
      [[0, -LEG, 0], [0, -1, 0], [0.02, high - bend, lean * 0.4], [bend * 0.28, high - bend * 0.28, lean * 0.8], [bend, high, lean], [a, high, lean], [a + 0.4, high, lean]],
      [[span, -LEG, 0], [span, -1, 0], [span - 0.02, high - bend, lean * 0.4], [span - bend * 0.28, high - bend * 0.28, lean * 0.8], [span - bend, high, lean], [b, high, lean], [b - 0.4, high, lean]],
    ];
    root.add(body, ...legs.map((leg) => mesh(rod(leg, wire), tin)));
  } else {
    // Too close to lie flat: it stands on one end, with the other leg folded back down.
    const tall = length + 2;
    body.rotation.set(0, random() * 6, Math.PI / 2 + lean * 0.1);
    body.position.set(0, 1.4 + length / 2, 0);
    root.add(body, mesh(rod([[0, -LEG, 0], [0, 0, 0], [0, 1.6, 0]], wire), tin));
    root.add(mesh(rod([[0, tall - 0.7, 0], [0, tall + 0.6, 0], [span * 0.2, tall + 1.35, 0], [span * 0.55, tall + 1.35, 0], [span * 0.9, tall + 0.5, 0], [span, tall - 1.2, 0], [span, 0, 0], [span, -LEG, 0]], wire), tin));
  }
  return root;
}

const BAND_COLORS = ["#191817", "#5b2f17", "#b3221c", "#d9641a", "#e0b61c", "#2f7a35", "#24509e", "#6d3a94", "#77777a", "#ecebe6"];
const GOLD_BAND = "#b08a3a";

/** The digits, multiplier and tolerance of a 5 % resistor as band colours. */
export function bands(ohms: number): string[] {
  const zeros = Math.floor(Math.log10(ohms) + 1e-9) - 1;
  const digits = Math.round(ohms / 10 ** zeros);
  return [BAND_COLORS[Math.floor(digits / 10)], BAND_COLORS[digits % 10], zeros < 0 ? GOLD_BAND : BAND_COLORS[zeros], GOLD_BAND];
}

/** A quarter-watt carbon film resistor: a dog-bone body, lacquered, with four bands. */
export function buildResistor(ohms: number, span: number, seed: number): PartModel {
  const length = 6.3;
  const map = draw(512, 64, (g) => {
    g.fillStyle = "#cdae82";
    g.fillRect(0, 0, 512, 64);
    const random = randomFrom(ohms);
    for (let i = 0; i < 700; i++) {
      g.fillStyle = `rgba(${random() < 0.5 ? "90,60,30" : "255,240,210"},${random() * 0.07})`;
      g.fillRect(random() * 512, random() * 64, 6 * random(), 5 * random());
    }
    bands(ohms).forEach((color, i) => {
      const at = [82, 172, 250, 414][i] + (random() - 0.5) * 8;
      const width = 42 + random() * 5;
      g.fillStyle = color;
      // Painted by a wheel: the edges wander a little.
      for (let y = 0; y < 64; y++) g.fillRect(at - width / 2 + Math.sin(y / 9 + i) * 1.2, y, width + Math.sin(y / 7) * 1.4, 1);
    });
  });
  const half = length / 2;
  const profile: [number, number][] = [[0.3, -half], [0.75, -half + 0.03], [1.02, -half + 0.22], [1.17, -half + 0.55], [1.2, -half + 0.95], [1.14, -half + 1.35], [0.99, -half + 1.75], [0.95, -half + 2.1]];
  const body = group(mesh(lengthwise(lathe([...profile, ...profile.map(([r, y]): [number, number] => [r, -y]).reverse()]), length), onBench(new MeshPhysicalMaterial({ map, roughness: 0.5, clearcoat: 0.55, clearcoatRoughness: 0.22 }))));
  const root = axial(body, length, 1.2, 0.28, span, seed);
  return { root, burn: () => sootOn(body, 0.86) };
}

export function buildDiode(model: DiodeModel, span: number, seed: number): PartModel {
  const body = new Group();
  if (model === "1N4007") {
    const length = 5.1;
    const map = draw(512, 256, (g) => {
      g.fillStyle = "#1c1c1e";
      g.fillRect(0, 0, 512, 256);
      g.fillStyle = "#c3c4c2";
      g.fillRect(392, 0, 58, 256);
      g.font = "600 74px Arial, sans-serif";
      g.fillStyle = "#b9bab8";
      g.fillText("1N4007", 52, 90);
    });
    const profile: [number, number][] = [[0.4, -2.55], [1.2, -2.55], [1.33, -2.42], [1.33, 2.42], [1.2, 2.55], [0.4, 2.55]];
    body.add(mesh(lengthwise(lathe(profile), length), onBench(new MeshStandardMaterial({ map, roughness: 0.48, bumpMap: speckle(), bumpScale: 0.15 }))));
    return { root: axial(body, length, 1.33, 0.38, span, seed, Math.PI + 0.8), burn: () => sootOn(body, 0.6) };
  }
  // Orange glass over two slugs that hold the chip between them.
  const length = 3.9;
  const glass = onBench(new MeshPhysicalMaterial({ color: "#d9571a", roughness: 0.06, transparent: true, opacity: 0.5, clearcoat: 1, clearcoatRoughness: 0.05, depthWrite: false }));
  const profile: [number, number][] = [[0.3, -1.95], [0.62, -1.9], [0.85, -1.7], [0.92, -1.4], [0.92, 1.4], [0.85, 1.7], [0.62, 1.9], [0.3, 1.95]];
  const shell = new Mesh(lengthwise(lathe(profile), length), glass);
  shell.layers.set(CLEAR_LAYER);
  shell.renderOrder = 1;
  const slug = onBench(new MeshStandardMaterial({ color: "#c9683a", metalness: 0.9, roughness: 0.38 }));
  const cylinder = (radius: number, long: number, x: number, material: MeshStandardMaterial) => mesh(new CylinderGeometry(radius, radius, long, 20).rotateZ(Math.PI / 2), material, x);
  body.add(cylinder(0.6, 1.5, -1.0, slug), cylinder(0.6, 1.5, 1.0, slug), cylinder(0.42, 0.24, 0, onBench(new MeshStandardMaterial({ color: "#2a2a30", metalness: 0.4, roughness: 0.3 }))));
  body.add(cylinder(0.935, 0.62, 1.12, onBench(new MeshStandardMaterial({ color: "#141313", roughness: 0.4 }))), shell);
  const root = axial(body, length, 0.92, 0.25, span, seed);
  return {
    root,
    burn() {
      shell.material = onBench(new MeshPhysicalMaterial({ color: "#1a0d07", roughness: 0.35, transparent: true, opacity: 0.88, depthWrite: false }));
      sootOn(body, 0.8, [tin, shell.material]);
    },
  };
}

/** A light sensor: a ceramic disc with a serpentine of cadmium sulphide under clear resin. It looks up. */
export function buildLdr(span: number, seed: number): PartModel {
  const map = draw(512, 512, (g) => {
    g.fillStyle = "#d8a07a";
    g.fillRect(0, 0, 512, 512);
    g.strokeStyle = "#a83f1c";
    g.lineWidth = 21;
    g.lineJoin = "round";
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(70, 122);
    for (let i = 0; i < 7; i++) {
      const y = 122 + i * 45;
      const reach = Math.sqrt(Math.max(0, 185 ** 2 - (y - 256) ** 2));
      g.lineTo(i % 2 ? 256 - reach : 256 + reach, y);
      if (i < 6) g.lineTo(i % 2 ? 256 - reach : 256 + reach, y + 45);
    }
    g.stroke();
    // Where the legs come through, under a blob of silver paint.
    for (const x of [92, 420]) {
      const fade = g.createRadialGradient(x, 256, 4, x, 256, 34);
      fade.addColorStop(0, "#efeeea");
      fade.addColorStop(0.7, "#b9b6ae");
      fade.addColorStop(1, "#8a7a6a");
      g.fillStyle = fade;
      g.beginPath();
      g.arc(x, 256, 34, 0, 7);
      g.fill();
    }
  });
  const shape = () => {
    const path = new Shape();
    const [r, flat] = [2.55, 2.1];
    const angle = Math.asin(flat / r);
    path.absarc(0, 0, r, -angle, angle, false);
    path.absarc(0, 0, r, Math.PI - angle, Math.PI + angle, false);
    path.closePath();
    return path;
  };
  const y = 5.2;
  const ceramic = onBench(new MeshStandardMaterial({ color: "#e4ded0", roughness: 0.6 }));
  const face = onBench(new MeshPhysicalMaterial({ map, roughness: 0.5, clearcoat: 1, clearcoatRoughness: 0.08 }));
  const body = group(mesh(raise(shape(), 1.5, 0.12, 24), ceramic), mesh(printOnto(raise(shape(), 0.5, 0.2, 24), -2.56, -2.1, 5.12, 4.2), face, 0, 1.45));
  const random = randomFrom(seed);
  body.position.set(span / 2, y, 0);
  body.rotation.set((random() - 0.5) * 0.16, 0, (random() - 0.5) * 0.12);
  return { root: group(body, ...bentLegs(span, 3.4, y, 0.22)), burn: () => sootOn(body, 0.75) };
}

/** A thermistor: a drop of black epoxy on two thin legs. */
export function buildNtc(span: number, seed: number): PartModel {
  const material = onBench(new MeshPhysicalMaterial({ color: "#17181a", roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.18, bumpMap: speckle(), bumpScale: 0.12 }));
  const body = mesh(lathe([[0.001, 0], [0.55, 0.12], [0.8, 0.55], [1.12, 1.3], [1.4, 2.2], [1.45, 2.9], [1.25, 3.6], [0.8, 4.1], [0.3, 4.32], [0.001, 4.35]], 28), material);
  body.scale.z = 0.88;
  const random = randomFrom(seed);
  const root = group(body);
  root.position.set(span / 2, 5.4, 0);
  root.rotation.set((random() - 0.5) * 0.3, 0, (random() - 0.5) * 0.12);
  return { root: group(root, ...bentLegs(span, 1.1, 5.4, 0.2)), burn: () => sootOn(root, 0.8) };
}

/** A dipped ceramic capacitor: a cushion of ochre resin that ran down its legs a little, with its code on the front. */
export function buildCeramic(farads: number, span: number, seed: number): PartModel {
  const picofarads = Math.round(farads * 1e12);
  const zeros = String(picofarads).length - 2;
  const code = `${Math.round(picofarads / 10 ** zeros)}${zeros}`;
  const map = draw(256, 256, (g) => {
    g.fillStyle = "#c98a2c";
    g.fillRect(0, 0, 256, 256);
    const random = randomFrom(seed);
    for (let i = 0; i < 1600; i++) {
      g.fillStyle = `rgba(${random() < 0.5 ? "120,70,10" : "255,205,120"},${random() * 0.09})`;
      g.fillRect(random() * 256, random() * 256, 5, 5);
    }
    g.fillStyle = "#2b1b0c";
    g.textAlign = "center";
    g.font = "700 74px Arial, sans-serif";
    g.fillText(code, 128, 138);
    g.fillRect(84, 156, 88, 6);
  });
  const [w, h] = [4.6, 4.4];
  // A cushion: a ball that is pressed towards a box.
  const geometry = new SphereGeometry(1, 40, 28);
  const press = (v: number, power: number) => Math.sign(v) * Math.abs(v) ** power;
  const ball = geometry.attributes.position;
  for (let i = 0; i < ball.count; i++) {
    const [x, y, z] = [ball.getX(i), ball.getY(i), ball.getZ(i)];
    ball.setXYZ(i, press(x, 0.62) * (w / 2) * 0.93, press(y, 0.62) * (h / 2) * 0.93 + h / 2, press(z, 0.75) * 1.3);
  }
  geometry.computeVertexNormals();
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) uv.setXY(i, position.getZ(i) >= 0 ? position.getX(i) / w + 0.5 : 0.05, position.getY(i) / h);
  const body = group(mesh(geometry, onBench(new MeshPhysicalMaterial({ map, roughness: 0.38, clearcoat: 0.35, clearcoatRoughness: 0.3 }))));
  for (const side of [-1, 1]) body.add(mesh(lathe([[0.001, -1.5], [0.32, -1.3], [0.5, -0.5], [0.8, 0.6]], 14), onBench(new MeshStandardMaterial({ color: "#c98a2c", roughness: 0.4 })), side * 1.27));
  const random = randomFrom(seed);
  body.position.set(span / 2, 3.2, 0);
  body.rotation.set((random() - 0.5) * 0.18, 0, (random() - 0.5) * 0.08);
  return { root: group(body, ...bentLegs(span, 2.54, 3.2, 0.25)), burn: () => sootOn(body, 0.8) };
}

/** The can of an electrolytic capacitor by its value: diameter and height, from a 25 V series. */
export const canSize = (farads: number): [diameter: number, height: number] => (farads < 9e-5 ? [5, 11] : farads < 3e-4 ? [6.3, 11.2] : [8, 12]);

export function buildElectrolytic(farads: number, span: number, seed: number): PartModel {
  const [diameter, height] = canSize(farads);
  const r = diameter / 2;
  const label = `${Math.round(farads * 1e6)}µF`;
  // Once round the can: the minus stripe is at the middle, the values on both sides of it.
  const map = draw(1024, 512, (g) => {
    g.fillStyle = "#17233f";
    g.fillRect(0, 0, 1024, 512);
    g.fillStyle = "#b9bfca";
    g.fillRect(432, 0, 160, 512);
    g.fillStyle = "#17233f";
    for (const y of [90, 256, 422]) g.fillRect(494, y - 36, 34, 72);
    g.fillStyle = "#ccd1da";
    g.textAlign = "center";
    for (const x of [200, 824]) {
      g.save();
      g.translate(x, 256);
      g.rotate(-Math.PI / 2);
      g.font = "700 104px Arial, sans-serif";
      g.fillText(label, 0, -14);
      g.font = "600 80px Arial, sans-serif";
      g.fillText("25V", -70, 76);
      g.font = "500 44px Arial, sans-serif";
      g.fillText("105°C", 90, 70);
      g.restore();
    }
  });
  const sleeve = onBench(new MeshPhysicalMaterial({ map, roughness: 0.36, clearcoat: 0.3, clearcoatRoughness: 0.25 }));
  // The sleeve wraps over the top edge, and a groove is rolled in near the foot.
  const profile: [number, number][] = [[r - 0.55, 0.05], [r - 0.1, 0], [r, 0.12], [r, 1.0], [r - 0.18, 1.3], [r - 0.2, 1.6], [r, 1.9], [r, height - 0.35], [r - 0.12, height - 0.08], [r - 0.35, height], [r - 0.62, height - 0.03]];
  const skin = lathe(profile, 40);
  const { position, uv } = skin.attributes;
  for (let i = 0; i < position.count; i++) uv.setY(i, position.getY(i) / height);
  const body = group(mesh(skin, sleeve), mesh(new CylinderGeometry(r - 0.6, r - 0.6, 0.4, 32), blackPlastic, 0, 0.25));
  // The top is scored, so that it opens there when the pressure gets too high.
  const top = draw(256, 256, (g) => {
    g.fillStyle = "#808080";
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = "#101010";
    g.lineWidth = 9;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(128, 28);
    g.lineTo(128, 228);
    g.moveTo(28, 128);
    g.lineTo(228, 128);
    g.stroke();
  }, false);
  const lidMaterial = onBench(new MeshStandardMaterial({ color: "#d3d5d6", metalness: 1, roughness: 0.34, bumpMap: top, bumpScale: 3, roughnessMap: null }));
  const lid = mesh(printOnto(lathe([[r - 0.55, 0], [0.001, 0.02]], 40), -r, -r, diameter, diameter), lidMaterial, 0, height - 0.06);
  body.add(lid);
  const random = randomFrom(seed);
  const y = span > 2.6 || diameter > 5.5 ? 1.4 : 0.8;
  body.position.set(span / 2, y, 0);
  // The seam of the lathe is at +z. The stripe is on the side of the second leg.
  body.rotation.set((random() - 0.5) * 0.05, -Math.PI / 2, (random() - 0.5) * 0.05);
  const pitch = diameter > 7 ? 3.5 : 2.5;
  return {
    root: group(body, ...bentLegs(span, pitch, y, 0.25)),
    burn() {
      // The score has torn open: four petals of the lid stand up around the brown paper inside.
      lid.visible = false;
      const reach = r - 0.55;
      const petal = raise(new Shape().moveTo(0, 0).absarc(0, 0, reach, -0.74, 0.74, false) as Shape, 0.12, 0.02, 12).translate(-reach * 0.9, 0, 0);
      lidMaterial.bumpScale = 0;
      lidMaterial.color.set("#b0a493");
      body.add(mesh(new CylinderGeometry(reach, reach, 0.3, 24), onBench(new MeshStandardMaterial({ color: "#2a190c", roughness: 1, bumpMap: speckle(), bumpScale: 2 })), 0, height - 0.25));
      for (let i = 0; i < 4; i++) {
        // Each hinges on the rim, and one has opened further than the others.
        const flap = mesh(petal, lidMaterial, reach * 0.9, height - 0.05);
        flap.rotation.z = -(i === 1 ? 1.25 : 0.5 + 0.12 * i);
        const side = group(flap);
        side.rotation.y = ((i + 0.5) * Math.PI) / 2;
        body.add(side);
      }
      const stain = draw(1024, 512, (g) => {
        g.drawImage(map.image as HTMLCanvasElement, 0, 0);
        const spots = randomFrom(seed + 3);
        for (let i = 0; i < 9; i++) {
          const x = spots() * 1024;
          const fall = 120 + spots() * 330;
          const fade = g.createLinearGradient(0, 0, 0, fall);
          fade.addColorStop(0, "rgba(82,50,20,0.95)");
          fade.addColorStop(1, "rgba(82,50,20,0)");
          g.fillStyle = fade;
          g.beginPath();
          g.roundRect(x, -20, 24 + spots() * 70, fall, 20);
          g.fill();
        }
      });
      sleeve.map = stain;
      sleeve.needsUpdate = true;
    },
  };
}

const laser = (width: number, height: number, lines: [text: string, y: number, size: number][], base = "#1c1c1e") => draw(width, height, (g) => {
  g.fillStyle = base;
  g.fillRect(0, 0, width, height);
  g.fillStyle = "#a3a3a4";
  g.textAlign = "center";
  for (const [text, y, size] of lines) {
    g.font = `600 ${size}px Arial, sans-serif`;
    g.fillText(text, width / 2, y);
  }
});

/** A small transistor in a TO-92 case: a half round of epoxy whose flat, marked side faces the learner. */
export function buildNpn(seed: number): PartModel {
  const y = 4.4;
  const shape = new Shape();
  const angle = Math.asin(1.15 / 2.35);
  shape.absarc(0, 0, 2.35, -angle, Math.PI + angle, false);
  shape.closePath();
  const map = laser(256, 256, [["2N", 88, 66], ["3904", 154, 66], ["331", 214, 48]]);
  const geometry = raise(shape, 4.6, 0.12, 24);
  const { position, uv, normal } = geometry.attributes;
  for (let i = 0; i < position.count; i++) uv.setXY(i, normal.getZ(i) > 0.8 ? position.getX(i) / 4.4 + 0.5 : 0.02, normal.getZ(i) > 0.8 ? position.getY(i) / 4.6 : 0.02);
  const material = onBench(new MeshStandardMaterial({ map, roughness: 0.52, bumpMap: speckle(), bumpScale: 0.1 }));
  const body = group(mesh(geometry, material));
  const random = randomFrom(seed);
  body.position.set(PITCH, y, 0);
  body.rotation.set((random() - 0.5) * 0.12, 0, (random() - 0.5) * 0.06);
  const root = group(body);
  for (let i = 0; i < 3; i++) {
    const [hole, end] = [i * PITCH, PITCH + (i - 1) * 1.27];
    root.add(mesh(rod([[hole, -LEG, 0], [hole, -0.6, 0], [hole, 0.6, 0], [(hole + end) / 2, 2, 0], [end, 3.3, 0], [end, y + 0.3, 0]], 0.23, 6, 0.35), tin));
  }
  return { root, burn: () => crack(body, 0, 2.7, 1.16, 1.6) };
}

/** A crater where the chip blew its way out of the epoxy, with soot around it. */
function crack(body: Group, x: number, y: number, z: number, size: number): void {
  const random = randomFrom(17);
  const map = draw(256, 256, (g) => {
    const soot = g.createRadialGradient(128, 128, 20, 128, 128, 126);
    soot.addColorStop(0, "rgba(8,6,5,1)");
    soot.addColorStop(0.45, "rgba(60,50,42,0.85)");
    soot.addColorStop(1, "rgba(70,60,50,0)");
    g.fillStyle = soot;
    g.fillRect(0, 0, 256, 256);
    // Grey fracture, then the pit, then cracks that run out of it.
    for (const [reach, color] of [[70, "#77706a"], [52, "#030202"]] as const) {
      g.fillStyle = color;
      g.beginPath();
      for (let i = 0; i < 26; i++) {
        const r = reach * (0.62 + 0.38 * random());
        g.lineTo(128 + r * Math.cos((i / 26) * 6.283), 128 + r * 0.8 * Math.sin((i / 26) * 6.283));
      }
      g.fill();
    }
    g.strokeStyle = "#020202";
    g.lineWidth = 3;
    for (let i = 0; i < 5; i++) {
      let [px, py, way] = [128, 128, random() * 6.283];
      g.beginPath();
      g.moveTo(px, py);
      for (let k = 0; k < 6; k++) g.lineTo((px += 19 * Math.cos((way += random() - 0.5))), (py += 19 * Math.sin(way)));
      g.stroke();
    }
  });
  const scar = new Mesh(new PlaneGeometry(size * 2.4, size * 2.4), onBench(new MeshStandardMaterial({ map, transparent: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2 })));
  scar.position.set(x, y, z + 0.02);
  scar.receiveShadow = true;
  body.add(scar);
}

/** A power MOSFET in a TO-220 case, marked side to the learner, with its metal tab behind. */
export function buildMosfet(seed: number): PartModel {
  const y = 4;
  const map = laser(512, 470, [["IRLZ44N", 190, 92], ["P 128A", 290, 66], ["48 1T", 380, 66]]);
  const shape = new Shape();
  // Its corners are drafted, so the front is a little smaller than the back.
  outline(shape, 0, 4.6, 9.7, 9.1, 0.25);
  const front = raise(shape, 3.2, 0.3, 4).rotateX(Math.PI / 2);
  const { position, uv, normal } = front.attributes;
  for (let i = 0; i < position.count; i++) uv.setXY(i, normal.getZ(i) > 0.9 ? position.getX(i) / 10 + 0.5 : 0.01, normal.getZ(i) > 0.9 ? position.getY(i) / 9.2 : 0.01);
  const epoxy = onBench(new MeshStandardMaterial({ map, roughness: 0.5, bumpMap: speckle(), bumpScale: 0.12 }));
  const tabShape = outline(new Shape(), 0, 7.7, 10.1, 15.3, 0.3);
  tabShape.holes.push(new Path().absarc(0, 12.6, 1.85, 0, 2 * Math.PI, true));
  const body = group(mesh(front, epoxy, 0, 0, -0.75), mesh(raise(tabShape, 1.3, 0.08, 20).rotateX(Math.PI / 2), tin, 0, 0, -1.95));
  body.add(mesh(new CylinderGeometry(0.75, 0.75, 0.1, 20).rotateX(Math.PI / 2), onBench(new MeshStandardMaterial({ color: "#141415", roughness: 0.6 })), -3.6, 7.9, 2.42));
  const random = randomFrom(seed);
  body.position.set(PITCH, y, 0);
  body.rotation.set((random() - 0.5) * 0.08, 0, (random() - 0.5) * 0.05);
  const root = group(body);
  for (let i = 0; i < 3; i++) root.add(mesh(block(0.75, LEG + 1.6, 0.5, 0.06, 0.05), tin, i * PITCH, -LEG), mesh(block(1.25, 2.9, 0.5, 0.08, 0.05), tin, i * PITCH, 1.4));
  return { root, burn: () => crack(body, 0.6, 4.2, 2.45, 2.6) };
}

export function buildButton(): PartModel {
  const shiny = onBench(new MeshStandardMaterial({ color: "#232326", roughness: 0.32 }));
  const body = new Group();
  body.position.set(PITCH, 0.25, -1.5 * PITCH);
  body.add(mesh(block(6, 3.1, 6, 0.12, 0.25), blackPlastic));
  body.add(mesh(block(6.02, 0.32, 5.4, 0.1, 0.5), steel, 0, 3.08));
  for (const x of [-1, 1]) for (const z of [-1, 1]) body.add(mesh(new SphereGeometry(0.48, 16, 8, 0, 7, 0, Math.PI / 2).scale(1, 0.5, 1), blackPlastic, x * 2.3, 3.36, z * 2.05));
  const plunger = group(mesh(lathe([[1.75, 0], [1.75, 1.45], [1.68, 1.66], [1.5, 1.75], [0.001, 1.75]]), shiny));
  plunger.position.y = 3.2;
  body.add(plunger);
  const root = group(body);
  for (const x of [0, 2 * PITCH]) {
    for (const side of [0, 1]) {
      const z = -side * 3 * PITCH;
      const inward = side ? 1 : -1;
      const leg = mesh(rod([[0, 1.1, inward * 0.95], [0, 1.15, inward * 0.35], [0, 0.6, 0], [0, -0.6, inward * 0.18], [0, -1.6, 0], [0, -3.6, 0]], 0.3, 6), tin);
      leg.scale.x = 1.15;
      leg.position.set(x, 0, z);
      root.add(leg);
    }
  }
  return { root, plunger };
}

/** A 9 mm potentiometer that stands behind its three legs, with a ribbed knob on its shaft. */
export function buildPot(): PartModel {
  const [middle, back] = [PITCH, -7];
  const green = onBench(new MeshStandardMaterial({ color: "#1f5f7a", roughness: 0.5 }));
  const brown = onBench(new MeshStandardMaterial({ color: "#5b3a22", roughness: 0.65 }));
  const body = group(mesh(block(9.6, 1.4, 11, 0.12, 0.5), brown, middle, 0.3, back), mesh(block(9.7, 4.6, 9.9, 0.35, 0.8), green, middle, 1.7, back));
  // A steel cover, clamped over the case on two sides.
  body.add(mesh(block(9.9, 0.5, 8.4, 0.12, 0.6), steel, middle, 6.1, back));
  for (const side of [-1, 1]) body.add(mesh(block(0.35, 4.6, 3.2, 0.06), steel, middle + side * 4.95, 1.8, back));
  body.add(mesh(new CylinderGeometry(3.4, 3.5, 1.5, 32), steel, middle, 7.3, back));
  const print = draw(256, 64, (g) => {
    g.fillStyle = "#1f5f7a";
    g.fillRect(0, 0, 256, 64);
    g.fillStyle = "#dfe6e6";
    g.font = "700 40px Arial, sans-serif";
    g.textAlign = "center";
    g.fillText("B10K", 128, 46);
  });
  const label = mesh(printOnto(block(5.2, 0.04, 1.3, 0.01, 0.01), -2.6, -0.65, 5.2, 1.3).rotateX(Math.PI / 2), onBench(new MeshStandardMaterial({ map: print, roughness: 0.5 })), middle, 3.9, back + 4.95);
  body.add(label);
  const knob = new Shape();
  for (let i = 0; i <= 144; i++) {
    const angle = (i / 144) * 2 * Math.PI;
    const r = 5.45 + 0.2 * Math.max(-0.5, Math.cos(angle * 18));
    if (i === 0) knob.moveTo(r, 0);
    else knob.lineTo(r * Math.cos(angle), r * Math.sin(angle));
  }
  const soft = onBench(new MeshStandardMaterial({ color: "#1d1d1f", roughness: 0.58, bumpMap: speckle(), bumpScale: 0.1 }));
  const rotor = group(mesh(raise(knob, 9, 0.45, 6), soft), mesh(new CylinderGeometry(4.55, 4.75, 0.35, 40), soft, 0, 9.1), mesh(lathe([[5.6, 0], [6.1, 0.1], [6.1, 0.9], [5.5, 1.3]], 48), soft));
  const white = onBench(new MeshStandardMaterial({ color: "#eceae4", roughness: 0.5 }));
  rotor.add(mesh(block(0.7, 0.12, 4.1, 0.03, 0.1), white, 0, 9.22, -2.5), mesh(block(0.7, 6.4, 0.2, 0.03, 0.05), white, 0, 1.8, -5.62));
  rotor.position.set(middle, 8.2, back);
  const root = group(body, rotor);
  for (let i = 0; i < 3; i++) root.add(mesh(rod([[i * PITCH, -LEG, 0], [i * PITCH, 0.2, 0], [i * PITCH, 1.2, -0.2], [i * PITCH, 1.7, -1.2], [i * PITCH, 1.7, -2]], 0.36, 6), tin));
  return { root, rotor, burn: () => sootOn(body, 0.75) };
}

