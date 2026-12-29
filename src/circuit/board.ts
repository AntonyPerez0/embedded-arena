// The board layout: the one description of what is on the bench. The 3D view, the connections panel, the circuit,
// saved files and (later) the grader all read and change this data. Lengths are in millimetres: x runs along the
// breadboard's rows, z towards the learner. The breadboard's centre is at x = 0, z = 0.

export const PITCH = 2.54;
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

/** The Pico's pins 1 to 40, by the names in its datasheet. */
export const PICO_PINS = [
  "GP0", "GP1", "GND", "GP2", "GP3", "GP4", "GP5", "GND", "GP6", "GP7", "GP8", "GP9", "GND", "GP10", "GP11", "GP12", "GP13", "GND", "GP14", "GP15",
  "GP16", "GP17", "GND", "GP18", "GP19", "GP20", "GP21", "GND", "GP22", "RUN", "GP26", "GP27", "GND", "GP28", "ADC_VREF", "3V3", "3V3_EN", "GND", "VSYS", "VBUS",
];

export const LED_COLORS = ["red", "green", "yellow", "blue"] as const;
export type LedColor = (typeof LED_COLORS)[number];
export const WIRE_COLORS = ["black", "brown", "red", "orange", "yellow", "green", "blue", "purple", "grey", "white"] as const;
export type WireColor = (typeof WIRE_COLORS)[number];

/** The E12 series from 10 ohm to 1 megohm. */
export const E12 = [10, 100, 1e3, 1e4, 1e5].flatMap((decade) => [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82].map((n) => (n * decade) / 10)).concat(1e6);

/** Where something lies when it is not in the breadboard. `turn` counts quarter turns. */
export type Spot = { x: number; z: number; turn: number };
/** What a part is. */
export type Spec = { kind: "pico" } | { kind: "resistor"; ohms: number } | { kind: "led"; color: LedColor } | { kind: "button" };
/**
 * `at` is a hole for each leg, or the spot on the mat where the part lies. The legs, in order: a resistor's two ends;
 * an LED's anode (the long leg), then its cathode; a button's two joined legs, then the two that it connects them to; the Pico's pins 1 to 40.
 */
export type Part = Spec & { id: string; at: Hole[] | Spot };
export type WireEnd = { hole: Hole } | { x: number; z: number };
/** `length` is that of the flexible wire between its two plugs. */
export type Wire = { id: string; color: WireColor; length: number; ends: [WireEnd, WireEnd] };
export type Board = { parts: Part[]; wires: Wire[] };

/** A change that the real parts would not allow. The message is for the learner. */
export class BoardError extends Error {}

/** Where the legs are without a breadboard, in millimetres from the first leg. */
export function footprint(spec: Spec): { x: number; z: number }[] {
  const at = (...holes: [x: number, z: number][]) => holes.map(([x, z]) => ({ x: x * PITCH, z: z * PITCH }));
  if (spec.kind === "resistor") return at([0, 0], [4, 0]);
  if (spec.kind === "led") return at([0, 0], [1, 0]);
  if (spec.kind === "button") return at([0, 0], [0, -3], [2, 0], [2, -3]);
  return at(...PICO_PINS.map((_, i): [number, number] => (i < 20 ? [i, 0] : [39 - i, -7])));
}

/** The longest distance that a part's legs can be spread, for the parts that have legs to bend. */
const REACH = { resistor: 40, led: 10.2 };

/** The lengths of jumper wire on this bench, in mm. The longest reaches between any two holes. */
export const LENGTHS = [50, 75, 100, 150, 200];

export function emptyBoard(): Board {
  return { parts: [{ id: "pico", kind: "pico", at: holesAt({ kind: "pico" }, "c1")! }], wires: [] };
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
export function holesAt(spec: Spec, first: Hole, turn = 0): Hole[] | null {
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

/** What is in each used hole, by id. Holes under the Pico are used too, because nothing can get into them. */
export function taken(board: Board): Map<Hole, string> {
  const used = new Map<Hole, string>();
  for (const part of board.parts.filter(isPlaced)) {
    if (part.kind === "pico") {
      const { x } = HOLES.get(part.at[0])!;
      for (const [name, hole] of HOLES) if (Math.abs(hole.z) < 4 * PITCH && hole.x > x - 1 && hole.x < x + 20 * PITCH - 1) used.set(name, part.id);
    }
    for (const hole of part.at) used.set(hole, part.id);
  }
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
  if (part.kind === "resistor" || part.kind === "led") {
    if (distance(part.at[0], part.at[1]) > REACH[part.kind]) throw new BoardError(`The legs do not reach from ${part.at[0]} to ${part.at[1]}.`);
  } else if (!fitsRigid(part, part.at)) throw new BoardError(part.kind === "button" ? "The button's legs do not fit there. Put it across the trench, with its first leg in column e." : "The Pico does not fit there.");
}
const fitsRigid = (spec: Spec, holes: Hole[]) => [0, 2].some((turn) => holesAt(spec, holes[0], turn)?.join() === holes.join());

function checkWire(board: Board, wire: Wire) {
  const holes = wire.ends.map(endHole).filter((hole) => hole !== null);
  checkFree(board, holes);
  if (holes.length === 2 && distance(holes[0], holes[1]) > wire.length - 5) throw new BoardError(`The wire is too short to reach from ${holes[0]} to ${holes[1]}.`);
}

const PREFIX = { pico: "pico", resistor: "r", led: "led", button: "button" };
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
  const part: Part = { ...spec, id: nextId(board.parts, PREFIX[spec.kind]), at: holes ?? freeSpot(board) };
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
  return { parts: board.parts.filter((part) => part.id !== id || part.kind === "pico"), wires: board.wires.filter((wire) => wire.id !== id) };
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
      const { kind, id, at, ohms, color } = raw as Record<string, never>;
      const spec: Spec | false = kind === "button" ? { kind }
        : kind === "resistor" && E12.includes(ohms) ? { kind, ohms }
        : kind === "led" && LED_COLORS.includes(color) && { kind, color };
      if (!spec) throw new BoardError("unknown part");
      const spot = at as Spot;
      if (Array.isArray(at) ? (at as Hole[]).length !== footprint(spec).length : !isNumber(spot.x) || !isNumber(spot.z) || !isNumber(spot.turn)) throw new BoardError("bad place");
      const part: Part = { ...spec, id: idOf({ id }, board.parts), at };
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
  return board;
}

export function formatOhms(ohms: number): string {
  if (ohms >= 1e6) return `${ohms / 1e6} MΩ`;
  return ohms >= 1000 ? `${ohms / 1000} kΩ` : `${ohms} Ω`;
}

/** A name for a part or wire that a learner can recognise it by. */
export function describe(item: Part | Wire): string {
  if (!("kind" in item)) return `${item.color} wire ${item.id}`;
  if (item.kind === "resistor") return `${formatOhms(item.ohms)} resistor ${item.id}`;
  if (item.kind === "led") return `${item.color} LED ${item.id}`;
  return item.kind === "button" ? `button ${item.id}` : "Pico";
}
