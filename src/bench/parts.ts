// Resistors, LEDs and buttons. Each stands with its first leg at the origin; y = 0 is the surface of the breadboard.
import {
  AdditiveBlending, BackSide, CanvasTexture, Color, CylinderGeometry, FrontSide, Group, LatheGeometry, Mesh, MeshPhysicalMaterial, MeshStandardMaterial,
  MultiplyBlending, Shape, ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, Vector2, Vector3,
} from "three";
import { PITCH, type LedColor, type Spec } from "../circuit/board.ts";
import { CLEAR_LAYER, onBench } from "./light.ts";
import { block, group, mesh, raise, rod } from "./shapes.ts";
import { draw, randomFrom } from "./textures.ts";

/** How far the legs go into the breadboard. */
export const LEG = 6;
export type PartModel = { root: Group; /** The part of a button that travels. */ plunger?: Group; lamp?: Lamp };
export type Lamp = { at: Vector3; color: Color; show: (light: number) => void };

const tin = onBench(new MeshStandardMaterial({ color: "#e2e2df", metalness: 0.72, roughness: 0.32 }));

const BAND_COLORS = ["#191817", "#5b2f17", "#b3221c", "#d9641a", "#e0b61c", "#2f7a35", "#24509e", "#6d3a94", "#77777a", "#ecebe6"];
const GOLD_BAND = "#b08a3a";

/** The digits, multiplier and tolerance of a 5 % resistor as band colours. */
export function bands(ohms: number): string[] {
  const zeros = Math.floor(Math.log10(ohms) + 1e-9) - 1;
  const digits = Math.round(ohms / 10 ** zeros);
  return [BAND_COLORS[Math.floor(digits / 10)], BAND_COLORS[digits % 10], zeros < 0 ? GOLD_BAND : BAND_COLORS[zeros], GOLD_BAND];
}

/** A quarter-watt carbon film resistor: a dog-bone body, lacquered, with four bands. */
const BODY = 6.3;
function resistorBody(ohms: number): Mesh {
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
  const half = BODY / 2;
  const profile: [number, number][] = [[0.3, -half], [0.75, -half + 0.03], [1.02, -half + 0.22], [1.17, -half + 0.55], [1.2, -half + 0.95], [1.14, -half + 1.35], [0.99, -half + 1.75], [0.95, -half + 2.1]];
  const points = [...profile, ...profile.map(([r, y]): [number, number] => [r, -y]).reverse()].map(([r, y]) => new Vector2(r, y));
  const geometry = new LatheGeometry(points, 36);
  // Lay the texture along the length by distance, not by ring.
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) uv.setXY(i, position.getY(i) / BODY + 0.5, uv.getX(i));
  geometry.rotateZ(-Math.PI / 2);
  return mesh(geometry, onBench(new MeshPhysicalMaterial({ map, roughness: 0.5, clearcoat: 0.55, clearcoatRoughness: 0.22 })));
}

function buildResistor(ohms: number, to: Vector2, seed: number): PartModel {
  const random = randomFrom(seed);
  const span = to.length();
  const root = new Group();
  const lean = (random() - 0.5) * 0.35;
  const body = resistorBody(ohms);
  body.rotation.x = random() * 6;
  if (span >= BODY + 1) {
    const high = 1.75 + random() * 0.4;
    const [a, b] = [span / 2 - BODY / 2, span / 2 + BODY / 2];
    const bend = Math.min(0.9, a * 0.6);
    body.position.set(span / 2, high, lean);
    root.add(body);
    const legs: [number, number, number][][] = [
      [[0, -LEG, 0], [0, -1, 0], [0.02, high - bend, lean * 0.4], [bend * 0.28, high - bend * 0.28, lean * 0.8], [bend, high, lean], [a, high, lean], [a + 0.4, high, lean]],
      [[span, -LEG, 0], [span, -1, 0], [span - 0.02, high - bend, lean * 0.4], [span - bend * 0.28, high - bend * 0.28, lean * 0.8], [span - bend, high, lean], [b, high, lean], [b - 0.4, high, lean]],
    ];
    for (const leg of legs) root.add(mesh(rod(leg, 0.28), tin));
  } else {
    // Too close to lie flat: it stands on one end, with the other leg folded back down.
    const tall = BODY + 2;
    body.rotation.set(0, random() * 6, Math.PI / 2 + lean * 0.1);
    body.position.set(0, 1.4 + BODY / 2, 0);
    root.add(body, mesh(rod([[0, -LEG, 0], [0, 0, 0], [0, 1.6, 0]], 0.28), tin));
    root.add(mesh(rod([[0, tall - 0.7, 0], [0, tall + 0.6, 0], [span * 0.2, tall + 1.35, 0], [span * 0.55, tall + 1.35, 0], [span * 0.9, tall + 0.5, 0], [span, tall - 1.2, 0], [span, 0, 0], [span, -LEG, 0]], 0.28), tin));
  }
  root.rotation.y = -Math.atan2(to.y, to.x);
  return { root: group(root) };
}

/** What the epoxy lets through, and the light that the chip gives. */
const LED_LOOK: Record<LedColor, { tint: string; light: [number, number, number] }> = {
  red: { tint: "#f0261c", light: [1, 0.035, 0.012] },
  green: { tint: "#3fcf3a", light: [0.13, 1, 0.05] },
  yellow: { tint: "#f7c21a", light: [1, 0.52, 0.02] },
  blue: { tint: "#3a6cf2", light: [0.03, 0.16, 1] },
};

const halo = (() => {
  let texture: CanvasTexture | undefined;
  return () => (texture ??= draw(256, 256, (g) => {
    const fade = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    for (let i = 0; i <= 24; i++) {
      const r = i / 24;
      fade.addColorStop(r, `rgba(255,255,255,${((1 - r) ** 2 * 0.09) / (0.09 + r * r * 3)})`);
    }
    g.fillStyle = fade;
    g.fillRect(0, 0, 256, 256);
  }));
})();

/** The heights of a 5 mm LED above its hole: where its flange starts, and where the chip sits. */
const FLANGE = 3.6;
const CHIP = FLANGE + 4.1;

function buildLed(color: LedColor, to: Vector2, seed: number): PartModel {
  const random = randomFrom(seed);
  const span = to.length();
  const { tint, light } = LED_LOOK[color];
  const root = new Group();
  const lens = new Group();
  const lathe = (points: [number, number][]) => new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), 48);
  const dome: [number, number][] = [[2.5, 1]];
  for (let i = 0; i <= 14; i++) dome.push([2.5 * Math.cos((i / 14) * Math.PI / 2), 6.2 + 2.5 * Math.sin((i / 14) * Math.PI / 2)]);
  // The flange is round, with a flat on the side of the cathode.
  const flat = Math.acos(2.5 / 2.9);
  const flange = raise(new Shape().absarc(0, 0, 2.9, flat, 2 * Math.PI - flat, false).closePath() as Shape, 1, 0.12, 40);
  const shapes = [lathe(dome), flange];

  const chip = new Vector3(0, CHIP - FLANGE, 0);
  const uniforms = { tint: { value: new Color(tint) }, glow: { value: new Color(0, 0, 0) }, chip: { value: new Vector3() } };
  const position = /* glsl */ `varying vec3 at; varying vec3 facing;
    void main() { vec4 w = modelMatrix * vec4(position, 1.0); at = w.xyz; facing = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }`;
  // Clear coloured epoxy: it takes out light in proportion to how much of it the eye looks through.
  const filter = new ShaderMaterial({
    uniforms, vertexShader: position, transparent: true, depthWrite: false, blending: MultiplyBlending, premultipliedAlpha: true,
    fragmentShader: /* glsl */ `uniform vec3 tint; varying vec3 at; varying vec3 facing;
      void main() { float through = abs(dot(normalize(facing), normalize(cameraPosition - at))); gl_FragColor = vec4(0.94 * pow(tint, vec3(0.25 + 0.95 * through)), 1.0); }`,
  });
  // Its surface shines, its volume scatters a little, and when it is lit it glows around the chip.
  const surface = onBench(new MeshPhysicalMaterial({ color: new Color(tint).multiplyScalar(0.045), roughness: 0.13, ior: 1.54, transparent: true, depthWrite: false, blending: AdditiveBlending, side: FrontSide }));
  const patch = surface.onBeforeCompile;
  surface.onBeforeCompile = (shader, renderer) => {
    patch(shader, renderer);
    Object.assign(shader.uniforms, { ledGlow: uniforms.glow, ledChip: uniforms.chip });
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 ledGlow; uniform vec3 ledChip;")
      .replace("#include <emissivemap_fragment>", /* glsl */ `
        vec3 ledRay = normalize(vBenchAt - cameraPosition);
        vec3 ledOff = ledChip - vBenchAt;
        float ledFar = length(ledOff - dot(ledOff, ledRay) * ledRay);
        totalEmissiveRadiance += ledGlow * (2.2 * exp(-ledFar * ledFar * 1.4) + 0.42 * exp(-ledFar * ledFar * 0.22) + 0.1);`);
  };
  surface.customProgramCacheKey = () => "led";
  for (const shape of shapes) {
    const back = new Mesh(shape, filter);
    const front = new Mesh(shape, surface);
    back.renderOrder = 1;
    front.renderOrder = 2;
    front.layers.set(CLEAR_LAYER);
    back.layers.set(CLEAR_LAYER);
    lens.add(back, front);
  }
  const rim = new Mesh(shapes[0], new ShaderMaterial({
    uniforms, vertexShader: position, transparent: true, depthWrite: false, blending: AdditiveBlending, side: BackSide,
    fragmentShader: /* glsl */ `uniform vec3 tint; uniform vec3 glow; varying vec3 at; varying vec3 facing;
      void main() { float edge = 1.0 - abs(dot(normalize(facing), normalize(cameraPosition - at))); gl_FragColor = vec4((tint * 0.05 + glow * 0.05) * edge, 1.0); }`,
  }));
  rim.layers.set(CLEAR_LAYER);
  rim.renderOrder = 1;
  lens.add(rim);

  // The lead frame: the cathode ends in a wide anvil with a cup for the chip, the anode in a slim post. A gold wire joins them.
  // The epoxy works as a lens, so the frame looks larger than it is.
  const frame = new Group();
  const anvil = raise(new Shape([[0.25, -2.6], [1.15, -2.6], [1.15, -0.2], [0.75, 0.05], [-0.95, 0.05], [-0.75, -0.55], [0.25, -1.35]].map(([x, y]) => new Vector2(x, y))), 0.5, 0.04);
  anvil.rotateX(Math.PI / 2);
  frame.add(mesh(anvil, tin, 0, chip.y - 0.3, -0.25));
  frame.add(mesh(new CylinderGeometry(0.75, 0.5, 0.42, 20, 1, true), tin, 0, chip.y - 0.12));
  const post = raise(new Shape([[-1.5, -2.6], [-0.7, -2.6], [-0.85, -1.2], [-0.95, -0.05], [-1.5, -0.05]].map(([x, y]) => new Vector2(x, y))), 0.5, 0.04);
  post.rotateX(Math.PI / 2);
  frame.add(mesh(post, tin, 0, chip.y - 0.05, -0.25));
  const die = mesh(block(0.42, 0.24, 0.42, 0.02, 0.02), new MeshStandardMaterial({ color: new Color(tint).lerp(new Color("#ffffff"), 0.45), roughness: 0.4 }), 0, chip.y - 0.22);
  frame.add(die, mesh(rod([[0, chip.y, 0], [-0.35, chip.y + 0.42, 0], [-0.95, chip.y + 0.2, 0], [-1.2, chip.y - 0.1, 0]], 0.035, 5), tin));
  lens.add(frame);
  // The anode is the first leg, so it is on the side of the origin and the flat is on the other.
  lens.position.set(span / 2, FLANGE, 0);
  lens.rotation.set((random() - 0.5) * 0.07, 0, (random() - 0.5) * 0.07);
  root.add(lens);
  const leg = (end: number, side: number): [number, number, number][] => [[end, -LEG, 0], [end, -0.5, 0], [end, 0.7, 0], [end * 0.5 + (span / 2 + side * 1.27) * 0.5, 1.9, 0], [span / 2 + side * 1.27, 2.9, 0], [span / 2 + side * 1.27, FLANGE + 1.6, 0]];
  root.add(mesh(rod(leg(0, -1), 0.27, 8, 0.3), tin), mesh(rod(leg(span, 1), 0.27, 8, 0.3), tin));

  const shine = new Sprite(new SpriteMaterial({ map: halo(), blending: AdditiveBlending, depthWrite: false, transparent: true, color: 0 }));
  shine.position.set(span / 2, CHIP + 0.8, 0);
  shine.layers.set(CLEAR_LAYER);
  shine.renderOrder = 3;
  shine.visible = false;
  root.add(shine);
  root.rotation.y = -Math.atan2(to.y, to.x);

  const lamp: Lamp = {
    at: new Vector3(),
    color: new Color(0, 0, 0),
    show(amount) {
      lens.localToWorld(uniforms.chip.value.copy(chip));
      lamp.at.copy(uniforms.chip.value);
      lamp.color.setRGB(...light).multiplyScalar(amount * 620);
      // A camera sees the middle of a bright light as nearly white.
      uniforms.glow.value.setRGB(...light).multiplyScalar(amount * 11).addScalar(amount * 0.25);
      shine.visible = amount > 0.002;
      shine.scale.setScalar(16 + 26 * Math.min(1, amount));
      shine.material.color.setRGB(...light).multiplyScalar(Math.min(1.1, amount * 1.3));
    },
  };
  return { root: group(root), lamp };
}

function buildButton(): PartModel {
  const black = onBench(new MeshStandardMaterial({ color: "#1d1d1f", roughness: 0.5 }));
  const steel = onBench(new MeshStandardMaterial({ color: "#c4c5c4", metalness: 1, roughness: 0.33 }));
  const shiny = onBench(new MeshStandardMaterial({ color: "#232326", roughness: 0.32 }));
  const body = new Group();
  body.position.set(PITCH, 0.25, -1.5 * PITCH);
  body.add(mesh(block(6, 3.1, 6, 0.12, 0.25), black));
  body.add(mesh(block(6.02, 0.32, 5.4, 0.1, 0.5), steel, 0, 3.08));
  for (const x of [-1, 1]) for (const z of [-1, 1]) body.add(mesh(new SphereGeometry(0.48, 16, 8, 0, 7, 0, Math.PI / 2).scale(1, 0.5, 1), black, x * 2.3, 3.36, z * 2.05));
  const plunger = group(mesh(new LatheGeometry([[0, 1.75], [1.5, 1.75], [1.68, 1.66], [1.75, 1.45], [1.75, 0]].reverse().map(([r, y]) => new Vector2(r, y)), 36), shiny));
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

/** Build a part whose other legs are at these places, in mm from the first one. */
export function buildPart(spec: Exclude<Spec, { kind: "pico" }>, legs: { x: number; z: number }[], seed: number): PartModel {
  const to = new Vector2(legs[1].x, legs[1].z);
  if (spec.kind === "resistor") return buildResistor(spec.ohms, to, seed);
  if (spec.kind === "led") return buildLed(spec.color, to, seed);
  const model = buildButton();
  // Its legs point away from the learner as built; the other way round is half a turn.
  if (legs[1].z > 0) model.root.rotation.y = Math.PI;
  return model;
}
