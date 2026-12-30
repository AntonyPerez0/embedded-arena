// Light that three.js does not have on its own: soft occlusion from everything on the bench, and the glow of lit LEDs.
// Everything on a bench is lower than what hangs over it, so one picture of heights, taken from above, says how much sky each point sees.
import {
  Color, HalfFloatType, LinearFilter, LinearMipmapNearestFilter, MeshStandardMaterial, OrthographicCamera, RedFormat,
  Scene, ShaderChunk, ShaderMaterial, Vector3, WebGLRenderTarget, type Object3D, type WebGLRenderer,
} from "three";

/** The part of the bench, in mm, that the height picture covers. */
const AREA = { left: -150, right: 150, back: -100, front: 125, top: 110 };
const WIDTH = 2048;
/** A wire that hangs higher than this is too thin and too far away to hide any sky. */
const TALL = 24;
/** Objects on this layer are left out of the height picture, such as clear plastic and light itself. */
export const CLEAR_LAYER = 1;
export const MAX_GLOWS = 12;

const heights = new WebGLRenderTarget(WIDTH, Math.round((WIDTH * (AREA.front - AREA.back)) / (AREA.right - AREA.left)), {
  type: HalfFloatType, format: RedFormat, generateMipmaps: true, minFilter: LinearMipmapNearestFilter, magFilter: LinearFilter,
});

const uniforms = {
  benchHeights: { value: heights.texture },
  benchGlowCount: { value: 0 },
  benchGlowAt: { value: Array.from({ length: MAX_GLOWS }, () => new Vector3()) },
  benchGlowColor: { value: Array.from({ length: MAX_GLOWS }, () => new Color()) },
};

const pars = /* glsl */ `
varying vec3 vBenchAt;
uniform sampler2D benchHeights;
uniform int benchGlowCount;
uniform vec3 benchGlowAt[${MAX_GLOWS}];
uniform vec3 benchGlowColor[${MAX_GLOWS}];
float benchSky(vec3 at, vec3 normal) {
  const vec2 corner = vec2(${AREA.left}.0, ${AREA.front}.0);
  const vec2 size = vec2(${AREA.right - AREA.left}.0, ${AREA.back - AREA.front}.0);
  vec3 p = at + normal * 0.4;
  float hidden = 0.0;
  float total = 0.0;
  for (int i = 0; i < 6; i++) {
    float angle = (float(i) + 0.5) * 1.0471976;
    vec2 way = vec2(cos(angle), sin(angle));
    // A wall sees only the half of the sky in front of it.
    float share = max(0.0, 0.25 + 0.75 * normal.y + dot(way, normal.xz));
    float steepest = 0.0;
    float reach = 0.6;
    for (int k = 0; k < 4; k++) {
      vec2 uv = (p.xz + way * reach - corner) / size;
      float height = textureLod(benchHeights, uv, max(0.0, log2(reach * 0.5 * ${(WIDTH / (AREA.right - AREA.left)).toFixed(3)}))).r;
      float rise = (height - p.y - 0.12) / reach;
      steepest = max(steepest, rise * (1.0 - 0.16 * float(k)));
      reach *= 3.0;
    }
    hidden += share * steepest * steepest / (1.0 + steepest * steepest);
    total += share;
  }
  // What faces down sees the bench, which is darker than the studio.
  return (1.0 - 0.94 * hidden / max(total, 0.001)) * (0.7 + 0.3 * smoothstep(-0.6, 0.7, normal.y));
}
`;

const GLOW = /* glsl */ `
vec3 benchStudio = reflectedLight.directDiffuse;
for (int i = 0; i < benchGlowCount; i++) {
  vec3 benchWay = (viewMatrix * vec4(benchGlowAt[i], 1.0)).xyz - geometryPosition;
  float benchFar = dot(benchWay, benchWay);
  directLight.direction = normalize(benchWay);
  directLight.color = benchGlowColor[i] / (benchFar + 6.0);
  directLight.visible = true;
  RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
}
`;

const SKY = /* glsl */ `
float benchSeen = benchSky(vBenchAt, inverseTransformDirection(normal, viewMatrix));
// The sky is cooler than the window. To dim it alone would turn white plastic brown, so what it loses is taken from the studio's light as a whole. The glow of LEDs keeps its colour.
vec3 benchGrey = vec3(0.2126, 0.7152, 0.0722);
float benchSkyLight = dot(reflectedLight.indirectDiffuse, benchGrey);
float benchKept = 1.0 - (1.0 - benchSeen) * benchSkyLight / max(benchSkyLight + dot(benchStudio, benchGrey), 0.0001);
reflectedLight.directDiffuse += benchStudio * (benchKept - 1.0);
reflectedLight.indirectDiffuse *= benchKept;
reflectedLight.indirectSpecular *= (0.25 + 0.75 * benchSeen);
#ifdef USE_CLEARCOAT
clearcoatSpecularIndirect *= benchSeen;
#endif
`;

// Sixteen samples in place of five give a wide penumbra without grain.
const shadows = ShaderChunk.shadowmap_pars_fragment.replace(/shadow = \([\s\S]*?\) \* 0\.2;/, `
  shadow = 0.0;
  for (int i = 0; i < 16; i++) shadow += texture(shadowMap, vec3(shadowCoord.xy + vogelDiskSample(i, 16, phi) * radius, shadowCoord.z));
  shadow /= 16.0;`);

/** Let a material take part in the bench's light. */
export function onBench<M extends MeshStandardMaterial>(material: M): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBenchAt;")
      .replace("#include <worldpos_vertex>", `#include <worldpos_vertex>
        vec4 benchAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
        benchAt = instanceMatrix * benchAt;
        #endif
        vBenchAt = (modelMatrix * benchAt).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${pars}`)
      .replace("#include <shadowmap_pars_fragment>", shadows)
      .replace("#include <lights_fragment_begin>", `#include <lights_fragment_begin>\n${GLOW}`)
      .replace("#include <aomap_fragment>", `#include <aomap_fragment>\n${SKY}`);
  };
  return material;
}

/** Something that leans over the bench. From above it looks solid down to the ground, so it stays out of the height picture. Its shadow is that of the key light. */
export function aloft<T extends Object3D>(thing: T): T {
  thing.traverse((piece) => piece.layers.set(CLEAR_LAYER));
  return thing;
}

export type Glow = { at: Vector3; color: Color };

/** Set the lamps on the bench. Only the brightest are kept when there are too many. */
export function setGlows(glows: Glow[]): void {
  const bright = (glow: Glow) => glow.color.r + glow.color.g + glow.color.b;
  const kept = glows.filter((glow) => bright(glow) > 0).sort((a, b) => bright(b) - bright(a)).slice(0, MAX_GLOWS);
  uniforms.benchGlowCount.value = kept.length;
  kept.forEach((glow, i) => {
    uniforms.benchGlowAt.value[i].copy(glow.at);
    uniforms.benchGlowColor.value[i].copy(glow.color);
  });
}

const above = new OrthographicCamera(AREA.left, AREA.right, -AREA.back, -AREA.front, 0, AREA.top + 60);
above.position.y = AREA.top;
above.rotation.x = -Math.PI / 2;
above.updateMatrixWorld();
above.layers.set(0);
const heightMaterial = new ShaderMaterial({
  vertexShader: /* glsl */ `varying float y; void main() {
    vec4 at = vec4(position, 1.0);
    #ifdef USE_INSTANCING
    at = instanceMatrix * at;
    #endif
    at = modelMatrix * at;
    y = at.y;
    gl_Position = projectionMatrix * viewMatrix * at;
  }`,
  fragmentShader: `varying float y; void main() { if (y > ${TALL}.0) discard; gl_FragColor = vec4(y, 0.0, 0.0, 1.0); }`,
});

/** Take the picture of heights again, after something moved. */
export function measureHeights(renderer: WebGLRenderer, scene: Scene): void {
  const { background, overrideMaterial } = scene;
  const autoUpdate = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  scene.background = null;
  scene.overrideMaterial = heightMaterial;
  renderer.setRenderTarget(heights);
  renderer.setClearColor(0x000000, 1);
  renderer.clear();
  renderer.render(scene, above);
  renderer.setRenderTarget(null);
  renderer.shadowMap.autoUpdate = autoUpdate;
  Object.assign(scene, { background, overrideMaterial });
}

