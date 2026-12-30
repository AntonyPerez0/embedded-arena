// The bench in 3D. It draws the board layout and the solved currents, and turns what a pointer does into changes of the same layout.
// It keeps no circuit of its own: what it remembers is only where things are on their way to.
import {
  ACESFilmicToneMapping, Group, Mesh, MeshBasicMaterial, PCFShadowMap, PerspectiveCamera, Plane, Quaternion, Raycaster, Scene, TextureLoader, TorusGeometry, Vector2, Vector3, WebGLRenderer, type Texture,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import {
  BREADBOARD, BoardError, CATALOG, HOLES, LEADS, adjust, bodySpot, describe, describePoint, emptyBoard, endHole, footprint, holeNear, isPlaced, moveEnd, moveLead, movePart, taken, turned,
  type Board, type Hole, type Kind, type Lead, type Part, type Point, type Wire as WireData, type WireEnd,
} from "../circuit/board.ts";
import type { Readings } from "../emulator/simulation.ts";
import { TIP, inReach, leanClear, solidsOf } from "../physics/probe.ts";
import { PLUG, STEP, Wire, type Pose, type Solid, type Tip, type Vec } from "../physics/wire.ts";
import { buildBreadboard } from "./breadboard.ts";
import { click } from "./click.ts";
import { Lens, samplesForLens } from "./lens.ts";
import { CLEAR_LAYER, measureHeights, setGlows } from "./light.ts";
import { buildBoot, buildLogic, buildMeter, buildScope, buildSupply, buildTip, type InstrumentModel } from "./instruments.ts";
import { buildPart, type PartModel } from "./parts.ts";
import { canSize } from "./parts/passives.ts";
import { buildCable, buildPico, type PicoModel } from "./pico.ts";
import { Smoke } from "./smoke.ts";
import { MAT, buildMat, buildTable, lightStudio } from "./studio.ts";
import { buildWire, type WireModel } from "./wires.ts";

const SURFACE = BREADBOARD.height;
/** The LED current, in amps, that is drawn as full brightness. */
const FULL = 0.02;
/** How far a plug moves in its hole before the clip lets go, in mm: of the hand, and of the plug itself. */
const TUG = { hand: 2.5, plug: 0.9 };
/** How long a finger rests on a sensor before that counts as touching it rather than picking it up, in ms. */
const REST = 250;
/** How far the hand moves for the whole travel of a knob, in pixels, and what the travel is. */
const KNOB = { pixels: 170, turn: (270 * Math.PI) / 180 };
/** What a motor or servo and what an instrument stands on. */
const TETHERED: Partial<Record<Kind, string[]>> = { motor: ["#b81d18", "#1b1b1c"], servo: ["#5d3420", "#b81d18", "#dc5f12"] };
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

type PartEntry = { key: string; model: PartModel; holder: Group; legs: { x: number; z: number }[]; target: Vector3; lift: number; yaw: number; broken: boolean; flash: number };
type WireEntry = { wire: Wire; model: WireModel; data: WireData; lift: [number, number] };
/** A lead that belongs to a part or an instrument: from its plug or probe to where it leaves the body. Both ends are always held. */
type Cord = { wire: Wire; model: WireModel; owner: string; poses: [Pose, Pose] };
/** An instrument with its place on the bench, the direction in which leads leave it, and the solid boxes that it is made of. */
type Instrument = { model: InstrumentModel<never>; out: Vec; tip: keyof typeof TIP; leads: Lead[]; solid: Solid };
type Held =
  | { kind: "part"; id: string; turn: number; holes: Hole[] | null; spot: { x: number; z: number } }
  | { kind: "end"; id: string; end: 0 | 1; hole: Hole | null; spot: { x: number; z: number }; pulled: boolean }
  | { kind: "lead"; id: Lead; point: Point | null; spot: { x: number; z: number } };
type Hit = { id: string; end?: 0 | 1; plunger?: boolean; knob?: boolean; lead?: Lead };

const seedOf = (id: string) => [...id].reduce((sum, letter) => sum * 31 + letter.charCodeAt(0), 7) % 9973;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const LEAD_COLOR = (lead: Lead) => ({
  "meter.red": "#b01a16", "meter.black": "#1a1a1b", "supply.plus": "#b01a16", "supply.minus": "#1a1a1b", "scope.1": "#2a2a2c", "scope.2": "#2a2a2c", "scope.ground": "#1a1a1b", "logic.ground": "#1a1a1b",
}[lead as string] ?? ["#1b1b1c", "#5d3420", "#b81d18", "#dc5f12", "#e5b80f", "#23833a", "#1c51a6", "#643a93"][Number(lead.split(".")[1])]);
const TIP_COLOR = (lead: Lead) => (lead === "scope.1" ? "#e0b81c" : lead === "scope.2" ? "#2c9fc4" : LEAD_COLOR(lead));

/** The solid boxes of parts, in mm from the first leg as they stand on the board: the middle, then half the size. */
const BOXES: Partial<Record<Kind, [Vec, Vec]>> = {
  button: [[2.54, 2.4, -3.81], [3, 2.6, 3]],
  pot: [[2.54, 9.5, -7], [6, 9.5, 6]],
  npn: [[2.54, 6.7, -0.6], [2.3, 2.4, 1.8]],
  mosfet: [[2.54, 11.6, -0.4], [5.1, 7.7, 2.9]],
  motor: [[1.7, 7.6, 0], [16.7, 7.6, 10]],
  servo: [[0, 14, 0], [16.2, 14, 6.1]],
  piezo: [[3.81, 4.3, 0], [5.4, 4.3, 5.4]],
  oled: [[3.81, 3.9, 12.1], [13.5, 1.5, 13.5]],
  thermometer: [[3.81, 3.5, 5], [6.4, 1, 6.4]],
  accelerometer: [[8.89, 3.6, 6.2], [10.2, 1.1, 7.6]],
  digit: [[5.08, 4.1, -7.62], [6.3, 4.1, 9.5]],
};
/** Parts between two bent legs: where their body starts over the board, how high it reaches, and how thick it is. */
const STANDING: Partial<Record<Kind, { low: number; high: number; radius: number }>> = {
  led: { low: 3.6, high: 9.8, radius: 2.7 }, rgb: { low: 4.2, high: 10.4, radius: 2.7 }, ldr: { low: 3, high: 5.5, radius: 2.4 }, ntc: { low: 3, high: 8.6, radius: 1.4 }, ceramic: { low: 2, high: 6, radius: 1.8 }, electrolytic: { low: 0, high: 9, radius: 3.2 },
};
/** How a part lies on the mat: how high its first leg is, and whether it lies on its back. */
const LYING: Partial<Record<Kind, { high: number; flat: boolean }>> = {
  resistor: { high: 1.25, flat: true }, diode: { high: 1.35, flat: true }, led: { high: 2.95, flat: true }, rgb: { high: 2.95, flat: true }, ldr: { high: 2.15, flat: true }, ntc: { high: 1.35, flat: true }, ceramic: { high: 1.35, flat: true },
  electrolytic: { high: 3.2, flat: true }, npn: { high: 2.4, flat: true }, mosfet: { high: 3.3, flat: true }, piezo: { high: 6.05, flat: true }, pot: { high: 13.1, flat: true }, motor: { high: 0, flat: false }, servo: { high: 0, flat: false }, button: { high: 3.6, flat: false },
};
const STANDS = { high: 6, flat: false };
/** What a finger can do something to, other than pick it up. */
const SENSES: Kind[] = ["ldr", "ntc", "thermometer", "accelerometer", "motor"];
/** Where a lead leaves a body: no plug there, only the first straight bit of it. */
const ROOT: Tip = { length: 3, radius: 0.8 };
/** The plug at an instrument's end of a lead, from the jack to where the cable leaves it. */
const BOOT: Tip = { length: 18, radius: 3 };
/** A plug's housing is square, so this is between half its side and half its diagonal. */
const plugSolid = ({ at, up }: Pose): Solid => ({ kind: "capsule", from: at, to: at.map((v, i) => v + up[i] * PLUG.length) as Vec, radius: 1.5 });
/** Where the probes of an instrument lie while they touch nothing, as x and z, and which way their leads point. */
const PARKED = {
  meter: (i: number): [number, number] => [38 + 6 * i, 78 + 13 * i],
  scope: (i: number): [number, number] => [-60 + 24 * i, -88],
  supply: (i: number): [number, number] => [92 + 16 * i, -88],
  logic: (i: number): [number, number] => [-90, 60 + 6 * i],
};
const PARKED_WAY: Record<keyof typeof PARKED, Vec> = { meter: [0.98, 0, -0.2], scope: [-0.1, 0, -0.99], supply: [0.1, 0, -0.99], logic: [-1, 0, 0] };

/** Fetches what the scene is made of, for `new BenchScene`. */
export async function loadSceneFiles() {
  const file = (name: string) => `${import.meta.env.BASE_URL}bench/${name}`;
  const texture = (name: string) => new TextureLoader().loadAsync(file(name));
  const [light, wood, woodNormal, woodSurface] = await Promise.all([
    new HDRLoader().loadAsync(file("studio.hdr")), texture("wood_diff.jpg"), texture("wood_nor_gl.jpg"), texture("wood_arm.jpg"), document.fonts.load('600 10px "Inter Variable"', "GP0"),
  ]);
  return { light, wood, woodNormal, woodSurface };
}

export class BenchScene {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  /** Missing on a machine that cannot draw into the lens's picture. The scene then goes straight to the canvas. */
  private readonly lens: Lens | null;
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
  private board: Board = { ...emptyBoard(), parts: [] };
  private readings: Pick<Readings, "leds" | "values" | "meter" | "supply"> = { leds: {}, values: {}, meter: null, supply: null };
  private readonly screens = new Map<string, Uint8Array | null>();
  private readonly cords = new Map<string, Cord>();
  /** How each touching lead leans, and what that was worked out from. */
  private readonly leans = new Map<Lead, { from: string; up: Vec }>();
  private readonly instruments: Record<"meter" | "scope" | "logic" | "supply", Instrument>;
  private readonly smokes: Smoke[] = [];
  private finger: ReturnType<typeof setTimeout> | undefined;
  private turning: { id: string; x: number; from: number } | null = null;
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
    const samples = samplesForLens();
    this.lens = samples > 0 ? new Lens(samples) : null;
    this.renderer = new WebGLRenderer({ antialias: !this.lens, powerPreference: "high-performance" });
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

    lightStudio(this.scene, files.light, !this.lens);
    this.scene.add(buildTable(files), buildMat(), buildBreadboard(), buildCable(PICO_X - 1.3, SURFACE + 3.54 + 1.35));
    this.pico = buildPico();
    const pin1 = HOLES.get("c1")!;
    this.pico.root.position.set(pin1.x, SURFACE, pin1.z);
    this.scene.add(this.pico.root);
    this.rings = Array.from({ length: 10 }, () => {
      const ring = new Mesh(new TorusGeometry(1.15, 0.16, 8, 32).rotateX(Math.PI / 2), new MeshBasicMaterial({ color: "#ffc94d" }));
      ring.layers.set(CLEAR_LAYER);
      ring.visible = false;
      this.scene.add(ring);
      return ring;
    });

    const stand = <S>(model: InstrumentModel<S>, [x, y, z]: Vec, turn: number, half: Vec, out: Vec, tip: keyof typeof TIP, leads: Lead[]): Instrument => {
      model.root.position.set(x, y, z);
      model.root.rotation.y = turn;
      model.root.visible = false;
      this.scene.add(model.root);
      return { model: model as InstrumentModel<never>, out, tip, leads, solid: { kind: "box", center: [x, y + half[1], z], half, turn } };
    };
    const starting = (name: string) => LEADS.filter((lead) => lead.startsWith(name));
    this.instruments = {
      meter: stand(buildMeter(), [143, 0, 42], -0.1, [38, 17, 76], [0, 1, 0], "probe", starting("meter")),
      scope: stand(buildScope(), [-85, -MAT.thick, -205], 0.14, [155, 76, 55], [0, 0, 1], "clip", starting("scope")),
      supply: stand(buildSupply(), [145, -MAT.thick, -215], -0.16, [65, 80, 100], [0, 0, 1], "clip", starting("supply")),
      logic: stand(buildLogic(), [-128, 0, 62], 0.25, [28, 7, 14], [0, 0, 1], "hook", starting("logic")),
    };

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
    this.canvas.addEventListener("webglcontextrestored", this.onRestored);
    this.watcher = new ResizeObserver(() => this.resize());
    this.watcher.observe(container);
    this.resize();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
    this.watcher.disconnect();
    this.controls.dispose();
    this.lens?.dispose();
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
    this.placeCords();
    this.wakeAll();
    this.moved = true;
    this.showReadings();
  }

  /** What the simulation measured: light, movement and what the instruments show. */
  setReadings(readings: BenchScene["readings"]): void {
    this.readings = readings;
    this.showReadings();
  }

  /** What a display shows, or null when it is dark. */
  setScreen(id: string, pixels: Uint8Array | null): void {
    this.screens.set(id, pixels);
    this.parts.get(id)?.model.screen?.(pixels);
    this.invalidate();
  }

  /** What the scope's screen shows. */
  setScope(canvas: HTMLCanvasElement): void {
    (this.instruments.scope.model as InstrumentModel<HTMLCanvasElement | null>).show(canvas);
    this.invalidate();
  }

  /** Put these instruments on the bench, and take the others away. */
  showInstruments(names: string[]): void {
    for (const [name, { model }] of Object.entries(this.instruments)) model.root.visible = names.includes(name);
    this.placeCords();
    this.wakeAll();
    this.moved = true;
    this.showReadings();
  }

  private showReadings(): void {
    const { values, meter, supply } = this.readings;
    for (const [id, { model }] of this.parts) {
      const part = this.find(id);
      if (!part || !("kind" in part) || !model.rotor) continue;
      if (part.kind === "servo") model.rotor.rotation.y = (((values[id] ?? 90) - 90) * Math.PI) / 180;
      if (part.kind === "pot") model.rotor.rotation.y = (0.5 - part.set) * KNOB.turn;
      this.moved = true;
    }
    (this.instruments.meter.model as ReturnType<typeof buildMeter>).show({ mode: this.board.meter, text: meter?.text ?? (this.board.meter === "off" ? "" : "----"), unit: meter?.unit ?? "" });
    const { supply: set } = this.board;
    (this.instruments.supply.model as ReturnType<typeof buildSupply>).show({ volts: supply?.volts ?? set.volts, amps: supply?.amps ?? set.amps, on: set.on, limited: supply?.limited ?? false });
    (this.instruments.logic.model as ReturnType<typeof buildLogic>).show({ on: true });
    this.showLight();
    this.invalidate();
  }

  private wakeAll(): void {
    for (const { wire } of [...this.wires.values(), ...this.cords.values()]) wire.wake();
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

  /** Where something is on the page: a hole by its name, a part, its knob ("pot1.knob"), a wire's end ("wire1.0") or an instrument's lead ("meter.red") by its id. */
  locate(name: string): { x: number; y: number } | null {
    const [id, end] = name.split(".");
    const hole = HOLES.get(name);
    const at = new Vector3();
    if (hole) at.set(hole.x, SURFACE, hole.z);
    else if (this.cords.has(name)) {
      const { at: tip, up } = this.cords.get(name)!.wire.pose(0);
      at.set(...tip).addScaledVector(new Vector3(...up), 20);
    } else if (this.wires.has(id)) {
      const { at: tip, up } = this.wires.get(id)!.wire.pose(end === "1" ? 1 : 0);
      at.set(...tip).addScaledVector(new Vector3(...up), PLUG.length * 0.7);
    } else if (end === "knob" && this.parts.get(id)?.model.rotor) this.parts.get(id)!.model.rotor!.getWorldPosition(at);
    else if (this.parts.has(id)) at.copy(this.middle(this.parts.get(id)!));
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
    for (const { wire, model } of [...this.wires.values(), ...this.cords.values()]) model.update(wire);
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
    const { id, at, broken, dead: _, ...spec } = part;
    const isBroken = broken !== undefined;
    // Where a knob stands does not change what is built.
    const key = JSON.stringify([{ ...spec, set: 0, tilt: 0 }, legs]);
    let entry = this.parts.get(id);
    const isNew = !entry;
    if (entry?.key !== key || (entry.broken && !isBroken)) {
      const model = buildPart(spec, legs, seedOf(id));
      if (entry) {
        this.scene.remove(entry.holder);
        free(entry.holder);
      }
      const holder = new Group();
      holder.rotation.order = "YXZ";
      holder.add(model.root);
      this.scene.add(holder);
      entry = { key, model, holder, legs, target: entry?.target ?? new Vector3(), lift: entry?.lift ?? 0, yaw: entry?.yaw ?? 0, broken: false, flash: 0 };
      this.parts.set(id, entry);
      if (this.screens.has(id)) model.screen?.(this.screens.get(id)!);
    }
    if (isBroken && !entry.broken) this.burn(entry, isNew);
    if (part.kind === "accelerometer" && entry.model.leaning) entry.model.leaning.rotation.set((part.tilt[1] * Math.PI) / 180, 0, (-part.tilt[0] * Math.PI) / 180);
    entry.legs = legs;
    const before = entry.target.clone();
    if (isPlaced(part) && !(part.kind in TETHERED)) {
      const { x, z } = HOLES.get(part.at[0])!;
      entry.target.set(x, SURFACE, z);
      entry.holder.rotation.set(0, 0, 0);
      entry.yaw = 0;
      if (isNew || before.distanceTo(entry.target) > 0.01) entry.lift = still() ? 0 : HOVER;
    } else {
      const { x, z, turn } = isPlaced(part) ? bodySpot(this.board, id) : (at as { x: number; z: number; turn: number });
      const { flat, ...lies } = LYING[part.kind] ?? STANDS;
      const high = part.kind === "electrolytic" ? canSize(part.farads)[0] / 2 + 0.05 : lies.high;
      entry.target.set(x, high, z);
      entry.yaw = (turn * Math.PI) / 2;
      entry.holder.rotation.set(flat ? -Math.PI / 2 : 0, entry.yaw, 0);
      entry.lift = 0;
    }
    if (isNew) entry.holder.position.copy(entry.target);
    entry.holder.position.y = Math.max(entry.holder.position.y, entry.target.y + entry.lift);
  }

  /** A flash, a wisp of smoke, and the burnt look. A part that was already broken when the page opened has only the last. */
  private burn(entry: PartEntry, isOld: boolean): void {
    entry.broken = true;
    if (isOld || still()) return entry.model.burn?.();
    entry.flash = 0.16;
    entry.holder.updateWorldMatrix(true, true);
    const smoke = new Smoke(this.middle(entry).add(new Vector3(0, 4, 0)), this.smokes.length + 1);
    this.smokes.push(smoke);
    this.scene.add(smoke.root);
  }

  // ---------- leads of motors, servos and instruments

  /** Where the metal of a point is, and which way a probe on it stands. */
  private metalAt(point: Point, which: number): Pose {
    // Probes lean apart, towards the learner, so that several find room side by side.
    const lean = new Vector3(0.24 * Math.sin(which * 2.4), 1, 0.3 + 0.22 * (which % 3)).normalize();
    const hole = HOLES.get(point);
    if (hole) return { at: [hole.x, SURFACE + (taken(this.board).has(point) ? 1.4 : 0.2), hole.z + 0.4], up: lean.toArray() };
    const [id, leg] = point.split(".");
    const part = this.find(id) as Part;
    const i = Number(leg);
    if (isPlaced(part)) {
      const { x, z } = HOLES.get(part.at[i])!;
      return { at: [x, SURFACE + (part.kind === "pico" ? 4.4 : 1.4), z + 0.4], up: lean.toArray() };
    }
    const entry = this.parts.get(id)!;
    const cord = this.cords.get(point);
    if (cord) return { at: cord.poses[0].at, up: lean.toArray() };
    const at = new Vector3(entry.legs[i].x, -2.5, entry.legs[i].z).applyEuler(entry.holder.rotation).add(entry.target);
    return { at: at.toArray(), up: lean.toArray() };
  }

  /** The metal that a probe held here would touch. */
  private metalNear(x: number, z: number): Point | null {
    for (const part of this.board.parts) {
      if (isPlaced(part) || part.kind === "pico") continue;
      const near = CATALOG[part.kind].legs.findIndex((_, i) => {
        const { at } = this.metalAt(`${part.id}.${i}`, 0);
        return Math.hypot(at[0] - x, at[2] - z) < 3;
      });
      if (near >= 0) return `${part.id}.${near}`;
    }
    const hole = holeNear(x, z, 1.8);
    const part = hole && this.board.parts.filter(isPlaced).find(({ id }) => id === taken(this.board).get(hole));
    if (!part) return hole;
    // Below a part's body there is nothing to touch but its legs.
    return part.at.includes(hole) ? `${part.id}.${part.at.indexOf(hole)}` : null;
  }

  /** Lay every lead between its body and what it is connected to. */
  private placeCords(): void {
    const wanted = new Map<string, { owner: string; color: string; poses: [Pose, Pose]; tip: keyof typeof TIP | null; tipColor: string }>();
    for (const part of this.board.parts) {
      const colors = TETHERED[part.kind];
      const entry = this.parts.get(part.id);
      if (!colors || !entry) continue;
      entry.holder.updateWorldMatrix(true, true);
      colors.forEach((color, i) => {
        const anchor = entry.model.root.localToWorld((entry.model.anchors?.[i] ?? new Vector3()).clone());
        const from = anchor.clone().sub(entry.target).setY(0).normalize();
        const out: Pose = { at: anchor.toArray(), up: [from.x * 0.9, 0.43, from.z * 0.9] };
        const held = this.held?.kind === "part" && this.held.id === part.id ? this.held : null;
        const holes = held ? held.holes : isPlaced(part) ? part.at : null;
        const seed = seedOf(part.id) + i;
        const plug: Pose = holes
          ? { at: [HOLES.get(holes[i])!.x, SURFACE + (held ? HOVER * 0.7 : 0), HOLES.get(holes[i])!.z], up: [Math.sin(seed) * 0.04, 1, Math.cos(seed) * 0.04] }
          : { at: [anchor.x + from.x * 34 + i * 1.5, held ? anchor.y : PLUG.radius, anchor.z + from.z * 34 + (i - 0.5) * 5], up: [-from.x, 0, -from.z] };
        wanted.set(`${part.id}.${i}`, { owner: part.id, color, poses: [plug, out], tip: null, tipColor: color });
      });
    }
    // What a probe has to lean away from: the parts, the plugs around it, and the leads that were placed before it.
    const around = this.solids(true);
    for (const { ends } of this.board.wires) {
      ends.forEach((end, i) => {
        if ("hole" in end) around.push(plugSolid(this.poseOf(end, ends[1 - i])));
      });
    }
    // What is carried is not in the way until it is put down, just as in `solids`.
    for (const { owner, poses } of wanted.values()) if (this.held?.id !== owner) around.push(plugSolid(poses[0]));
    for (const { model, out, tip, leads } of Object.values(this.instruments)) {
      if (!model.root.visible) continue;
      model.root.updateWorldMatrix(true, true);
      leads.forEach((lead, i) => {
        const point = this.board.leads[lead];
        // The analyzer's many leads stay in their bag until they are needed.
        if (point === undefined && lead.startsWith("logic") && !(this.held?.kind === "lead" && this.held.id === lead)) return;
        const jack = model.root.localToWorld(model.jacks[i].clone());
        const away = new Vector3(...out).applyQuaternion(model.root.quaternion);
        const kind = lead.split(".")[0] as keyof typeof PARKED;
        const [px, pz] = PARKED[kind](i);
        const parked: Pose = { at: [px, TIP[tip].radius, pz], up: PARKED_WAY[kind] };
        const style = lead === "scope.ground" || lead === "logic.ground" ? "hook" : tip;
        let pose = parked;
        if (point !== undefined) {
          const { at, up } = this.metalAt(point, LEADS.indexOf(lead));
          pose = { at, up: this.leanOf(lead, style, at, up, around) };
          around.push(...solidsOf(TIP[style], at, pose.up));
        }
        wanted.set(lead, { owner: lead, color: LEAD_COLOR(lead)!, poses: [pose, { at: jack.toArray(), up: away.toArray() }], tip: style, tipColor: TIP_COLOR(lead)! });
      });
    }
    for (const [key, cord] of this.cords) {
      if (wanted.has(key)) continue;
      this.scene.remove(cord.model.root);
      free(cord.model.root);
      this.cords.delete(key);
    }
    for (const [key, { owner, color, poses, tip, tipColor }] of wanted) {
      const far = Math.hypot(...poses[0].at.map((v, i) => v - poses[1].at[i]));
      const old = this.cords.get(key);
      const reach = old ? old.wire.links.slice(1, -1).reduce((sum, link) => sum + link, 0) : 0;
      let cord = old;
      // A lead that is too short for its new place gets a longer one.
      if (!old || far > reach * 0.96) {
        if (old) {
          this.scene.remove(old.model.root);
          free(old.model.root);
        }
        const tips: [Tip, Tip] = [tip ? TIP[tip] : PLUG, tip ? BOOT : ROOT];
        const wire = new Wire(Math.max(tip ? 300 : 90, Math.ceil((far * 1.25 + 40) / 50) * 50), poses, seedOf(key), tips);
        cord = { wire, owner, poses, model: tip ? buildWire(color, wire, [buildTip(tip, tipColor), buildBoot(key as Lead, color)]) : buildWire(color, wire, [], true) };
        this.cords.set(key, cord);
        this.scene.add(cord.model.root);
      }
      cord!.poses = poses;
      if (!(this.held?.kind === "lead" && this.held.id === key)) cord!.wire.hold(0, poses[0], true);
      cord!.wire.hold(1, poses[1], true);
    }
  }

  /** Which way a probe leans clear. It is worked out again only when its place or something in its reach has changed, because this runs on every frame while a motor is carried. */
  private leanOf(lead: Lead, style: keyof typeof TIP, at: Vec, wanted: Vec, around: Solid[]): Vec {
    const near = inReach(TIP[style], at, around);
    const from = JSON.stringify([at, wanted, near]);
    const known = this.leans.get(lead);
    if (known?.from === from) return known.up;
    const up = leanClear(TIP[style], at, wanted, near);
    this.leans.set(lead, { from, up });
    return up;
  }

  private poseOf(end: WireEnd, other: WireEnd): Pose {
    const hole = endHole(end);
    const place = (e: WireEnd) => ("hole" in e ? HOLES.get(e.hole)! : e);
    if (hole) {
      // Nobody pushes a plug in perfectly straight. Neighbours lean almost the same way, because there is no room between them.
      const { x, z } = place(end);
      const [a, b] = [Math.sin(0.1 * x + 0.13 * z + 1) * 0.045, Math.cos(0.12 * x - 0.1 * z) * 0.045];
      return { at: [x, SURFACE, z], up: [a, Math.sqrt(1 - a * a - b * b), b] };
    }
    const [from, to] = [place(end), place(other)];
    const far = Math.hypot(to.x - from.x, to.z - from.z) || 1;
    return { at: [from.x, PLUG.radius, from.z], up: [(to.x - from.x) / far, 0, (to.z - from.z) / far] };
  }

  private placeWire(data: WireData, animate: boolean): void {
    let entry = this.wires.get(data.id);
    const poses = data.ends.map((end, i) => this.poseOf(end, data.ends[1 - i])) as [Pose, Pose];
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
      const pose = this.poseOf(end, entry.data.ends[1 - i]);
      if (this.held?.kind === "end" && this.held.id === entry.data.id && this.held.end === i) {
        // The clip still holds it. It gives way a little, towards the hand.
        const [dx, dz] = [this.held.spot.x - pose.at[0], this.held.spot.z - pose.at[2]];
        const pull = Math.min(1, Math.hypot(dx, dz) / TUG.hand);
        const up = new Vector3(pose.up[0] + dx * 0.05, 1, pose.up[2] + dz * 0.05).normalize();
        return entry.wire.hold(i as 0 | 1, { at: [pose.at[0], pose.at[1] + pull * TUG.plug, pose.at[2]], up: up.toArray() }, true);
      }
      entry.wire.hold(i as 0 | 1, { ...pose, at: [pose.at[0], pose.at[1] + entry.lift[i], pose.at[2]] }, true);
    });
  }

  /** Everything that a wire can lie on. Other wires are not part of it. A probe also gets in under a body that stands on its legs, which a wire does not. */
  private solids(underBodies = false): Solid[] {
    const solids = [...FIXED];
    for (const { model, solid } of Object.values(this.instruments)) if (model.root.visible) solids.push(solid);
    for (const [id, { legs, target, holder }] of this.parts) {
      const part = this.find(id) as Part | undefined;
      if (!part || (this.held?.kind === "part" && this.held.id === id)) continue;
      const local = (px: number, py: number, pz: number): Vec => new Vector3(px, py, pz).applyEuler(holder.rotation).add(target).toArray();
      const [first, second] = [legs[0], legs[legs.length > 2 ? legs.length - 1 : 1]];
      const [mx, mz] = [(first.x + second.x) / 2, (first.z + second.z) / 2];
      const box = BOXES[part.kind];
      const standing = STANDING[part.kind];
      if (standing) solids.push({ kind: "capsule", from: local(mx, !isPlaced(part) ? 3 : underBodies ? Math.min(standing.high, standing.low + standing.radius) : 0, mz), to: local(mx, standing.high, mz), radius: standing.radius });
      else if (box) {
        // A rigid part stands turned by quarters, so its box stays a box along the axes.
        const natural = footprint(part);
        const [a, b] = [Math.atan2(second.z, second.x), Math.atan2(natural[natural.length - 1].z, natural[natural.length - 1].x)];
        const turn = isPlaced(part) && !(part.kind in TETHERED) ? b - a : 0;
        const center = new Vector3(...box[0]).applyAxisAngle(new Vector3(0, 1, 0), turn);
        const half = new Vector3(...box[1]).applyAxisAngle(new Vector3(0, 1, 0), turn).applyEuler(holder.rotation);
        solids.push({ kind: "box", center: local(center.x, center.y, center.z), half: half.toArray().map(Math.abs) as Vec, turn: 0 });
      } else solids.push({ kind: "capsule", from: local(0, 1.9, 0), to: local(second.x, 1.9, second.z), radius: 1.2 });
    }
    return solids;
  }

  /** Move every wire on by one step. False when all of them are at rest. */
  private stepWires(): boolean {
    const all = [...this.wires.values(), ...this.cords.values()].map(({ wire }) => wire);
    if (all.every((wire) => wire.resting)) return false;
    const solids = this.solids();
    for (const wire of all) {
      if (wire.resting) continue;
      wire.step(solids, all);
      for (const other of wire.shoved) other.wake();
    }
    for (const entry of this.wires.values()) if (entry.wire.resting) this.settle(entry);
    return true;
  }

  /** A loose plug has come to rest: write down where. */
  private settle(entry: WireEntry): void {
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
    const { leds } = this.readings;
    for (const [id, { model, flash }] of this.parts) {
      if (!model.lamps) continue;
      model.root.updateWorldMatrix(true, true);
      for (const [name, lamp] of Object.entries(model.lamps)) {
        // The eye's answer to light is not linear: a tenth of the current looks like far more than a tenth of the light.
        lamp.show(Math.min(1.6, (leds[name ? `${id}.${name}` : id] ?? 0) / FULL) ** 0.62 + (flash > 0 ? 2.4 * Math.min(1, flash / 0.08) : 0));
        glows.push({ at: lamp.at.clone().add(new Vector3(0, 1.5, 0)), color: lamp.color });
      }
    }
    const onboard = Math.min(1, (leds.pico ?? 0) / 0.004) ** 0.62;
    this.pico.lamp.material.emissive.setRGB(0.35 * onboard, 3.4 * onboard, 0.25 * onboard);
    const at = this.pico.lamp.getWorldPosition(new Vector3()).add(new Vector3(0, 1.2, 0));
    glows.push({ at, color: this.pico.lamp.material.emissive.clone().multiplyScalar(4.5) });
    setGlows(glows);
  }

  // ---------- drawing

  invalidate(): void {
    this.frame ||= requestAnimationFrame(this.draw);
  }

  /** The browser took the graphics card away, as phones do when they sleep, and gave it back empty. three.js fills it again as it draws, but for the shadows and the heights. */
  private readonly onRestored = (): void => {
    this.moved = true;
    this.invalidate();
  };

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
    // Smoke, motors and flashes go on by themselves.
    for (const smoke of [...this.smokes]) {
      busy = true;
      if (smoke.advance(passed)) continue;
      this.scene.remove(smoke.root);
      this.smokes.splice(this.smokes.indexOf(smoke), 1);
    }
    for (const [id, entry] of this.parts) {
      const turns = this.readings.values[id];
      if (turns && entry.model.rotor && (this.find(id) as Part | undefined)?.kind === "motor" && !still()) {
        entry.model.rotor.rotation.y += turns * 2 * Math.PI * passed;
        busy = true;
      }
      if (entry.flash > 0) {
        entry.flash = Math.max(0, entry.flash - passed);
        if (entry.flash === 0) entry.model.burn?.();
        this.showLight();
        busy = true;
      }
    }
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
        const left = entry.yaw - holder.rotation.y;
        holder.rotation.y += Math.abs(left) < 0.005 ? left : left * (1 - Math.exp(-passed * 18));
        if (left !== 0) busy = this.moved = true;
      } else holder.position.copy(goal);
      if (from.distanceTo(holder.position) > 0.005 || entry.lift > 0) busy = this.moved = true;
    }
    if (this.held?.kind === "part" && (this.find(this.held.id) as Part).kind in TETHERED) this.placeCords();
    for (const entry of this.wires.values()) {
      if (entry.lift[0] + entry.lift[1] <= 0) continue;
      entry.lift = entry.lift.map(lower) as [number, number];
      if (entry.lift[0] + entry.lift[1] === 0) click(1700);
      this.holdEnds(entry);
    }
    this.owed = this.owed + passed;
    let moving = false;
    const awake = [...this.wires.values(), ...this.cords.values()].filter(({ wire }) => !wire.resting);
    for (; this.owed >= STEP; this.owed -= STEP) moving = this.stepWires();
    for (const { wire, model } of awake) model.update(wire);
    if (moving || awake.length > 0) busy = this.moved = true;

    const ratio = busy && this.slow > 0.6 ? Math.min(0.5, this.quality) : this.quality;
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    if (this.moved) {
      this.scene.updateMatrixWorld();
      this.showLight();
      if (this.lens) measureHeights(this.renderer, this.scene);
      this.renderer.shadowMap.needsUpdate = true;
      this.moved = false;
    }
    if (this.lens) this.lens.render(this.renderer, this.scene, this.camera, this.controls.getDistance());
    else this.renderer.render(this.scene, this.camera);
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
    this.controls.target.clamp(new Vector3(-170, 0, -220), new Vector3(170, 100, 130));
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
    this.tag.hidden = !item && held?.kind !== "lead";
    if (!id || this.tag.hidden) return;
    let text = item ? describe(item) : "Touch some metal";
    if (held?.kind === "lead" && held.point) text = describePoint(this.board, held.point);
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
      while (inside && inside !== model.plunger && inside !== model.rotor && inside !== holder) inside = inside.parent;
      const isKnob = inside === model.rotor && (this.find(id) as Part | undefined)?.kind === "pot";
      offer(first.distance, { id, plunger: !!inside && inside === model.plunger, knob: !!inside && isKnob });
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
    for (const [key, { wire, owner }] of this.cords) {
      const isLead = (LEADS as readonly string[]).includes(key);
      const apart = Math.sqrt(Math.max(0, caster.ray.distanceSqToSegment(new Vector3(...wire.point(0)), new Vector3(...wire.point(1)), near)));
      if (apart < wire.radius(0) + slack) offer(caster.ray.origin.distanceTo(near) - 1, isLead ? { id: owner, lead: key as Lead } : { id: owner });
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
    const press = () => {
      this.pressing = hit.id;
      this.events.onPress(hit.id, true);
    };
    const part = this.find(hit.id);
    if (hit.plunger) press();
    else if (hit.knob && part && "kind" in part && part.kind === "pot") this.turning = { id: hit.id, x: event.clientX, from: part.set };
    else if (part && "kind" in part && SENSES.includes(part.kind)) this.finger = setTimeout(press, REST);
  };

  private readonly onMove = (event: PointerEvent): void => {
    const { down } = this;
    if (!down) {
      const hit = event.pointerType === "mouse" ? this.pick(event) : null;
      this.canvas.style.cursor = hit?.plunger ? "pointer" : hit?.knob ? "ew-resize" : hit ? "grab" : "";
      return;
    }
    if (!down.moved && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 5) return;
    down.moved = true;
    if (!this.pressing) clearTimeout(this.finger);
    if (!down.hit || this.pressing) return;
    if (this.turning) {
      const { id, x, from } = this.turning;
      // The stops at both ends of the track hold the knob, however far the hand goes on.
      const set = Math.max(0, Math.min(1, from + (event.clientX - x) / KNOB.pixels));
      const board = adjust(this.board, id, { set: Math.round(set * 200) / 200 });
      this.setBoard(board);
      return this.events.onBoard(board);
    }
    if (!this.held) this.grab(down.hit);
    if (this.held) this.carry(this.groundAt(event));
  };

  private readonly onUp = (event: PointerEvent): void => {
    const { down, held } = this;
    this.down = null;
    this.turning = null;
    clearTimeout(this.finger);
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
    if (hit.lead) {
      this.held = { kind: "lead", id: hit.lead, point: null, spot };
      this.canvas.style.cursor = "grabbing";
      return this.wakeAll();
    }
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
      entry.yaw = entry.holder.rotation.y = (this.held.turn * Math.PI) / 2;
    }
    this.select(hit.id);
    this.canvas.style.cursor = "grabbing";
    this.wakeAll();
  }

  /** What is held follows the pointer, and hovers over the holes that it would go into. */
  private carry({ x, z }: { x: number; z: number }): void {
    const held = this.held!;
    held.spot = { x, z };
    const over = Math.abs(x) < BREADBOARD.width / 2 + 3 && Math.abs(z) < BREADBOARD.depth / 2 + 3;
    let targets: { x: number; z: number }[] = [];
    if (held.kind === "lead") {
      held.point = this.metalNear(x, z);
      const pose = held.point ? this.metalAt(held.point, LEADS.indexOf(held.id)) : null;
      if (pose) targets = [{ x: pose.at[0], z: pose.at[2] - 0.4 }];
      this.cords.get(held.id)!.wire.hold(0, pose ? { ...pose, at: [pose.at[0], pose.at[1] + 1.5, pose.at[2]] } : { at: [x, over ? SURFACE + HOVER : 8, z], up: [0, 0.95, 0.3] });
    } else if (held.kind === "end") {
      const { wire, data } = this.wires.get(held.id)!;
      const from = endHole(data.ends[held.end]);
      if (!held.pulled) {
        // The clip in the hole holds on until it is pulled hard enough.
        const { x: hx, z: hz } = HOLES.get(from!)!;
        if (Math.hypot(hx - x, hz - z) < TUG.hand) {
          this.holdEnds(this.wires.get(held.id)!);
          return this.invalidate();
        }
        held.pulled = true;
        click(900, 0.08);
      }
      const hole = holeNear(x, z, 1.8);
      held.hole = hole && (hole === from || !this.fault(() => moveEnd(this.board, held.id, held.end, { hole }))) ? hole : null;
      if (held.hole) targets = [HOLES.get(held.hole)!];
      const at = held.hole ? HOLES.get(held.hole)! : { x, z };
      wire.hold(held.end, { at: [at.x, over ? SURFACE + HOVER * 0.7 : 9, at.z], up: [0, 1, 0] });
    } else {
      const entry = this.parts.get(held.id)!;
      const legs = (((this.find(held.id) as Part).kind in TETHERED) ? footprint(this.find(held.id) as Part) : entry.legs).map((leg) => turned(leg, held.turn));
      const [mx, mz] = [legs.reduce((sum, leg) => sum + leg.x, 0) / legs.length, legs.reduce((sum, leg) => sum + leg.z, 0) / legs.length];
      const holes = legs.map((leg) => holeNear(x - mx + leg.x, z - mz + leg.z, 1.8));
      held.holes = holes.every((hole) => hole !== null) && !this.fault(() => movePart(this.board, held.id, holes)) ? holes : null;
      if (held.holes) targets = held.holes.map((hole) => HOLES.get(hole)!);
      const isTethered = (this.find(held.id) as Part).kind in TETHERED;
      const first = held.holes && !isTethered ? HOLES.get(held.holes[0])! : isTethered ? { x, z } : { x: x - mx, z: z - mz };
      entry.target.set(first.x, isTethered ? SURFACE + 24 : over ? SURFACE + HOVER : 12, first.z);
      // Turn the short way round, also from the last quarter to the first.
      const goal = (held.turn * Math.PI) / 2;
      const { y } = entry.holder.rotation;
      entry.yaw = goal + 2 * Math.PI * Math.round((y - goal) / (2 * Math.PI));
    }
    this.rings.forEach((ring, i) => {
      ring.visible = i < targets.length;
      if (ring.visible) ring.position.set(targets[i].x, SURFACE + 0.12, targets[i].z);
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
    if (held.kind === "lead") {
      if (held.point) click(2600, 0.05);
      return this.change(moveLead(this.board, held.id, held.point));
    }
    if (held.kind === "end") {
      const to: WireEnd | null = held.hole ? { hole: held.hole } : overBoard ? null : { x, z };
      if (!held.pulled) return this.putBack();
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
      const isTethered = (this.find(held.id) as Part).kind in TETHERED;
      const legs = this.parts.get(held.id)!.legs;
      const middle = isTethered ? { x: 0, z: 0 } : turned({ x: legs[legs.length - 1].x / 2, z: legs[legs.length - 1].z / 2 }, held.turn);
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
    for (const entry of this.wires.values()) this.holdEnds(entry);
    this.placeCords();
    this.wakeAll();
    this.moved = true;
    this.invalidate();
  }
}

function free(root: Group): void {
  root.traverse((object) => {
    if (object instanceof Mesh) object.geometry.dispose();
  });
}
