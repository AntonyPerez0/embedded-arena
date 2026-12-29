// The bench in 3D. It draws the board layout and the solved currents, and turns what a pointer does into changes of the same layout.
// It keeps no circuit of its own: what it remembers is only where things are on their way to.
import {
  ACESFilmicToneMapping, DirectionalLight, EquirectangularReflectionMapping, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, Plane,
  PlaneGeometry, PMREMGenerator, Quaternion, Raycaster, RepeatWrapping, Scene, Shape, SRGBColorSpace, TextureLoader, TorusGeometry, Vector2, Vector3, WebGLRenderer, CylinderGeometry, type Texture,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import {
  BREADBOARD, BoardError, HOLES, describe, endHole, footprint, holeNear, isPlaced, moveEnd, movePart, turned, type Board, type Hole, type Part, type Wire as WireData, type WireEnd,
} from "../circuit/board.ts";
import { PLUG, STEP, Wire, type Pose, type Solid, type Vec } from "../physics/wire.ts";
import { buildBreadboard } from "./breadboard.ts";
import { click } from "./click.ts";
import { CLEAR_LAYER, measureHeights, onBench, setGlows } from "./light.ts";
import { buildPart, type PartModel } from "./parts.ts";
import { buildCable, buildPico, type PicoModel } from "./pico.ts";
import { mesh, outline, raise } from "./shapes.ts";
import { clouds, draw } from "./textures.ts";
import { buildWire, type WireModel } from "./wires.ts";

const SURFACE = BREADBOARD.height;
const MAT = { width: 380, depth: 262, z: 22, thick: 2 };
/** The LED current, in amps, that is drawn as full brightness. */
const FULL = 0.02;
/** How far above a hole something hovers before it is pushed in, in mm. */
const HOVER = 5;
/** The solid things that never move. */
const PICO_X = HOLES.get("c1")!.x - 1.37;
const FIXED: Solid[] = [
  { kind: "box", center: [0, -50, MAT.z], half: [MAT.width / 2, 50, MAT.depth / 2], turn: 0 },
  { kind: "box", center: [0, -52, 0], half: [900, 50, 600], turn: 0 },
  { kind: "box", center: [0, SURFACE / 2, 0], half: [BREADBOARD.width / 2, SURFACE / 2, BREADBOARD.depth / 2], turn: 0 },
  { kind: "box", center: [PICO_X + 25.5, SURFACE + 2.2, 0], half: [25.5, 2.2, 10.5], turn: 0 },
  { kind: "box", center: [PICO_X + 2, SURFACE + 5, 0], half: [3.6, 1.8, 3.9], turn: 0 },
  { kind: "box", center: [PICO_X - 12, SURFACE + 5, 0], half: [9, 3.7, 5.3], turn: 0 },
];

export type SceneEvents = {
  onBoard: (board: Board) => void;
  onPress: (id: string, down: boolean) => void;
  onSelect: (id: string | null) => void;
  /** Something could not be done, in words. */
  onProblem: (text: string) => void;
};

type PartEntry = { key: string; model: PartModel; holder: Group; legs: { x: number; z: number }[]; target: Vector3; lift: number };
type WireEntry = { wire: Wire; model: WireModel; data: WireData; lift: [number, number] };
type Held =
  | { kind: "part"; id: string; turn: number; holes: Hole[] | null; spot: { x: number; z: number } }
  | { kind: "end"; id: string; end: 0 | 1; hole: Hole | null; spot: { x: number; z: number }; pulled: boolean };
type Hit = { id: string; end?: 0 | 1; plunger?: boolean };

const seedOf = (id: string) => [...id].reduce((sum, letter) => sum * 31 + letter.charCodeAt(0), 7) % 9973;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Fetches what the scene is made of, and opens it in `container`. */
export async function openScene(container: HTMLElement, events: SceneEvents): Promise<BenchScene> {
  const file = (name: string) => `${import.meta.env.BASE_URL}bench/${name}`;
  const texture = (name: string) => new TextureLoader().loadAsync(file(name));
  const [light, wood, woodNormal, woodSurface] = await Promise.all([
    new HDRLoader().loadAsync(file("studio.hdr")), texture("wood_diff.jpg"), texture("wood_nor_gl.jpg"), texture("wood_arm.jpg"), document.fonts.load('600 10px "Inter Variable"', "GP0"),
  ]);
  return new BenchScene(container, events, { light, wood, woodNormal, woodSurface });
}

export class BenchScene {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(26, 1, 8, 4000);
  private readonly controls: OrbitControls;
  private readonly events: SceneEvents;
  private readonly container: HTMLElement;
  private readonly parts = new Map<string, PartEntry>();
  private readonly wires = new Map<string, WireEntry>();
  private readonly pico: PicoModel;
  private readonly rings: Mesh[];
  private readonly tag = document.createElement("div");
  private readonly watcher: ResizeObserver;
  private board: Board = { parts: [], wires: [] };
  private leds: Record<string, number> = {};
  private selected: string | null = null;
  private held: Held | null = null;
  private pressing: string | null = null;
  private down: { x: number; y: number; hit: Hit | null; moved: boolean } | null = null;
  /** The camera's place when it last moved. */
  private readonly seen = { position: new Vector3(), quaternion: new Quaternion() };
  private frame = 0;
  private last = 0;
  private owed = 0;
  /** Something moved, so the shadows have to be drawn again. */
  private moved = true;
  private quality = Math.min(devicePixelRatio, 2);
  private slow = 0;
  private waiting: (() => void)[] = [];

  constructor(container: HTMLElement, events: SceneEvents, files: { light: Texture; wood: Texture; woodNormal: Texture; woodSurface: Texture }) {
    this.events = events;
    this.container = container;
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.canvas = this.renderer.domElement;
    this.canvas.setAttribute("aria-hidden", "true");
    container.append(this.canvas, this.tag);
    this.tag.className = "bench-tag";
    this.tag.hidden = true;

    files.light.mapping = EquirectangularReflectionMapping;
    const generator = new PMREMGenerator(this.renderer);
    this.scene.environment = generator.fromEquirectangular(files.light).texture;
    generator.dispose();
    this.scene.background = files.light;
    this.scene.backgroundBlurriness = 0.7;
    this.scene.backgroundIntensity = 0.5;
    this.scene.environmentIntensity = 0.62;
    this.scene.environmentRotation.y = this.scene.backgroundRotation.y = 2.2;
    const key = new DirectionalLight("#fff1de", 2.5);
    key.position.set(-190, 330, -150);
    key.castShadow = true;
    key.shadow.mapSize.set(4096, 4096);
    Object.assign(key.shadow.camera, { left: -190, right: 190, top: 150, bottom: -190, near: 50, far: 800 });
    key.shadow.radius = 9;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.3;
    const fill = new DirectionalLight("#dfe8ff", 0.35);
    fill.position.set(160, 150, 320);
    this.scene.add(key, fill);

    this.scene.add(buildTable(files), buildMat(), buildBreadboard(), buildCable(PICO_X - 1.3, SURFACE + 3.54 + 1.35));
    this.pico = buildPico();
    const pin1 = HOLES.get("c1")!;
    this.pico.root.position.set(pin1.x, SURFACE, pin1.z);
    this.scene.add(this.pico.root);
    this.rings = Array.from({ length: 4 }, () => {
      const ring = new Mesh(new TorusGeometry(1.15, 0.16, 8, 32).rotateX(Math.PI / 2), new MeshBasicMaterial({ color: "#ffc94d" }));
      ring.layers.set(CLEAR_LAYER);
      ring.visible = false;
      this.scene.add(ring);
      return ring;
    });

    this.camera.layers.enable(CLEAR_LAYER);
    this.controls = new OrbitControls(this.camera, this.canvas);
    Object.assign(this.controls, { enableDamping: !still(), dampingFactor: 0.12, minDistance: 25, maxDistance: 900, maxPolarAngle: 1.45, zoomToCursor: true });
    // At the shortest distance the controls report a change on every call, so look at the camera itself.
    this.controls.addEventListener("change", () => {
      const { position, quaternion } = this.camera;
      if (position.distanceTo(this.seen.position) < 1e-3 && quaternion.angleTo(this.seen.quaternion) < 1e-5) return;
      this.seen.position.copy(position);
      this.seen.quaternion.copy(quaternion);
      this.invalidate();
    });
    this.controls.addEventListener("end", () => this.keepNear());
    this.view([46, 205, 268], [0, 2, 9]);

    this.canvas.addEventListener("pointerdown", this.onDown, { capture: true });
    this.canvas.addEventListener("pointermove", this.onMove);
    this.canvas.addEventListener("pointerup", this.onUp);
    this.canvas.addEventListener("pointercancel", this.onUp);
    this.watcher = new ResizeObserver(() => this.resize());
    this.watcher.observe(container);
    this.resize();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.watcher.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
    this.tag.remove();
  }

  /** Look from one place to another, in millimetres from the middle of the breadboard. */
  view(from: Vec, to: Vec, fieldOfView = 26): void {
    this.camera.position.set(...from);
    this.camera.fov = fieldOfView;
    this.controls.target.set(...to);
    this.controls.update();
    this.fit();
    this.invalidate();
  }

  setBoard(board: Board): void {
    const before = this.board;
    this.board = board;
    for (const [id, entry] of this.parts) {
      if (board.parts.some((part) => part.id === id)) continue;
      this.scene.remove(entry.holder);
      free(entry.holder);
      this.parts.delete(id);
    }
    for (const [id, entry] of this.wires) {
      if (board.wires.some((wire) => wire.id === id)) continue;
      this.scene.remove(entry.model.root);
      free(entry.model.root);
      this.wires.delete(id);
    }
    for (const part of board.parts) if (part.kind !== "pico" && !before.parts.includes(part)) this.placePart(part);
    for (const wire of board.wires) if (!before.wires.includes(wire)) this.placeWire(wire, before.wires.length > 0 || before.parts.length > 0);
    if (this.selected && !this.find(this.selected)) this.select(null);
    for (const { wire } of this.wires.values()) wire.wake();
    this.moved = true;
    this.showLight();
    this.invalidate();
  }

  /** The current through each LED, in amps. */
  setLeds(leds: Record<string, number>): void {
    this.leds = leds;
    this.showLight();
    this.invalidate();
  }

  /** Show a button as pressed or not. */
  setPressed(id: string, down: boolean): void {
    const plunger = this.parts.get(id)?.model.plunger;
    if (!plunger) return;
    plunger.position.y = down ? 2.9 : 3.2;
    click(down ? 3100 : 3900, 0.1);
    this.moved = true;
    this.invalidate();
  }

  select(id: string | null): void {
    if (this.selected === id) return;
    this.selected = id;
    this.events.onSelect(id);
    this.invalidate();
  }

  /** Where something is on the page: a hole by its name, a part or a wire's end ("wire1.0") by its id. */
  locate(name: string): { x: number; y: number } | null {
    const [id, end] = name.split(".");
    const hole = HOLES.get(name);
    const at = new Vector3();
    if (hole) at.set(hole.x, SURFACE, hole.z);
    else if (this.wires.has(id)) {
      const { at: tip, up } = this.wires.get(id)!.wire.pose(end === "1" ? 1 : 0);
      at.set(...tip).addScaledVector(new Vector3(...up), PLUG.length * 0.7);
    } else if (this.parts.has(id)) at.copy(this.middle(this.parts.get(id)!));
    else return null;
    const seen = at.project(this.camera);
    const box = this.canvas.getBoundingClientRect();
    return { x: box.left + ((seen.x + 1) / 2) * box.width, y: box.top + ((1 - seen.y) / 2) * box.height };
  }

  /** Resolves when nothing moves any more and the picture is up to date. */
  settled(): Promise<void> {
    this.invalidate();
    return new Promise((done) => this.waiting.push(done));
  }

  /** Let the wires come to rest at once, without showing the movement. */
  hurry(): void {
    for (const entry of this.parts.values()) entry.lift = 0;
    for (const entry of this.wires.values()) {
      entry.lift = [0, 0];
      this.holdEnds(entry);
    }
    for (let i = 0; i < 4000 && this.stepWires(); i++);
    this.moved = true;
    this.invalidate();
  }

  private find(id: string): Part | WireData | undefined {
    return this.board.parts.find((part) => part.id === id) ?? this.board.wires.find((wire) => wire.id === id);
  }

  // ---------- putting the layout into the scene

  private placePart(part: Part): void {
    if (part.kind === "pico") return;
    const legs = isPlaced(part)
      ? part.at.map((hole) => ({ x: HOLES.get(hole)!.x - HOLES.get(part.at[0])!.x, z: HOLES.get(hole)!.z - HOLES.get(part.at[0])!.z }))
      : footprint(part);
    const { id, at, ...spec } = part;
    const key = JSON.stringify([spec, legs]);
    let entry = this.parts.get(id);
    const isNew = !entry;
    if (entry?.key !== key) {
      const model = buildPart(spec, legs, seedOf(id));
      if (entry) {
        this.scene.remove(entry.holder);
        free(entry.holder);
      }
      const holder = new Group();
      holder.rotation.order = "YXZ";
      holder.add(model.root);
      this.scene.add(holder);
      entry = { key, model, holder, legs, target: entry?.target ?? new Vector3(), lift: entry?.lift ?? 0 };
      this.parts.set(id, entry);
    }
    entry.legs = legs;
    if (isPlaced(part)) {
      const { x, z } = HOLES.get(part.at[0])!;
      entry.target.set(x, SURFACE, z);
      entry.holder.rotation.set(0, 0, 0);
      entry.lift = still() ? 0 : HOVER;
    } else {
      const { x, z, turn } = at as { x: number; z: number; turn: number };
      const lying = part.kind !== "button";
      entry.target.set(x, part.kind === "led" ? 2.95 : lying ? 1.25 : 3.6, z);
      entry.holder.rotation.set(lying ? -Math.PI / 2 : 0, (turn * Math.PI) / 2, 0);
      entry.lift = 0;
    }
    if (isNew) entry.holder.position.copy(entry.target);
    entry.holder.position.y = Math.max(entry.holder.position.y, entry.target.y + entry.lift);
  }

  private poseOf(end: WireEnd, other: WireEnd, id: string, which: number): Pose {
    const hole = endHole(end);
    const place = (e: WireEnd) => ("hole" in e ? HOLES.get(e.hole)! : e);
    if (hole) {
      // Nobody pushes a plug in perfectly straight.
      const seed = seedOf(id) + 5 * which;
      const [a, b] = [Math.sin(seed) * 0.05, Math.cos(seed * 1.7) * 0.05];
      return { at: [place(end).x, SURFACE, place(end).z], up: [a, Math.sqrt(1 - a * a - b * b), b] };
    }
    const [from, to] = [place(end), place(other)];
    const far = Math.hypot(to.x - from.x, to.z - from.z) || 1;
    return { at: [from.x, PLUG.radius, from.z], up: [(to.x - from.x) / far, 0, (to.z - from.z) / far] };
  }

  private placeWire(data: WireData, animate: boolean): void {
    let entry = this.wires.get(data.id);
    const poses = data.ends.map((end, i) => this.poseOf(end, data.ends[1 - i], data.id, i)) as [Pose, Pose];
    const isNear = (i: 0 | 1) => "x" in data.ends[i] || Math.hypot(...entry!.wire.pose(i).at.map((v, c) => v - poses[i].at[c])) < 3 * HOVER;
    if (!entry || entry.data.length !== data.length || !isNear(0) || !isNear(1)) {
      if (entry) {
        this.scene.remove(entry.model.root);
        free(entry.model.root);
      }
      const wire = new Wire(data.length, poses, seedOf(data.id));
      const lift = animate && !still() ? HOVER : 0;
      entry = { wire, model: buildWire(data.color, wire), data, lift: [lift, lift] };
      this.wires.set(data.id, entry);
      this.scene.add(entry.model.root);
    } else entry.lift = entry.lift.map((lift, i) => (JSON.stringify(entry!.data.ends[i]) === JSON.stringify(data.ends[i]) ? lift : still() ? 0 : HOVER)) as [number, number];
    entry.data = data;
    this.holdEnds(entry);
  }

  /** Keep the plugs of a wire where the layout says, or let them lie. */
  private holdEnds(entry: WireEntry): void {
    entry.data.ends.forEach((end, i) => {
      if (this.held?.kind === "end" && this.held.id === entry.data.id && this.held.end === i && this.held.pulled) return;
      if (!("hole" in end)) return entry.wire.hold(i as 0 | 1, null);
      const pose = this.poseOf(end, entry.data.ends[1 - i], entry.data.id, i);
      entry.wire.hold(i as 0 | 1, { ...pose, at: [pose.at[0], pose.at[1] + entry.lift[i], pose.at[2]] }, true);
    });
  }

  private solids(except: string): Solid[] {
    const solids = [...FIXED];
    for (const [id, { legs, target, holder }] of this.parts) {
      const part = this.find(id) as Part | undefined;
      if (!part || (this.held?.kind === "part" && this.held.id === id)) continue;
      const placed = isPlaced(part);
      const { x, z } = target;
      const local = (px: number, py: number, pz: number): Vec => {
        const p = new Vector3(px, py, pz).applyEuler(holder.rotation);
        return [x + p.x, target.y + p.y, z + p.z];
      };
      const far = legs[1];
      if (part.kind === "resistor") solids.push({ kind: "capsule", from: local(0, 1.9, 0), to: local(far.x, 1.9, far.z), radius: 1.2 });
      else if (part.kind === "led") solids.push({ kind: "capsule", from: local(far.x / 2, placed ? 0 : 3, far.z / 2), to: local(far.x / 2, 9.8, far.z / 2), radius: 2.7 });
      else solids.push({ kind: "box", center: local(legs[2].x / 2, 2.4, far.z / 2), half: [3, 2.6, 3], turn: 0 });
    }
    for (const [id, { wire }] of this.wires) {
      if (id === except) continue;
      for (const end of [0, 1] as const) {
        const { at, up } = wire.pose(end);
        solids.push({ kind: "capsule", from: at, to: at.map((v, i) => v + up[i] * PLUG.length) as Vec, radius: PLUG.radius });
      }
    }
    return solids;
  }

  /** Move every wire on by one step. False when all of them are at rest. */
  private stepWires(): boolean {
    let moving = false;
    for (const [id, entry] of this.wires) {
      if (entry.wire.resting) continue;
      moving = true;
      entry.wire.step(this.solids(id));
      if (entry.wire.resting) this.settle(entry);
    }
    return moving;
  }

  /** A loose plug has come to rest: write down where. */
  private settle(entry: WireEntry): void {
    entry.model.update(entry.wire);
    if (this.held) return;
    const ends = entry.data.ends.map((end, i): WireEnd => {
      const [x, , z] = entry.wire.pose(i as 0 | 1).at;
      return "hole" in end || Math.hypot(end.x - x, end.z - z) < 1 ? end : { x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 };
    }) as [WireEnd, WireEnd];
    if (ends.every((end, i) => end === entry.data.ends[i])) return;
    const data = { ...entry.data, ends };
    this.board = { ...this.board, wires: this.board.wires.map((wire) => (wire === entry.data ? data : wire)) };
    entry.data = data;
    this.events.onBoard(this.board);
  }

  private showLight(): void {
    const glows = [];
    for (const [id, { model }] of this.parts) {
      if (!model.lamp) continue;
      model.root.updateWorldMatrix(true, true);
      // The eye's answer to light is not linear: a tenth of the current looks like far more than a tenth of the light.
      model.lamp.show(Math.min(1.6, (this.leds[id] ?? 0) / FULL) ** 0.62);
      glows.push({ at: model.lamp.at.clone().add(new Vector3(0, 1.5, 0)), color: model.lamp.color });
    }
    const onboard = Math.min(1, (this.leds.pico ?? 0) / 0.004) ** 0.62;
    this.pico.lamp.material.emissive.setRGB(0.35 * onboard, 3.4 * onboard, 0.25 * onboard);
    const at = this.pico.lamp.getWorldPosition(new Vector3()).add(new Vector3(0, 1.2, 0));
    glows.push({ at, color: this.pico.lamp.material.emissive.clone().multiplyScalar(4.5) });
    setGlows(glows);
  }

  // ---------- drawing

  invalidate(): void {
    this.frame ||= requestAnimationFrame(this.draw);
  }

  private readonly draw = (now: number): void => {
    this.frame = 0;
    // The first frame after a pause has no frame before it to measure from.
    const interval = this.last ? now - this.last : 1000 / 60;
    const passed = Math.min(0.25, interval / 1000);
    // A machine that cannot keep up gets fewer pixels while things move, and all of them when they stop.
    this.slow = this.slow * 0.9 + (interval > 30 ? 0.1 : 0);
    this.last = now;
    this.controls.update();
    let busy = false;

    const lower = (lift: number) => Math.max(0, lift - passed * 45);
    for (const [id, entry] of this.parts) {
      const carried = this.held?.kind === "part" && this.held.id === id;
      const { holder, target } = entry;
      const from = holder.position.clone();
      if (entry.lift > 0) {
        entry.lift = carried ? entry.lift : lower(entry.lift);
        if (entry.lift === 0) click(1500);
      }
      const goal = target.clone().setY(target.y + entry.lift);
      if (carried) {
        holder.position.lerp(goal, 1 - Math.exp(-passed * 22));
        // It leans back a little against the movement of the hand.
        const lean = (value: number) => Math.max(-0.22, Math.min(0.22, value * 0.03));
        holder.rotation.x = lean(goal.z - holder.position.z);
        holder.rotation.z = lean(holder.position.x - goal.x);
      } else holder.position.copy(goal);
      if (from.distanceTo(holder.position) > 0.005 || entry.lift > 0) busy = this.moved = true;
    }
    for (const entry of this.wires.values()) {
      if (entry.lift[0] + entry.lift[1] <= 0) continue;
      entry.lift = entry.lift.map(lower) as [number, number];
      if (entry.lift[0] + entry.lift[1] === 0) click(1700);
      this.holdEnds(entry);
    }
    this.owed = this.owed + passed;
    let moving = false;
    for (; this.owed >= STEP; this.owed -= STEP) moving = this.stepWires();
    if (moving) {
      busy = this.moved = true;
      for (const { wire, model } of this.wires.values()) if (!wire.resting) model.update(wire);
    }

    const ratio = busy && this.slow > 0.6 ? Math.min(0.5, this.quality) : this.quality;
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    if (this.moved) {
      this.scene.updateMatrixWorld();
      this.showLight();
      measureHeights(this.renderer, this.scene);
      this.renderer.shadowMap.needsUpdate = true;
      this.moved = false;
    }
    this.renderer.render(this.scene, this.camera);
    this.canvas.dataset.frames = String(Number(this.canvas.dataset.frames ?? 0) + 1);
    this.placeTag();
    if (busy) this.invalidate();
    else {
      this.owed = this.last = 0;
      // One more frame after the last movement, with every pixel.
      if (this.renderer.getPixelRatio() !== this.quality) this.invalidate();
      else for (const done of this.waiting.splice(0)) done();
    }
  };

  private resize(): void {
    const { clientWidth, clientHeight } = this.container;
    if (clientWidth === 0 || clientHeight === 0) return;
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.fit();
    this.invalidate();
  }

  /** In a tall window, look with a wider angle so that the breadboard still fits. */
  private fit(): void {
    const { clientWidth, clientHeight } = this.container;
    this.camera.aspect = clientWidth / clientHeight || 1;
    this.camera.zoom = Math.min(1, this.camera.aspect / 1.35);
    this.camera.updateProjectionMatrix();
  }

  /** Do not let the learner lose the bench. */
  private keepNear(): void {
    this.controls.target.clamp(new Vector3(-130, 0, -80), new Vector3(130, 40, 130));
    this.invalidate();
  }

  private middle({ holder, legs, model }: PartEntry): Vector3 {
    const ends = legs.reduce<Vector3>((sum, leg) => sum.add(new Vector3(leg.x, 0, leg.z)), new Vector3()).divideScalar(legs.length);
    return ends.setY(model.plunger ? 5 : 3).applyEuler(holder.rotation).add(holder.position);
  }

  /** The label over what is selected or held. */
  private placeTag(): void {
    const held = this.held;
    const id = held?.id ?? this.selected;
    const item = id && this.find(id);
    this.tag.hidden = !item;
    if (!item || !id) return;
    let text = describe(item);
    if (held?.kind === "part" && held.holes) text = held.holes.join(", ");
    if (held?.kind === "end" && held.hole) text = held.hole;
    this.tag.textContent = text;
    const place = this.locate(held?.kind === "end" ? `${id}.${held.end}` : id)!;
    const box = this.container.getBoundingClientRect();
    this.tag.style.transform = `translate(${Math.round(place.x - box.left)}px, ${Math.round(place.y - box.top - 34)}px) translateX(-50%)`;
  }

  // ---------- the pointer

  private ray(event: { clientX: number; clientY: number }): Raycaster {
    const box = this.canvas.getBoundingClientRect();
    const caster = new Raycaster();
    this.camera.updateMatrixWorld();
    caster.setFromCamera(new Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), this.camera);
    return caster;
  }

  private groundAt(event: PointerEvent): { x: number; z: number } {
    const at = new Vector3();
    const { ray } = this.ray(event);
    if (!ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -SURFACE), at)) return this.held?.spot ?? { x: 0, z: 60 };
    return { x: Math.max(-180, Math.min(180, at.x)), z: Math.max(-95, Math.min(145, at.z)) };
  }

  private pick(event: PointerEvent): Hit | null {
    const caster = this.ray(event);
    // A finger covers more than a mouse pointer does.
    const slack = event.pointerType === "touch" ? 2.5 : 0.8;
    let best: { far: number; hit: Hit } | null = null;
    const offer = (far: number, hit: Hit) => {
      if (!best || far < best.far) best = { far, hit };
    };
    caster.layers.enableAll();
    for (const [id, { holder, model }] of this.parts) {
      const [first] = caster.intersectObject(holder, true).filter(({ object }) => object.type === "Mesh");
      if (!first) continue;
      let inside = first.object.parent;
      while (inside && inside !== model.plunger && inside !== holder) inside = inside.parent;
      offer(first.distance, { id, plunger: !!inside && inside === model.plunger });
    }
    const near = new Vector3();
    for (const [id, { wire }] of this.wires) {
      const count = wire.points.length / 3;
      for (let i = 0; i < count - 1; i++) {
        const isPlug = i === 0 || i === count - 2;
        // Rounding can bring the square of a distance of nothing just below zero.
        const apart = Math.sqrt(Math.max(0, caster.ray.distanceSqToSegment(new Vector3(...wire.point(i)), new Vector3(...wire.point(i + 1)), near)));
        if (apart < (isPlug ? PLUG.radius : 0.7) + slack) offer(caster.ray.origin.distanceTo(near) - 1, { id, end: isPlug ? (i === 0 ? 0 : 1) : undefined });
      }
    }
    return best && (best as { hit: Hit }).hit;
  }

  private readonly onDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !event.isPrimary) return;
    const hit = this.pick(event);
    this.down = { x: event.clientX, y: event.clientY, hit, moved: false };
    this.controls.enabled = !hit;
    if (!hit) return;
    this.canvas.setPointerCapture(event.pointerId);
    if (hit.plunger) {
      this.pressing = hit.id;
      this.events.onPress(hit.id, true);
    }
  };

  private readonly onMove = (event: PointerEvent): void => {
    const { down } = this;
    if (!down) {
      const hit = event.pointerType === "mouse" ? this.pick(event) : null;
      this.canvas.style.cursor = hit?.plunger ? "pointer" : hit ? "grab" : "";
      return;
    }
    if (!down.moved && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 5) return;
    down.moved = true;
    if (!down.hit || this.pressing) return;
    if (!this.held) this.grab(down.hit);
    if (this.held) this.carry(this.groundAt(event));
  };

  private readonly onUp = (event: PointerEvent): void => {
    const { down, held } = this;
    this.down = null;
    this.controls.enabled = true;
    if (this.pressing) {
      this.events.onPress(this.pressing, false);
      this.pressing = null;
    }
    if (held) {
      this.canvas.style.cursor = "grab";
      if (event.type === "pointercancel") this.cancel();
      else this.drop();
    } else if (down && !down.moved) this.select(down.hit?.id ?? null);
  };

  private grab(hit: Hit): void {
    const spot = { x: 0, z: 0 };
    const wire = this.wires.get(hit.id);
    if (wire) {
      if (hit.end === undefined) return;
      this.held = { kind: "end", id: hit.id, end: hit.end, hole: null, spot, pulled: "x" in wire.data.ends[hit.end] };
    } else {
      this.held = { kind: "part", id: hit.id, turn: 0, holes: null, spot };
      const entry = this.parts.get(hit.id)!;
      entry.lift = 0;
      entry.holder.rotation.set(0, 0, 0);
      const part = this.find(hit.id) as Part;
      if (!isPlaced(part) && !Array.isArray(part.at)) this.held.turn = part.at.turn;
    }
    this.select(hit.id);
    this.canvas.style.cursor = "grabbing";
    for (const { wire: other } of this.wires.values()) other.wake();
  }

  /** What is held follows the pointer, and hovers over the holes that it would go into. */
  private carry({ x, z }: { x: number; z: number }): void {
    const held = this.held!;
    held.spot = { x, z };
    const over = Math.abs(x) < BREADBOARD.width / 2 + 3 && Math.abs(z) < BREADBOARD.depth / 2 + 3;
    let targets: Hole[] = [];
    if (held.kind === "end") {
      const { wire, data } = this.wires.get(held.id)!;
      const from = endHole(data.ends[held.end]);
      if (!held.pulled) {
        // The clip in the hole holds on until it is pulled hard enough.
        const { x: hx, z: hz } = HOLES.get(from!)!;
        if (Math.hypot(hx - x, hz - z) < 2.5) return;
        held.pulled = true;
        click(900, 0.08);
      }
      const hole = holeNear(x, z, 1.8);
      held.hole = hole && (hole === from || !this.fault(() => moveEnd(this.board, held.id, held.end, { hole }))) ? hole : null;
      if (held.hole) targets = [held.hole];
      const at = held.hole ? HOLES.get(held.hole)! : { x, z };
      wire.hold(held.end, { at: [at.x, over ? SURFACE + HOVER * 0.7 : 9, at.z], up: [0, 1, 0] });
    } else {
      const entry = this.parts.get(held.id)!;
      const legs = entry.legs.map((leg) => turned(leg, held.turn));
      const [mx, mz] = [legs.reduce((sum, leg) => sum + leg.x, 0) / legs.length, legs.reduce((sum, leg) => sum + leg.z, 0) / legs.length];
      const holes = legs.map((leg) => holeNear(x - mx + leg.x, z - mz + leg.z, 1.8));
      held.holes = holes.every((hole) => hole !== null) && !this.fault(() => movePart(this.board, held.id, holes)) ? holes : null;
      if (held.holes) targets = held.holes;
      const first = held.holes ? HOLES.get(held.holes[0])! : { x: x - mx, z: z - mz };
      entry.target.set(first.x, over ? SURFACE + HOVER : 12, first.z);
      entry.holder.rotation.y = (held.turn * Math.PI) / 2;
    }
    this.rings.forEach((ring, i) => {
      ring.visible = i < targets.length;
      if (ring.visible) ring.position.set(HOLES.get(targets[i])!.x, SURFACE + 0.12, HOLES.get(targets[i])!.z);
    });
    this.invalidate();
  }

  private fault(change: () => Board): string | null {
    try {
      change();
      return null;
    } catch (error) {
      if (error instanceof BoardError) return error.message;
      throw error;
    }
  }

  private drop(): void {
    const held = this.held!;
    const { x, z } = held.spot;
    const overBoard = Math.abs(x) < BREADBOARD.width / 2 && Math.abs(z) < BREADBOARD.depth / 2;
    const problem = "That does not fit there. Let go when gold rings show the holes it will go into.";
    this.release();
    if (held.kind === "end") {
      const to: WireEnd | null = held.hole ? { hole: held.hole } : overBoard ? null : { x, z };
      if (!held.pulled) return;
      if (!to) {
        this.events.onProblem(problem);
        return this.putBack();
      }
      const text = this.fault(() => moveEnd(this.board, held.id, held.end, to));
      if (text) {
        this.events.onProblem(text);
        return this.putBack();
      }
      this.change(moveEnd(this.board, held.id, held.end, to));
    } else if (held.holes || !overBoard) {
      const legs = this.parts.get(held.id)!.legs;
      const middle = turned({ x: legs[legs.length - 1].x / 2, z: legs[legs.length - 1].z / 2 }, held.turn);
      this.change(movePart(this.board, held.id, held.holes ?? { x: x - middle.x, z: Math.max(z, z > 0 ? 40 : -300), turn: held.turn }));
    } else {
      this.events.onProblem(problem);
      this.putBack();
    }
  }

  private change(board: Board): void {
    this.setBoard(board);
    this.events.onBoard(board);
  }

  /** Turn what is held by a quarter turn. False when nothing is held. */
  turnHeld(): boolean {
    if (this.held?.kind !== "part") return false;
    this.held.turn = (this.held.turn + 1) % 4;
    this.carry(this.held.spot);
    return true;
  }

  /** Put down what is held where it came from. False when nothing is held. */
  cancel(): boolean {
    if (!this.held) return false;
    this.release();
    this.putBack();
    return true;
  }

  private release(): void {
    this.held = null;
    for (const ring of this.rings) ring.visible = false;
    this.invalidate();
  }

  private putBack(): void {
    for (const part of this.board.parts) this.placePart(part);
    for (const entry of this.wires.values()) {
      this.holdEnds(entry);
      entry.wire.wake();
    }
    this.moved = true;
    this.invalidate();
  }
}

function free(root: Group): void {
  root.traverse((object) => {
    if (object instanceof Mesh) object.geometry.dispose();
  });
}

function buildTable({ wood, woodNormal, woodSurface }: { wood: Texture; woodNormal: Texture; woodSurface: Texture }): Mesh {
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

/** A blue rubber mat with a fine grain, a black layer below it, and the stud that connects it to earth. */
function buildMat(): Group {
  const mat = new Group();
  const grain = clouds(512, 128, 150, 2, 128);
  const wear = clouds(512, 226, 60, 9, 5);
  grain.repeat.set(1 / 24, 1 / 24);
  wear.repeat.set(1 / 300, 1 / 300);
  const color = draw(512, 512, (g) => {
    g.drawImage(clouds(512, 128, 70, 4, 6).image as HTMLCanvasElement, 0, 0);
    g.globalCompositeOperation = "multiply";
    g.fillStyle = "#6f8aa6";
    g.fillRect(0, 0, 512, 512);
    g.globalCompositeOperation = "source-over";
    g.fillStyle = "rgba(58, 84, 112, 0.9)";
    g.fillRect(0, 0, 512, 512);
  });
  color.wrapS = color.wrapT = RepeatWrapping;
  color.repeat.set(1 / 260, 1 / 260);
  const rubber = onBench(new MeshStandardMaterial({ map: color, roughnessMap: wear, roughness: 0.92, bumpMap: grain, bumpScale: 0.35 }));
  const shape = () => outline(new Shape(), 0, 0, MAT.width, MAT.depth, 7);
  mat.add(mesh(raise(shape(), 1.3, 0.25, 10), rubber, 0, -1.3));
  mat.add(mesh(raise(shape(), 0.8, 0.1, 10), onBench(new MeshStandardMaterial({ color: "#131314", roughness: 0.8 })), 0, -MAT.thick));
  const steel = onBench(new MeshStandardMaterial({ color: "#c9c9c6", metalness: 1, roughness: 0.28 }));
  mat.add(mesh(new CylinderGeometry(5.6, 6, 0.9, 40), steel, MAT.width / 2 - 17, 0.4, MAT.depth / 2 - 17));
  mat.add(mesh(new CylinderGeometry(1.9, 2.2, 2.6, 28), steel, MAT.width / 2 - 17, 1.9, MAT.depth / 2 - 17));
  mat.position.z = MAT.z;
  return mat;
}

