// The board layout: the one description of what is on the bench. The 3D view, the connections panel, the circuit,
// saved files and (later) the grader all read and change this data. Lengths are in millimetres: x runs along the
// breadboard's rows, z towards the learner. The breadboard's centre is at x = 0, z = 0.

import { CATALOG, PICO_PINS, PITCH, nameOf, readSpec, type Spec } from "./catalog.ts";

export * from "./catalog.ts";
export const BREADBOARD = { width: 165.1, depth: 54.6, height: 8.5, rows: 63 };
export const COLUMNS = "abcdefghij";

/** A hole's printed name: "a1" to "j63", or a rail with its position, "top+1" to "bottom-50". */
export type Hole = string;
/** `strip` names the metal clip under the hole. Holes with the same strip are connected. */
export type HoleInfo = { x: number; z: number; strip: string };

/** The distance of columns a to j from the centre. The trench between e and f is three holes wide. */
const COLUMN_Z = [5.5, 4.5, 3.5, 2.5, 1.5, -1.5, -2.5, -3.5, -4.5, -5.5].map((n) => n * PITCH);
export const RAILS = [
  { name: "top-", z: -9.5 * PITCH },
  { name: "top+", z: -8.5 * PITCH },
  { name: "bottom-", z: 8.5 * PITCH },
  { name: "bottom+", z: 9.5 * PITCH },
];

export const rowX = (row: number) => (row - 32) * PITCH;

/** All 830 holes by name. */
export const HOLES: ReadonlyMap<Hole, HoleInfo> = new Map([
  ...Array.from({ length: BREADBOARD.rows }, (_, i) => i + 1).flatMap((row) =>
    [...COLUMNS].map((column, c): [Hole, HoleInfo] => [`${column}${row}`, { x: rowX(row), z: COLUMN_Z[c], strip: `${row}${c < 5 ? "a" : "f"}` }])),
  // A rail has ten groups of five holes, with one position left out between groups.
  ...RAILS.flatMap(({ name, z }) =>
    Array.from({ length: 50 }, (_, i): [Hole, HoleInfo] => [`${name}${i + 1}`, { x: rowX(3 + i + Math.floor(i / 5)), z, strip: name }])),
]);

export const WIRE_COLORS = ["black", "brown", "red", "orange", "yellow", "green", "blue", "purple", "grey", "white"] as const;
export type WireColor = (typeof WIRE_COLORS)[number];

/** Where something lies when it is not in the breadboard. `turn` counts quarter turns. */
export type Spot = { x: number; z: number; turn: number };
/**
 * `at` is a hole for each leg, or the spot on the mat where the part lies. The legs are in the order of the catalog.
 * `broken` says what destroyed the part. `dead` lists the Pico's pins that no longer work.
 */
export type Part = Spec & { id: string; at: Hole[] | Spot; broken?: string; dead?: number[] };
export type WireEnd = { hole: Hole } | { x: number; z: number };
/** `length` is that of the flexible wire between its two plugs. */
export type Wire = { id: string; color: WireColor; length: number; ends: [WireEnd, WireEnd] };

/** A piece of metal that a probe can touch: a hole, or a leg of a part, such as "r1.0". */
export type Point = string;
/** What the instruments connect to the circuit with. */
export const LEADS = [
  "meter.red", "meter.black", "scope.1", "scope.2", "scope.ground", "supply.plus", "supply.minus",
  "logic.0", "logic.1", "logic.2", "logic.3", "logic.4", "logic.5", "logic.6", "logic.7", "logic.ground",
] as const;
export type Lead = (typeof LEADS)[number];
export const METER_MODES = ["off", "volts", "ac volts", "amps", "ohms", "continuity", "diode"] as const;
export type MeterMode = (typeof METER_MODES)[number];
/** The bench supply's knobs, and whether its output is on. */
export type Supply = { volts: number; amps: number; on: boolean };
export const SUPPLY_MAX = { volts: 30, amps: 3 };
/** The light and the temperature of the room. */
export type Room = { lux: number; celsius: number };
export const ROOM_RANGE = { lux: [0, 2000], celsius: [0, 50] } as const;

export type Board = { parts: Part[]; wires: Wire[]; leads: Partial<Record<Lead, Point>>; meter: MeterMode; supply: Supply; room: Room };

/** A change that the real parts would not allow. The message is for the learner. */
export class BoardError extends Error {}

/** Where the legs are without a breadboard, in millimetres from the first leg. */
export const footprint = ({ kind }: Pick<Spec, "kind">): { x: number; z: number }[] => CATALOG[kind].legs.map(({ x, z }) => ({ x: x * PITCH, z: z * PITCH }));

/** The lengths of jumper wire on this bench, in mm. The longest reaches between any two holes. */
export const LENGTHS = [50, 75, 100, 150, 200];

export function emptyBoard(): Board {
  return {
    parts: [{ id: "pico", kind: "pico", at: holesAt({ kind: "pico" }, "c1")! }],
    wires: [],
    leads: {},
    meter: "off",
    supply: { volts: 5, amps: 0.5, on: false },
    room: { lux: 300, celsius: 21 },
  };
}

const byPlace = new Map([...HOLES].map(([name, { x, z }]) => [place(x, z), name]));
function place(x: number, z: number) {
  return `${Math.round((2 * x) / PITCH)},${Math.round((2 * z) / PITCH)}`;
}

/** The hole within `reach` of a point, if there is one. */
export function holeNear(x: number, z: number, reach: number): Hole | null {
  // Columns lie half a step off the middle.
  const name = byPlace.get(place(Math.round(x / PITCH) * PITCH, (Math.floor(z / PITCH) + 0.5) * PITCH));
  if (!name) return null;
  const hole = HOLES.get(name)!;
  return Math.hypot(hole.x - x, hole.z - z) <= reach ? name : null;
}

/** An offset after some quarter turns, anticlockwise as seen from above. */
export function turned({ x, z }: { x: number; z: number }, turn: number) {
  for (let i = 0; i < turn % 4; i++) [x, z] = [z, -x];
  return { x, z };
}

/** The holes that a part's legs meet when its first leg is in `first`, or null when they do not all meet one. */
export function holesAt(spec: Pick<Spec, "kind">, first: Hole, turn = 0): Hole[] | null {
  const origin = HOLES.get(first);
  if (!origin) return null;
  const holes = footprint(spec).map((leg) => {
    const { x, z } = turned(leg, turn);
    return holeNear(origin.x + x, origin.z + z, 0.01);
  });
  return holes.every((hole) => hole !== null) ? holes : null;
}

export const isPlaced = (part: Part): part is Part & { at: Hole[] } => Array.isArray(part.at);
export const endHole = (end: WireEnd): Hole | null => ("hole" in end ? end.hole : null);

/** The quarter turns that take a rigid part's legs to these holes, or undefined when they do not fit. */
export const turnsOf = (part: Pick<Spec, "kind">, holes: Hole[]) => CATALOG[part.kind].turns?.find((turn) => holesAt(part, holes[0], turn)?.join() === holes.join());

/** The holes that a part fills with its legs or hides below its body. */
function holesUnder(part: Part & { at: Hole[] }): Hole[] {
  const { covers } = CATALOG[part.kind];
  if (!covers) return part.at;
  const { x, z } = HOLES.get(part.at[0])!;
  // Turn the hole back to the way the part was drawn.
  const back = 4 - (turnsOf(part, part.at) ?? 0);
  const hidden = [...HOLES].filter(([name, hole]) => {
    const at = turned({ x: hole.x - x, z: hole.z - z }, back);
    return !part.at.includes(name) && at.x > covers.left && at.x < covers.right && at.z > covers.back && at.z < covers.front;
  });
  return [...part.at, ...hidden.map(([name]) => name)];
}

/** What is in each used hole, by id. Holes under a part's body are used too, because nothing can get into them. */
export function taken(board: Board): Map<Hole, string> {
  const used = new Map<Hole, string>();
  for (const part of board.parts.filter(isPlaced)) for (const hole of holesUnder(part)) used.set(hole, part.id);
  for (const wire of board.wires) for (const end of wire.ends) if ("hole" in end) used.set(end.hole, wire.id);
  return used;
}

const distance = (a: Hole, b: Hole) => Math.hypot(HOLES.get(a)!.x - HOLES.get(b)!.x, HOLES.get(a)!.z - HOLES.get(b)!.z);

function checkFree(board: Board, holes: Hole[]) {
  const used = taken(board);
  holes.forEach((hole, i) => {
    if (!HOLES.has(hole)) throw new BoardError(`There is no hole "${hole}".`);
    if (used.has(hole)) throw new BoardError(`Hole ${hole} is taken by ${used.get(hole)}.`);
    if (holes.indexOf(hole) !== i) throw new BoardError(`Two legs cannot share hole ${hole}.`);
  });
}

function checkPart(board: Board, part: Part) {
  if (!isPlaced(part)) return;
  checkFree(board, part.at);
  const { reach } = CATALOG[part.kind];
  if (reach !== undefined) {
    if (distance(part.at[0], part.at[1]) > reach) throw new BoardError(`The legs do not reach from ${part.at[0]} to ${part.at[1]}.`);
  } else if (turnsOf(part, part.at) === undefined) {
    throw new BoardError(part.kind === "button" ? "The button's legs do not fit there. Put it across the trench, with its first leg in column e." : `The ${nameOf(part)} does not fit there.`);
  }
  const used = taken(board);
  const blocked = holesUnder(part).find((hole) => used.has(hole));
  if (blocked) throw new BoardError(`The ${nameOf(part)} has no room there: ${used.get(blocked)} is in hole ${blocked}, below it.`);
}

function checkWire(board: Board, wire: Wire) {
  const holes = wire.ends.map(endHole).filter((hole) => hole !== null);
  checkFree(board, holes);
  if (holes.length === 2 && distance(holes[0], holes[1]) > wire.length - 5) throw new BoardError(`The wire is too short to reach from ${holes[0]} to ${holes[1]}.`);
}

function nextId(items: { id: string }[], prefix: string) {
  for (let n = 1; ; n++) if (!items.some((item) => item.id === prefix + n)) return prefix + n;
}

/** A free place on the mat in front of the breadboard. */
function freeSpot(board: Board): Spot {
  const lying = [
    ...board.parts.flatMap((part) => (Array.isArray(part.at) ? [] : [part.at])),
    ...board.wires.flatMap((wire) => wire.ends.flatMap((end) => ("hole" in end ? [] : [end]))),
  ];
  for (let n = 0; ; n++) {
    const spot = { x: -66 + (n % 9) * 16, z: 42 + Math.floor(n / 9) * 13, turn: 0 };
    if (!lying.some((other) => Math.hypot(other.x - spot.x, other.z - spot.z) < 12)) return spot;
  }
}

/** Add a part with its legs in `holes`, or lying on the mat. */
export function addPart(board: Board, spec: Spec, holes?: Hole[]): Board {
  const part: Part = { ...spec, id: nextId(board.parts, CATALOG[spec.kind].prefix), at: holes ?? freeSpot(board) };
  checkPart(board, part);
  return { ...board, parts: [...board.parts, part] };
}

/** Add a wire between two holes, of the shortest length that hangs loosely, or lying on the mat. */
export function addWire(board: Board, color: WireColor, holes?: [Hole, Hole]): Board {
  const id = nextId(board.wires, "wire");
  let wire: Wire;
  if (holes) {
    checkFree(board, holes);
    const need = distance(...holes) + 22;
    wire = { id, color, length: LENGTHS.find((length) => length >= need)!, ends: [{ hole: holes[0] }, { hole: holes[1] }] };
  } else {
    const { x, z } = freeSpot(board);
    wire = { id, color, length: 100, ends: [{ x, z }, { x: x + (x > 0 ? -122 : 122), z: z + 4 }] };
  }
  return { ...board, wires: [...board.wires, wire] };
}

export function remove(board: Board, id: string): Board {
  const leads = Object.fromEntries(Object.entries(board.leads).filter(([, point]) => id === "pico" || !point.startsWith(`${id}.`)));
  return { ...board, parts: board.parts.filter((part) => part.id !== id || part.kind === "pico"), wires: board.wires.filter((wire) => wire.id !== id), leads };
}

/** Put a part in other holes, or on the mat. */
export function movePart(board: Board, id: string, at: Hole[] | Spot): Board {
  const parts = board.parts.map((part) => (part.id === id ? { ...part, at } : part));
  checkPart({ ...board, parts: board.parts.filter((part) => part.id !== id) }, parts.find((part) => part.id === id)!);
  return { ...board, parts };
}

/** Put one end of a wire in another hole, or on the mat. */
export function moveEnd(board: Board, id: string, end: number, to: WireEnd): Board {
  const wires = board.wires.map((wire) => (wire.id === id ? { ...wire, ends: wire.ends.map((old, i) => (i === end ? to : old)) as Wire["ends"] } : wire));
  checkWire({ ...board, wires: board.wires.filter((wire) => wire.id !== id) }, wires.find((wire) => wire.id === id)!);
  return { ...board, wires };
}

/** Turn a part by a quarter turn, or by as many as it takes until its legs meet free holes again. */
export function turnPart(board: Board, id: string): Board {
  const part = board.parts.find((p) => p.id === id)!;
  if (!Array.isArray(part.at)) return movePart(board, id, { ...part.at, turn: (part.at.turn + 1) % 4 });
  const origin = HOLES.get(part.at[0])!;
  for (let turn = 1; turn < 4; turn++) {
    const holes = part.at.map((hole) => {
      const { x, z } = HOLES.get(hole)!;
      const leg = turned({ x: x - origin.x, z: z - origin.z }, turn);
      return holeNear(origin.x + leg.x, origin.z + leg.z, 0.01) ?? "";
    });
    try {
      return movePart(board, id, holes);
    } catch (error) {
      if (!(error instanceof BoardError)) throw error;
    }
  }
  throw new BoardError("There is no room to turn it here.");
}

/** The hole that a learner means by "E10", "top + 5", or the name of a Pico pin, such as "GP15" or "GND": a free hole in that pin's row. */
export function findHole(board: Board, text: string): Hole {
  const wanted = text.replace(/\s/g, "");
  if (HOLES.has(wanted.toLowerCase())) return wanted.toLowerCase();
  const pico = board.parts.filter(isPlaced).find((part) => part.kind === "pico");
  const used = taken(board);
  let isPin = false;
  for (const [i, leg] of (pico?.at ?? []).entries()) {
    if (PICO_PINS[i] !== wanted.toUpperCase()) continue;
    isPin = true;
    const free = [...HOLES].find(([name, hole]) => hole.strip === HOLES.get(leg)!.strip && !used.has(name));
    if (free) return free[0];
  }
  throw new BoardError(isPin ? `The row of ${wanted.toUpperCase()} is full.` : `There is no hole "${text.trim()}". Holes are named like a1, j63, top+5 or bottom-12. A Pico pin's name works too, such as GP15.`);
}

/** The metal that a learner means: a hole, a Pico pin's own hole, or a part's leg by its name or number, such as "led1 long leg" or "r1.2". */
export function findPoint(board: Board, text: string): Point {
  const wanted = text.trim().toLowerCase();
  const hole = wanted.replace(/\s/g, "");
  if (HOLES.has(hole)) return hole;
  const pico = board.parts.find((part) => part.kind === "pico")!;
  const pin = PICO_PINS.indexOf(wanted.toUpperCase());
  if (pin >= 0) return `${pico.id}.${pin}`;
  const [, id, leg] = /^([a-z]+\d+)[ .]+(.+)$/.exec(wanted) ?? [];
  const part = board.parts.find((p) => p.id === id);
  if (part) {
    const { legs } = CATALOG[part.kind];
    const index = /^\d+$/.test(leg) ? Number(leg) - 1 : legs.findIndex(({ name }) => name.toLowerCase().startsWith(leg));
    if (index >= 0 && index < legs.length) return `${part.id}.${index}`;
    throw new BoardError(`The ${nameOf(part)} has no leg "${leg}". Its legs are: ${legs.map(({ name }) => name).join(", ")}.`);
  }
  throw new BoardError(`There is no metal called "${text.trim()}". Use a hole such as a25, a Pico pin such as GP15, or a part's leg such as led1 long leg.`);
}

/** A point in words. */
export function describePoint(board: Board, point: Point): string {
  const [id, leg] = point.split(".");
  const part = board.parts.find((p) => p.id === id);
  if (!part || leg === undefined) return point;
  const { name } = CATALOG[part.kind].legs[Number(leg)];
  return part.kind === "pico" ? name : `${id} ${name}`;
}

const isPoint = (board: Board, point: unknown): point is Point => {
  if (typeof point !== "string") return false;
  const [id, leg] = point.split(".");
  const part = board.parts.find((p) => p.id === id);
  return HOLES.has(point) || (part !== undefined && String(Number(leg)) === leg && CATALOG[part.kind].legs[Number(leg)] !== undefined);
};

/** Touch a point with an instrument's lead, or take the lead away with null. */
export function moveLead(board: Board, lead: Lead, point: Point | null): Board {
  const { [lead]: _, ...leads } = board.leads;
  if (point !== null && !isPoint(board, point)) throw new BoardError(`There is no metal called "${point}".`);
  return { ...board, leads: point === null ? leads : { ...leads, [lead]: point } };
}

/** Change a part's own setting, such as where a knob stands. */
export function adjust(board: Board, id: string, change: { set: number } | { tilt: [number, number] }): Board {
  const parts = board.parts.map((part) => {
    const spec = part.id === id ? readSpec({ ...part, ...change }) : null;
    return spec ? ({ ...part, ...spec } as Part) : part;
  });
  return { ...board, parts };
}

/** Put a new part of the same kind where a broken one is. For the Pico, that is a new Pico. */
export function replacePart(board: Board, id: string): Board {
  const parts = board.parts.map((part) => {
    if (part.id !== id) return part;
    const { broken: _, dead: __, ...whole } = part;
    return whole as Part;
  });
  return { ...board, parts };
}

/** Where the body of a motor or servo lies while its leads are in the breadboard: behind the board, beside the others that are there. */
export function bodySpot(board: Board, id: string): Spot {
  const tethered = board.parts.filter(isPlaced).filter((part) => part.kind === "motor" || part.kind === "servo");
  const spots: Spot[] = [];
  for (const part of tethered) {
    let { x } = HOLES.get(part.at[0])!;
    while (spots.some((spot) => Math.abs(spot.x - x) < 43.5)) x += x > 60 ? -200 : 44;
    spots.push({ x, z: -58, turn: 0 });
    if (part.id === id) break;
  }
  return spots[spots.length - 1];
}

/** A board from saved data. Whatever does not make sense is left out, so an old or damaged save still opens. */
export function readBoard(data: unknown): Board {
  const list = (key: string) => {
    const items = (data as Record<string, unknown> | null | undefined)?.[key];
    return Array.isArray(items) ? (items as unknown[]) : [];
  };
  const isNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  let board = emptyBoard();
  const keep = (add: () => Board) => {
    try {
      board = add();
    } catch {
      // Not a part or wire that this version knows, or one in a place where it cannot be.
    }
  };
  const idOf = (item: { id: string }, items: { id: string }[]) => {
    if (typeof item.id !== "string" || items.some((other) => other.id === item.id)) throw new BoardError("bad id");
    return item.id;
  };
  for (const raw of list("parts")) {
    keep(() => {
      const { id, at, broken } = raw as Record<string, never>;
      const spec = readSpec(raw as Record<string, unknown>);
      if (!spec) throw new BoardError("unknown part");
      const spot = at as Spot;
      if (Array.isArray(at) ? (at as Hole[]).length !== footprint(spec).length : !isNumber(spot.x) || !isNumber(spot.z) || !isNumber(spot.turn)) throw new BoardError("bad place");
      const part: Part = { ...spec, id: idOf({ id }, board.parts), at, ...(typeof broken === "string" && { broken }) };
      checkPart(board, part);
      return { ...board, parts: [...board.parts, part] };
    });
  }
  for (const raw of list("wires")) {
    keep(() => {
      const { id, color, length, ends } = raw as Wire;
      if (!WIRE_COLORS.includes(color) || !LENGTHS.includes(length) || ends.length !== 2) throw new BoardError("unknown wire");
      if (!ends.every((end) => "hole" in end || (isNumber(end.x) && isNumber(end.z)))) throw new BoardError("bad place");
      const wire: Wire = { id: idOf({ id }, board.wires), color, length, ends };
      checkWire(board, wire);
      return { ...board, wires: [...board.wires, wire] };
    });
  }
  const dead = (list("parts") as (Part | null)[]).find((part) => part?.kind === "pico")?.dead;
  if (Array.isArray(dead) && dead.length > 0) board.parts[0].dead = dead.filter((pin) => Number.isInteger(pin) && pin >= 0 && pin < 30);
  const saved = (data ?? {}) as Partial<Board>;
  const between = (value: unknown, low: number, high: number, fallback: number) => (isNumber(value) && value >= low && value <= high ? value : fallback);
  const { supply, room } = board;
  return {
    ...board,
    leads: Object.fromEntries(LEADS.flatMap((lead) => (isPoint(board, saved.leads?.[lead]) ? [[lead, saved.leads[lead]]] : []))),
    meter: METER_MODES.find((mode) => mode === saved.meter) ?? board.meter,
    supply: { volts: between(saved.supply?.volts, 0, SUPPLY_MAX.volts, supply.volts), amps: between(saved.supply?.amps, 0, SUPPLY_MAX.amps, supply.amps), on: saved.supply?.on === true },
    room: { lux: between(saved.room?.lux, ...ROOM_RANGE.lux, room.lux), celsius: between(saved.room?.celsius, ...ROOM_RANGE.celsius, room.celsius) },
  };
}

/** A name for a part or wire that a learner can recognise it by. */
export function describe(item: Part | Wire): string {
  if (!("kind" in item)) return `${item.color} wire ${item.id}`;
  return item.kind === "pico" ? "Pico" : `${nameOf(item)} ${item.id}`;
}
