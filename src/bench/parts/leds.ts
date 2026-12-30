// LEDs. The epoxy is clear, so what is inside is seen through a thick lens: each point of its surface follows its own bent ray to the lead frame.
import {
  AdditiveBlending, CanvasTexture, Color, ConeGeometry, FrontSide, Group, LatheGeometry, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, MultiplyBlending, OneFactor,
  ShaderMaterial, Shape, Sprite, SpriteMaterial, Vector2, Vector3,
} from "three";
import { PITCH, type LedColor } from "../../circuit/catalog.ts";
import { inTheAir } from "../lens.ts";
import { CLEAR_LAYER, onBench } from "../light.ts";
import { block, group, mesh, printOnto, raise, rod } from "../shapes.ts";
import { KEY } from "../studio.ts";
import { draw, randomFrom } from "../textures.ts";
import { LEG, tin, type Lamp, type PartModel } from "./common.ts";

type Rgb = [number, number, number];
/** How much light each millimetre of the epoxy takes out, and the light that the chip gives. */
const LOOK: Record<LedColor | "clear", { absorbs: Rgb; light: Rgb }> = {
  red: { absorbs: [0.01, 0.42, 0.45], light: [1, 0.035, 0.012] },
  green: { absorbs: [0.38, 0.025, 0.33], light: [0.1, 1, 0.06] },
  yellow: { absorbs: [0.01, 0.075, 0.52], light: [1, 0.5, 0.02] },
  blue: { absorbs: [0.42, 0.19, 0.012], light: [0.03, 0.17, 1] },
  clear: { absorbs: [0.022, 0.016, 0.02], light: [1, 1, 1] },
};
const CHIP_LIGHT: Rgb[] = [[1, 0.03, 0.012], [0.05, 1, 0.12], [0.03, 0.14, 1]];

/** The height of the flange over the hole, and of the chip over the flange's underside. */
const FLANGE = 3.6;
const DIE = 4.0;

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

/** One closed surface: flange, barrel and dome. The flange is cut flat on the side of the cathode (+x). */
const lens = (() => {
  let geometry: LatheGeometry | undefined;
  return () => {
    if (geometry) return geometry;
    const profile: [number, number][] = [[0.01, 0], [2.78, 0], [2.87, 0.05], [2.9, 0.14], [2.9, 0.84], [2.86, 0.94], [2.76, 1], [2.62, 1], [2.53, 1.04], [2.5, 1.14], [2.5, 3.6]];
    for (let i = 0; i <= 18; i++) profile.push([Math.max(0.001, 2.5 * Math.cos((i / 18) * Math.PI / 2)), 6.1 + 2.5 * Math.sin((i / 18) * Math.PI / 2)]);
    geometry = new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), 72);
    const { position } = geometry.attributes;
    for (let i = 0; i < position.count; i++) if (position.getX(i) > 2.5) position.setX(i, 2.5);
    geometry.computeVertexNormals();
    return geometry;
  };
})();

const VARYINGS = /* glsl */ `varying vec3 ledAt; varying vec3 ledNormal; varying vec3 ledEye; varying vec3 ledKey; varying vec3 ledUp;`;
const VERTEX = /* glsl */ `
  mat4 ledBack = inverse(modelMatrix);
  ledAt = position; ledNormal = normal; ledEye = (ledBack * vec4(cameraPosition, 1.0)).xyz;
  ledKey = mat3(ledBack) * normalize(vec3(${KEY.map((v) => v.toFixed(1)).join(", ")})); ledUp = mat3(ledBack) * vec3(0.0, 1.0, 0.0);`;

/** Follows a ray through the epoxy. Lengths are in mm from the middle of the flange's underside. */
const TRACE = /* glsl */ `
${VARYINGS}
uniform vec3 absorbs; uniform vec3 glow[3]; uniform int chips; uniform float soot;
const float DIE = ${DIE.toFixed(1)};
/** A box whose edges are as round as those of stamped and plated steel. */
float ledBox(vec3 p, vec3 half_) { vec3 q = abs(p) - half_ + 0.07; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - 0.07; }
/** Two shapes that flow into each other. */
float ledJoin(float a, float b) { float k = max(0.12 - abs(a - b), 0.0) / 0.12; return min(a, b) - k * k * 0.03; }
float ledLine(vec3 p, vec3 a, vec3 b, float r) { vec3 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)) - r; }
vec3 ledDie(int i) { return chips == 1 ? vec3(0.0, DIE, 0.0) : vec3((float(i) - 1.0) * 0.42, DIE, i == 1 ? 0.16 : -0.1); }
/** Distance to the lead frame (x), and what it is there: metal 0, chip 1 to 3, gold wire 4 (y). */
vec2 ledFrame(vec3 p) {
  float d;
  if (chips == 1) {
    // The cathode's anvil on the flat side, sloping down to its leg, and the slim post of the anode with a small head for the bond wire.
    float slope = (p.x - 0.1) * 0.62 + (p.y - DIE) * 0.55;
    d = max(ledBox(p - vec3(0.2, DIE - 1.12, 0.0), vec3(0.8, 0.86, 0.17)), -(slope + 0.86));
    d = ledJoin(d, ledBox(p - vec3(0.8, 0.9, 0.0), vec3(0.2, 2.1, 0.17)));
    d = min(d, ledJoin(ledBox(p - vec3(-1.12, DIE - 0.42, 0.0), vec3(0.27, 0.36, 0.2)), ledBox(p - vec3(-1.19, 1.4, 0.0), vec3(0.2, 2.2, 0.17))));
  } else {
    d = ledBox(p - vec3(-0.35, DIE - 1.2, 0.0), vec3(0.85, 0.75, 0.2));
    for (int i = 0; i < 4; i++) {
      float x = (float(i) - 1.5) * 1.25;
      d = min(d, ledBox(p - vec3(x, 1.2, 0.0), vec3(0.2, i == 1 ? 2.2 : 1.9, 0.2)));
    }
  }
  // The cup that throws the chip's light forwards.
  float r = length(p.xz);
  float wide = chips == 1 ? 0.58 : 0.86;
  float y = p.y - DIE + 0.24;
  float cup = max(abs(r - (wide + y * 0.55)) - 0.07, abs(y) - 0.2);
  cup = min(cup, max(r - wide, abs(y + 0.16) - 0.07));
  d = min(d, cup * 0.85);
  vec2 found = vec2(d, 0.0);
  for (int i = 0; i < chips; i++) {
    float die = ledBox(p - ledDie(i) + vec3(0.0, 0.12, 0.0), vec3(chips == 1 ? 0.24 : 0.17, 0.17, chips == 1 ? 0.24 : 0.17));
    if (die < found.x) found = vec2(die, float(i) + 1.0);
  }
  vec3 top = vec3(-0.45, DIE + 0.62, 0.0);
  float wire = min(ledLine(p, vec3(0.0, DIE - 0.06, 0.0), top, 0.03), ledLine(p, top, vec3(-1.17, DIE, 0.0), 0.03));
  if (wire < found.x) found = vec2(wire, 4.0);
  return found;
}
vec3 ledRoom(vec3 way) {
  // A stand-in for the studio: a bright ceiling, darker walls and the pale bench below.
  float up = dot(way, ledUp);
  vec3 sky = mix(vec3(0.16, 0.17, 0.19), vec3(0.95, 0.97, 1.0), smoothstep(0.15, 0.85, up));
  sky += vec3(2.2, 2.0, 1.75) * smoothstep(0.9, 0.985, dot(way, ledKey));
  return mix(vec3(0.42, 0.405, 0.38), sky, smoothstep(-0.12, 0.08, up));
}
struct LedSight { vec3 color; vec3 through; };
LedSight ledLook() {
  // The mesh has flat faces, and each would bend the light a little differently. So start on the round surface that it stands for.
  vec3 at = ledAt;
  vec3 n = normalize(ledNormal);
  if (at.y > 6.1) { n = normalize(at - vec3(0.0, 6.1, 0.0)); at = vec3(0.0, 6.1, 0.0) + n * 2.5; }
  else if (at.y > 1.2) { n = vec3(normalize(at.xz), 0.0).xzy; at.xz = n.xz * 2.5; }
  vec3 seen = normalize(at - ledEye);
  vec3 way = refract(seen, n, 1.0 / 1.54);
  // Where the ray leaves the epoxy again.
  float wide = at.y < 1.0 ? 2.9 : 2.5;
  vec2 o = at.xz; vec2 w = way.xz;
  float a = max(dot(w, w), 1e-6); float b = dot(o, w); float c = dot(o, o) - wide * wide;
  float far = (-b + sqrt(max(b * b - a * c, 0.0))) / a;
  vec3 out_ = vec3(-normalize(o + w * far + 1e-5), 0.0).xzy;
  if (way.y < 0.0 && -at.y / way.y < far) { far = -at.y / way.y; out_ = vec3(0.0, 1.0, 0.0); }
  if (at.y + way.y * far > 6.1) {
    vec3 m = at - vec3(0.0, 6.1, 0.0);
    float mb = dot(m, way);
    far = -mb + sqrt(max(mb * mb - dot(m, m) + 6.25, 0.0));
    out_ = -(m + way * far) / 2.5;
  }
  // How close the ray passes by the frame, for a soft outline.
  float miss = 1.0;
  float t = 0.0; vec2 hit = vec2(1.0, -1.0); bool found = false;
  for (int i = 0; i < 40; i++) {
    hit = ledFrame(at + way * t);
    if (hit.x < 0.012) { found = true; break; }
    miss = min(miss, hit.x);
    t += hit.x;
    if (t > far) break;
  }
  LedSight sight;
  // Resin is never quite clear: light from the room makes a faint mist in it, which softens what lies deep.
  vec3 mist = exp(-absorbs * 3.6) * 0.26;
  vec3 lit = vec3(0.0);
  float path = found ? t : far;
  // The light that the ray passes: a hot core at each chip, and a little haze in the resin around it.
  vec3 total = vec3(0.0);
  for (int i = 0; i < chips; i++) {
    vec3 off = ledDie(i) - at;
    float along = clamp(dot(off, way), 0.0, path);
    float gap = length(off - way * along);
    lit += glow[i] * (5.0 * exp(-gap * gap * 14.0) + 0.55 * exp(-gap * gap * 1.9) + 0.085 * exp(-gap * gap * 0.16));
    total += glow[i];
  }
  vec3 clear = exp(-absorbs * path);
  if (found) {
    vec3 p = at + way * t;
    vec2 e = vec2(0.04, 0.0);
    vec3 m = normalize(vec3(ledFrame(p + e.xyy).x - ledFrame(p - e.xyy).x, ledFrame(p + e.yxy).x - ledFrame(p - e.yxy).x, ledFrame(p + e.yyx).x - ledFrame(p - e.yyx).x));
    // Silver-plated steel: satin, so it takes light from all round and shows no sharp picture of the room.
    vec3 metal = hit.y > 3.5 ? vec3(0.95, 0.72, 0.36) : vec3(0.8, 0.79, 0.76) * (0.98 + 0.02 * sin(p.y * 31.0));
    float sky = 0.5 + 0.5 * dot(m, ledUp);
    vec3 color = metal * (0.34 + 0.3 * sky + 0.22 * ledRoom(reflect(way, m)) + 0.5 * pow(max(dot(m, ledKey), 0.0), 1.5));
    // Metal further down sits in the shadow of what is above it.
    color *= 0.6 + 0.4 * smoothstep(0.0, DIE, p.y);
    for (int i = 0; i < chips; i++) {
      vec3 to = ledDie(i) - p;
      color += metal * glow[i] * 0.42 * (0.35 + 0.65 * max(dot(m, normalize(to)), 0.0)) / (0.25 + dot(to, to) * 1.6);
      if (int(hit.y + 0.5) == i + 1) color = vec3(0.6, 0.58, 0.5) * (0.3 + 0.7 * max(m.y, 0.0)) + glow[i] * 3.4 + total * 0.4;
    }
    sight.color = (mix(color * exp(-absorbs * (path * 1.3 + 2.4)), mist, 1.0 - exp(-0.09 * path))) * (1.0 - 0.97 * soot) + lit * sqrt(clear);
    sight.through = vec3(0.0);
  } else {
    vec3 leaves = refract(way, out_, 1.54);
    // Past the critical angle the far wall is a mirror. That makes the bright and dark edges of a lens.
    vec3 room = dot(leaves, leaves) > 0.0 ? ledRoom(leaves) : ledRoom(reflect(way, out_)) * 0.8 + total * 0.05;
    float straight = dot(leaves, leaves) > 0.0 ? smoothstep(0.72, 0.99, dot(leaves, seen)) : 0.0;
    sight.color = room * clear * (0.7 - 0.45 * straight) + lit * sqrt(clear);
    sight.through = clear * straight * 0.6;
    float edge = 1.0 - smoothstep(0.0, 0.08, miss);
    sight.color = mix(mix(sight.color, mist, 1.0 - exp(-0.05 * path)), exp(-absorbs * 4.6) * 0.3 + lit * sqrt(clear), edge * 0.8);
    sight.through *= (1.0 - edge) * exp(-0.05 * path);
  }
  // Smoke that the chip left in the resin, thickest around it.
  if (soot > 0.0) {
    vec3 off = vec3(0.0, DIE + 0.3, 0.0) - at;
    float gap = length(off - way * clamp(dot(off, way), 0.0, far));
    float dark = soot * clamp(1.15 * exp(-gap * gap * 0.22) + 0.6, 0.0, 1.0);
    vec3 brown = vec3(0.03, 0.016, 0.009);
    sight.color = mix(sight.color, brown, dark);
    sight.through *= 1.0 - dark;
  }
  return sight;
}
`;

type Uniforms = { absorbs: { value: Vector3 }; glow: { value: Color[] }; chips: { value: number }; soot: { value: number } };

/** The epoxy: its depth first, then what it lets through, then what is seen in it with the shine on top. */
function buildEpoxy(uniforms: Uniforms): Group {
  const shape = lens();
  const depth = new Mesh(shape, new MeshBasicMaterial({ colorWrite: false, transparent: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 }));
  const filter = new Mesh(shape, new ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: MultiplyBlending, premultipliedAlpha: true,
    vertexShader: `${VARYINGS}\nvoid main() { ${VERTEX} gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `${TRACE}\nvoid main() { gl_FragColor = vec4(ledLook().through, 1.0); }`,
  }));
  const material = onBench(new MeshPhysicalMaterial({ color: 0, roughness: 0.09, ior: 1.54, transparent: true, depthWrite: false, blending: AdditiveBlending, side: FrontSide }));
  const patch = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    patch(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>\n${VARYINGS}`).replace("#include <begin_vertex>", `#include <begin_vertex>\n${VERTEX}`);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\n${TRACE}`).replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += ledLook().color;");
  };
  material.customProgramCacheKey = () => "epoxy";
  const front = new Mesh(shape, material);
  const root = group(depth, filter, front);
  root.children.forEach((child, i) => {
    child.renderOrder = i + 1;
    child.layers.set(CLEAR_LAYER);
  });
  return root;
}

/** Something for the shadow and the soft occlusion to fall from. The frame itself is drawn by the epoxy. */
const unseen = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });

/** The soft glow that a camera sees around a light. */
function buildShine(y: number): Sprite {
  const shine = new Sprite(inTheAir(new SpriteMaterial({ map: halo(), depthWrite: false, transparent: true, color: 0 }), OneFactor));
  shine.position.y = y;
  shine.layers.set(CLEAR_LAYER);
  shine.renderOrder = 4;
  shine.visible = false;
  return shine;
}

/** The lens on its lead frame, with one lamp for each chip. */
function buildBulb(color: LedColor | "clear", names: string[]): { root: Group; lamps: Record<string, Lamp>; burn: () => void } {
  const { absorbs, light } = LOOK[color];
  const uniforms: Uniforms = { absorbs: { value: new Vector3(...absorbs) }, glow: { value: [0, 1, 2].map(() => new Color(0)) }, chips: { value: names.length }, soot: { value: 0 } };
  const core = mesh(block(2.6, 3.8, 0.8, 0.1), unseen as never, 0, 0.6);
  core.receiveShadow = false;
  core.layers.set(CLEAR_LAYER);
  // The lens is clear and stands on its legs, so the board below it is a little darker towards the middle, without an edge.
  const body = new Mesh(new ConeGeometry(3.6, 3.4, 24), unseen);
  body.position.y = 1.7 - FLANGE;
  body.raycast = () => {};
  const root = group(core, body, buildEpoxy(uniforms));
  const lamps = Object.fromEntries(names.map((name, i): [string, Lamp] => {
    const rgb = names.length === 1 ? light : CHIP_LIGHT[i];
    const shine = buildShine(DIE + 0.8);
    root.add(shine);
    const lamp: Lamp = {
      at: new Vector3(),
      color: new Color(0),
      show(amount) {
        const kept = uniforms.soot.value > 0 ? 0 : amount;
        root.localToWorld(lamp.at.set(0, DIE, 0));
        lamp.color.setRGB(...rgb).multiplyScalar(kept * 430);
        // A camera sees the middle of a bright light as nearly white.
        uniforms.glow.value[i].setRGB(...rgb).multiplyScalar(kept * 9).addScalar(kept * 0.35);
        shine.visible = kept > 0.002;
        shine.scale.setScalar(13 + 24 * Math.min(1, kept));
        shine.material.color.setRGB(...rgb).multiplyScalar(Math.min(1.5, kept * 1.7));
      },
    };
    return [name, lamp];
  }));
  return { root, lamps, burn: () => void (uniforms.soot.value = 1) };
}

export function buildLed(color: LedColor, to: Vector2, seed: number): PartModel {
  const random = randomFrom(seed);
  const span = to.length();
  const { root: bulb, lamps, burn } = buildBulb(color, [""]);
  // The anode is the first leg, so it is on the side of the origin and the flat is on the other.
  bulb.position.set(span / 2, FLANGE, 0);
  bulb.rotation.set((random() - 0.5) * 0.07, 0, (random() - 0.5) * 0.07);
  const leg = (end: number, side: number): [number, number, number][] => [[end, -LEG, 0], [end, -0.5, 0], [end, 0.7, 0], [end * 0.5 + (span / 2 + side * 1.27) * 0.5, 1.9, 0], [span / 2 + side * 1.27, 2.9, 0], [span / 2 + side * 1.27, FLANGE + 0.02, 0]];
  return { root: group(bulb, mesh(rod(leg(0, -1), 0.27, 8, 0.3), tin), mesh(rod(leg(span, 1), 0.27, 8, 0.3), tin)), lamps, burn };
}

export function buildRgb(seed: number): PartModel {
  const random = randomFrom(seed);
  const { root: bulb, lamps, burn } = buildBulb("clear", ["red", "green", "blue"]);
  const middle = 1.5 * PITCH;
  bulb.position.set(middle, FLANGE + 0.6, 0);
  bulb.rotation.set((random() - 0.5) * 0.06, 0, (random() - 0.5) * 0.06);
  const root = group(bulb);
  for (let i = 0; i < 4; i++) {
    const [hole, end] = [i * PITCH, middle + (i - 1.5) * 1.25];
    root.add(mesh(rod([[hole, -LEG, 0], [hole, -0.5, 0], [hole, 0.8, 0], [(hole + end) / 2, 2.2, 0], [end, 3.3, 0], [end, FLANGE + 0.62, 0]], 0.25, 8, 0.3), tin));
  }
  return { root, lamps, burn };
}

const SEGMENT_NAMES = ["a", "b", "c", "d", "e", "f", "g"] as const;

/** A 0.56 inch display: a grey face over a white body, with seven bars and a point of milky epoxy that light red. */
export function buildDigit(): PartModel {
  const [width, depth, height] = [12.6, 19, 8];
  const middle = { x: 2 * PITCH, z: -3 * PITCH };
  const grain = draw(256, 384, (g) => {
    g.fillStyle = "#4d5052";
    g.fillRect(0, 0, 256, 384);
    const random = randomFrom(5);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = `rgba(${random() < 0.5 ? "0,0,0" : "255,255,255"},${random() * 0.05})`;
      g.fillRect(random() * 256, random() * 384, 2, 2);
    }
  });
  const shell = onBench(new MeshStandardMaterial({ color: "#d9d6cc", roughness: 0.5 }));
  const body = group(mesh(block(width, height - 0.7, depth, 0.15, 0.3), shell, 0, 0.25));
  const face = onBench(new MeshStandardMaterial({ map: grain, roughness: 0.62 }));
  body.add(mesh(printOnto(block(width - 0.1, 0.55, depth - 0.1, 0.1, 0.3), -width / 2, -depth / 2, width, depth), face, 0, height - 0.5));
  body.position.set(middle.x, 0, middle.z);
  const top = height + 0.055;
  const lamps: Record<string, Lamp> = {};
  const materials: MeshPhysicalMaterial[] = [];
  let dead = false;
  const light = (name: string, geometry: ReturnType<typeof raise>, x: number, z: number) => {
    const material = onBench(new MeshPhysicalMaterial({ color: "#d6d2c8", roughness: 0.4, emissive: "#000000" }));
    materials.push(material);
    const bar = mesh(geometry, material, x, top - 0.09, z);
    bar.castShadow = false;
    body.add(bar);
    lamps[name] = {
      at: new Vector3(),
      color: new Color(0),
      show(amount) {
        const kept = dead ? 0 : amount;
        bar.getWorldPosition(this.at);
        this.color.setRGB(1, 0.04, 0.015).multiplyScalar(kept * 14);
        material.emissive.setRGB(2.4, 0.03, 0.012).multiplyScalar(kept);
        // What lights up red from inside looks red, not white, in the room's light too.
        material.color.set("#d6d2c8").lerp(new Color("#7a0a06"), Math.min(1, kept * 2.5));
      },
    };
  };
  // Bars with pointed ends, on a face that leans eight degrees to the right.
  const [long, thick, tilt] = [6.6, 1.5, Math.tan(0.14)];
  const bar = (upright: boolean) => {
    const [h, t] = [long / 2 - 0.12, thick / 2];
    const outline: [number, number][] = [[-h, 0], [-h + t, t], [h - t, t], [h, 0], [h - t, -t], [-h + t, -t]];
    return raise(new Shape(outline.map(([x, y]) => (upright ? new Vector2(y + x * tilt, x) : new Vector2(x + y * tilt, y)))), 0.1, 0.03);
  };
  const spots: Record<(typeof SEGMENT_NAMES)[number], [number, number, boolean]> = {
    a: [0, -long, false], b: [long / 2, -long / 2, true], c: [long / 2, long / 2, true], d: [0, long, false], e: [-long / 2, long / 2, true], f: [-long / 2, -long / 2, true], g: [0, 0, false],
  };
  for (const name of SEGMENT_NAMES) {
    const [x, z, upright] = spots[name];
    light(name, bar(upright), x * 0.98 - z * tilt - 0.5, z);
  }
  light("point", raise(new Shape().absarc(0, 0, 0.8, 0, 2 * Math.PI) as Shape, 0.1, 0.03, 20), 4.9, long + 0.25);
  const root = group(body);
  for (let i = 0; i < 10; i++) root.add(mesh(block(0.5, LEG + 0.4, 0.28, 0.05, 0.04), tin, (i < 5 ? i : 9 - i) * PITCH, -LEG, i < 5 ? 0 : -6 * PITCH));
  return {
    root, lamps,
    burn() {
      dead = true;
      face.color.set("#3a2f28");
      for (const material of materials) {
        material.color.set("#4a3524");
        material.emissive.set(0);
      }
    },
  };
}
