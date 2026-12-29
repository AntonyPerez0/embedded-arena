// What the bench stands on and the light that falls on it.
import {
  CylinderGeometry, DirectionalLight, EquirectangularReflectionMapping, Group, MeshStandardMaterial, PlaneGeometry, PMREMGenerator, RepeatWrapping, Shape, SpotLight, SRGBColorSpace,
  type Mesh, type Scene, type Texture, type WebGLRenderer,
} from "three";
import { onBench } from "./light.ts";
import { mesh, outline, printOnto, raise } from "./shapes.ts";
import { clouds, draw, randomFrom, speckle } from "./textures.ts";

export const MAT = { width: 380, depth: 262, z: 22, thick: 2 };

/** Where the key light stands: a window to the left, a little in front of the bench. */
export const KEY = [-250, 330, 70] as const;

/** What the window's light looks like on the bench: a broad pool that fades to its sides, with the faint soft bars of the frame. */
function windowLight(): Texture {
  return draw(512, 512, (g) => {
    g.fillStyle = "#5b5650";
    g.fillRect(0, 0, 512, 512);
    g.filter = "blur(34px)";
    g.fillStyle = "#ffffff";
    for (const [x, y] of [[96, 70], [262, 70], [96, 250], [262, 250]]) g.fillRect(x, y, 152, 166);
    g.filter = "blur(60px)";
    g.globalAlpha = 0.6;
    g.fillRect(130, 110, 250, 270);
  });
}

/** The studio's light all round, a window as the key light with soft shadows, and a weak fill. */
export function lightStudio(renderer: WebGLRenderer, scene: Scene, light: Texture): void {
  light.mapping = EquirectangularReflectionMapping;
  const generator = new PMREMGenerator(renderer);
  scene.environment = generator.fromEquirectangular(light).texture;
  generator.dispose();
  scene.background = light;
  scene.backgroundBlurriness = 0.7;
  scene.backgroundIntensity = 0.5;
  scene.environmentIntensity = 0.6;
  scene.environmentRotation.y = scene.backgroundRotation.y = 1.3;
  const key = new SpotLight("#fff0dc", 3.3, 0, 0.62, 0.9, 0);
  key.position.set(...KEY);
  key.target.position.set(0, 0, 18);
  key.map = windowLight();
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.camera.near = 150;
  key.shadow.camera.far = 900;
  key.shadow.radius = 7;
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.25;
  const fill = new DirectionalLight("#dfe8ff", 0.4);
  fill.position.set(190, 170, 300);
  scene.add(key, key.target, fill);
}

export function buildTable({ wood, woodNormal, woodSurface }: { wood: Texture; woodNormal: Texture; woodSurface: Texture }): Mesh {
  wood.colorSpace = SRGBColorSpace;
  for (const texture of [wood, woodNormal, woodSurface]) {
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.repeat.set(3.2, 2.2);
    texture.anisotropy = 8;
  }
  const table = mesh(new PlaneGeometry(1800, 1200), onBench(new MeshStandardMaterial({ map: wood, color: "#b5a394", normalMap: woodNormal, roughnessMap: woodSurface, roughness: 0.95 })), 0, -MAT.thick);
  table.rotation.x = -Math.PI / 2;
  return table;
}

/** The mat's face: one even blue, rubbed a little paler where work is done, with a printed line round it. */
function matPrint(): Texture {
  const scale = 2048 / MAT.width;
  return draw(2048, Math.round(MAT.depth * scale), (g) => {
    g.fillStyle = "#2c445e";
    g.fillRect(0, 0, 2048, 2048);
    g.setTransform(scale, 0, 0, scale, 0, 0);
    const random = randomFrom(12);
    for (let i = 0; i < 7; i++) {
      const [x, z, r] = [60 + random() * 260, 40 + random() * 190, 40 + random() * 60];
      const fade = g.createRadialGradient(x, z, 0, x, z, r);
      fade.addColorStop(0, "rgba(150,170,190,0.05)");
      fade.addColorStop(1, "rgba(150,170,190,0)");
      g.fillStyle = fade;
      g.fillRect(0, 0, 400, 300);
    }
    g.lineCap = "round";
    for (let i = 0; i < 110; i++) {
      const [x, z, turn, long] = [random() * 380, random() * 262, random() * 6.3, 2 + random() ** 3 * 34];
      g.strokeStyle = `rgba(${random() < 0.7 ? "190,205,220" : "20,30,42"},${0.03 + random() * 0.09})`;
      g.lineWidth = 0.12 + random() * 0.3;
      g.beginPath();
      g.moveTo(x, z);
      g.quadraticCurveTo(x + Math.cos(turn) * long * 0.5 + random() * 2, z + Math.sin(turn) * long * 0.5, x + Math.cos(turn) * long, z + Math.sin(turn) * long);
      g.stroke();
    }
    g.strokeStyle = g.fillStyle = "rgba(196,210,224,0.62)";
    g.lineWidth = 0.55;
    g.beginPath();
    g.roundRect(8, 8, MAT.width - 16, MAT.depth - 16, 4);
    g.stroke();
    // The sign for a common ground, beside its stud.
    const [x, z] = [MAT.width - 36, MAT.depth - 20];
    g.lineWidth = 0.7;
    g.beginPath();
    g.moveTo(x, z - 4);
    g.lineTo(x, z);
    for (const [w, y] of [[4, 0], [2.6, 1.5], [1.2, 3]]) {
      g.moveTo(x - w, z + y);
      g.lineTo(x + w, z + y);
    }
    g.stroke();
  });
}

/** A mat of blue rubber with a fine pebbled face, a black layer below it, and the stud that connects it to earth. */
export function buildMat(): Group {
  const mat = new Group();
  const pebble = speckle().clone();
  pebble.repeat.set(MAT.width / 26, MAT.depth / 26);
  const wear = clouds(512, 222, 12, 9, 6);
  wear.repeat.set(1.3, 0.9);
  const rubber = onBench(new MeshStandardMaterial({ map: matPrint(), roughnessMap: wear, roughness: 1, bumpMap: pebble, bumpScale: 0.7 }));
  const shape = () => outline(new Shape(), 0, 0, MAT.width, MAT.depth, 7);
  mat.add(mesh(printOnto(raise(shape(), 1.4, 0.55, 10), -MAT.width / 2, -MAT.depth / 2, MAT.width, MAT.depth), rubber, 0, -1.4));
  mat.add(mesh(raise(shape(), 0.7, 0.1, 10), onBench(new MeshStandardMaterial({ color: "#131314", roughness: 0.85 })), 0, -MAT.thick));
  const steel = onBench(new MeshStandardMaterial({ color: "#c9c9c6", metalness: 1, roughness: 0.28 }));
  mat.add(mesh(new CylinderGeometry(5.6, 6, 0.9, 40), steel, MAT.width / 2 - 20, 0.4, MAT.depth / 2 - 20));
  mat.add(mesh(new CylinderGeometry(1.9, 2.2, 2.6, 28), steel, MAT.width / 2 - 20, 1.9, MAT.depth / 2 - 20));
  mat.position.z = MAT.z;
  return mat;
}
