// A jumper wire as a flexible rod: a chain of points that has weight, resists bending, does not stretch, and rests on what is below it.
// Every step solves for all points at once (implicit Euler with the lengths as constraints), so it is stable however stiff the wire is.
// Lengths are in millimetres, time in seconds, masses in grams.

export type Vec = [x: number, y: number, z: number];

/** Solid things that a wire cannot enter. A box is turned by `turn` radians around the vertical axis. */
export type Solid =
  | { kind: "box"; center: Vec; half: Vec; turn: number }
  | { kind: "capsule"; from: Vec; to: Vec; radius: number };

/** Where a plug is: the point where its pin leaves the housing, and the direction from there to the wire. */
export type Pose = { at: Vec; up: Vec };

/** What is at an end of a wire, such as a plug's housing: how long it is, and half its thickness. */
export type Tip = { length: number; radius: number };
export const PLUG: Tip = { length: 14, radius: 1.27 };
export const WIRE_RADIUS = 0.7;

const GRAVITY = 9810;
/** One step of simulated time, in seconds. */
export const STEP = 1 / 240;
/** Roughly the distance between two points of the chain. */
const LINK = 4;
/** Long leads of instruments make do with fewer, longer links. */
const MOST_PIECES = 60;
/** Grams for each millimetre of insulated 26 AWG wire, and for a plug. */
const DENSITY = 0.0027;
const PLUG_MASS = 0.3;
/** Bending stiffness of the wire, in g mm³/s². A wire this stiff carries itself over about 4 cm. */
const STIFFNESS = 1.2e6;
/** The slight bend that a used wire keeps, in 1/mm. */
const SET = 0.0015;
/** How much a hand insists on its place, as a mass in grams. A taut wire holds it back. */
const HAND = 3;
/** How fast the air slows it, in 1/s. */
const DRAG = 2.5;
const CONTACT_STIFFNESS = 1e7;
const FRICTION = 0.45;
/** Below this movement in one step, friction gives way like thick oil. It keeps the solution smooth. */
const SLIP = 0.004;
/** No point moves further than this in one step, so nothing is jumped over. */
const MAX_MOVE = 1.6;
/** A wire that has been slower than this (mm/s) for this long (steps) is at rest. */
const STILL_SPEED = 2.5;
const STILL_STEPS = 60;
/** A wire that is pushed this far into another one, in mm, makes it move too. */
const SHOVE = 0.25;
/** The unknowns are ordered x, y, z of a point, then the pull in the link before it. A point is tied to the next two. */
const BLOCK = 4;
const BAND = 2 * BLOCK;

/** How deep a point is in a solid that is `radius` thicker all round, and the way out. */
function depthIn(solid: Solid, p: Vec, radius: number): { depth: number; normal: Vec } | null {
  if (solid.kind === "capsule") {
    const axis = solid.to.map((v, i) => v - solid.from[i]);
    const along = axis.reduce((sum, v, i) => sum + v * (p[i] - solid.from[i]), 0) / axis.reduce((sum, v) => sum + v * v, 0);
    const t = Math.max(0, Math.min(1, along));
    const away = p.map((v, i) => v - solid.from[i] - t * axis[i]) as Vec;
    const distance = Math.hypot(...away);
    const depth = solid.radius + radius - distance;
    return depth > 0 && distance > 0 ? { depth, normal: away.map((v) => v / distance) as Vec } : null;
  }
  const cos = Math.cos(solid.turn);
  const sin = Math.sin(solid.turn);
  const dx = p[0] - solid.center[0];
  const dz = p[2] - solid.center[2];
  const local: Vec = [cos * dx - sin * dz, p[1] - solid.center[1], sin * dx + cos * dz];
  const over = local.map((v, i) => Math.abs(v) - solid.half[i]);
  if (Math.max(...over) >= radius) return null;
  let out: Vec;
  let depth: number;
  if (Math.max(...over) > 0) {
    // Beside a face, an edge or a corner: the way out leads away from the nearest point of the box.
    const gap = over.map((v) => Math.max(0, v));
    const distance = Math.hypot(...gap);
    if (distance >= radius) return null;
    depth = radius - distance;
    out = gap.map((v, i) => (Math.sign(local[i]) * v) / distance) as Vec;
  } else {
    const axis = over.indexOf(Math.max(...over));
    depth = radius - over[axis];
    out = [0, 0, 0];
    out[axis] = Math.sign(local[axis]) || 1;
  }
  return { depth, normal: [cos * out[0] + sin * out[2], out[1], -sin * out[0] + cos * out[2]] };
}

/** Where two straight pieces are closest to each other, as parts of the way along each. */
export function closest(a: Vec, b: Vec, c: Vec, d: Vec): [s: number, t: number] {
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const dot = (x0: number, x1: number, x2: number, y0: number, y1: number, y2: number) => x0 * y0 + x1 * y1 + x2 * y2;
  const [u0, u1, u2] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [v0, v1, v2] = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
  const [w0, w1, w2] = [a[0] - c[0], a[1] - c[1], a[2] - c[2]];
  const [uu, uv, vv] = [dot(u0, u1, u2, u0, u1, u2), dot(u0, u1, u2, v0, v1, v2), dot(v0, v1, v2, v0, v1, v2)];
  const [uw, vw] = [dot(u0, u1, u2, w0, w1, w2), dot(v0, v1, v2, w0, w1, w2)];
  const square = uu * vv - uv * uv;
  // Side by side, any place is as close as another.
  const s = square > 1e-9 * uu * vv ? clamp((uv * vw - vv * uw) / square) : 0.5;
  const t = clamp((uv * s + vw) / vv);
  return [clamp((uv * t - uw) / uu), t];
}

/** Solve a symmetric banded system in place. `rows` holds each row from BAND places before the diagonal up to the diagonal. */
function solveBanded(rows: Float64Array, b: Float64Array): void {
  const w = BAND + 1;
  const n = b.length;
  for (let i = 0; i < n; i++) {
    const from = Math.max(0, i - BAND);
    for (let j = from; j < i; j++) {
      let sum = rows[i * w + j - i + BAND];
      for (let k = Math.max(from, j - BAND); k < j; k++) sum -= rows[i * w + k - i + BAND] * rows[j * w + k - j + BAND];
      rows[i * w + j - i + BAND] = sum;
    }
    for (let j = from; j < i; j++) {
      const at = i * w + j - i + BAND;
      const scaled = rows[at] / rows[j * w + BAND];
      rows[i * w + BAND] -= scaled * rows[at];
      rows[at] = scaled;
      b[i] -= scaled * b[j];
    }
  }
  for (let i = 0; i < n; i++) b[i] /= rows[i * w + BAND];
  for (let i = n - 1; i >= 0; i--) {
    for (let j = Math.max(0, i - BAND); j < i; j++) b[j] -= rows[i * w + j - i + BAND] * b[i];
  }
}

type Hold = { pose: Pose; firm: boolean };

export class Wire {
  /** x, y and z of every point. The first two and the last two are the ends of the plugs. */
  readonly points: Float64Array;
  /** The length of each link between two points. */
  readonly links: Float64Array;
  private readonly before: Float64Array;
  private readonly speed: Float64Array;
  private readonly mass: Float64Array;
  /** The pull in the link before each point, from the last solution. */
  private readonly pull: Float64Array;
  private readonly count: number;
  private readonly set: Vec;
  private readonly holds: [Hold | null, Hold | null] = [null, null];
  private still = 0;
  readonly tips: readonly [Tip, Tip];
  /** Other wires that this one pushed aside in its last step, while it was moving. */
  readonly shoved = new Set<Wire>();
  /** Pieces of other wires that each link could touch in this step. */
  private close: { link: number; other: Wire; piece: number }[] = [];

  /** A wire of `length` between its plugs, in a curve from one pose to the other. `seed` makes each one bend a little differently. */
  constructor(length: number, ends: [Pose, Pose], seed: number, tips: [Tip, Tip] = [PLUG, PLUG]) {
    this.tips = tips;
    const pieces = Math.min(MOST_PIECES, Math.round(length / LINK));
    this.count = pieces + 3;
    this.links = new Float64Array(this.count - 1).fill(length / pieces);
    this.links[0] = tips[0].length;
    this.links[this.count - 2] = tips[1].length;
    this.mass = new Float64Array(this.count).fill((DENSITY * length) / pieces);
    for (const i of [0, 1, this.count - 2, this.count - 1]) this.mass[i] = PLUG_MASS / 2;
    const angle = seed * 2.4;
    this.set = [SET * Math.cos(angle), 0, SET * Math.sin(angle)];
    this.points = Float64Array.from(startCurve(length, pieces, ends, tips).flat());
    this.before = this.points.slice();
    this.speed = new Float64Array(this.points.length);
    this.pull = new Float64Array(this.count);
  }

  /** Fix one end in a hole (firm), pull it towards a pose as a hand does, or let go of it with null. */
  hold(end: 0 | 1, pose: Pose | null, firm = false): void {
    if (pose || this.holds[end]) this.wake();
    this.holds[end] = pose && { pose, firm };
  }

  /** Start moving again, because something near it changed. */
  wake(): void {
    this.still = 0;
  }

  get resting(): boolean {
    return this.still >= STILL_STEPS;
  }

  point(i: number): Vec {
    return [this.points[3 * i], this.points[3 * i + 1], this.points[3 * i + 2]];
  }

  /** Where the plug at an end is now. */
  pose(end: 0 | 1): Pose {
    const [tip, top] = end === 0 ? [0, 1] : [this.count - 1, this.count - 2];
    const at = this.point(tip);
    return { at, up: this.point(top).map((v, i) => (v - at[i]) / this.tips[end].length) as Vec };
  }

  /** Half the thickness of a link. */
  radius(link: number): number {
    return link === 0 ? this.tips[0].radius : link === this.count - 2 ? this.tips[1].radius : WIRE_RADIUS;
  }

  /** Advance by one STEP. Points cannot enter `solids`, nor pass through `others`. */
  step(solids: Solid[], others: Iterable<Wire> = []): void {
    if (this.resting) return;
    const { points, before, speed, mass, count } = this;
    before.set(points);
    const weights = mass.slice();
    const goal = new Float64Array(points.length);
    for (let i = 0; i < points.length; i++) goal[i] = points[i] + speed[i] * STEP - (i % 3 === 1 ? GRAVITY * STEP ** 2 : 0);
    this.holds.forEach((hold, end) => {
      if (!hold) return;
      const { at, up } = hold.pose;
      const [tip, top] = end === 0 ? [0, 1] : [count - 1, count - 2];
      weights[tip] = weights[top] = hold.firm ? 1e6 : HAND;
      for (let c = 0; c < 3; c++) {
        // A hand moves no faster than anything else here, so what it holds is not pulled through things.
        const reach = (from: number, to: number) => from + Math.max(-MAX_MOVE, Math.min(MAX_MOVE, to - from));
        goal[3 * tip + c] = reach(points[3 * tip + c], at[c]);
        goal[3 * top + c] = reach(points[3 * top + c], at[c] + up[c] * this.tips[end].length);
      }
    });
    const near = this.nearby(solids);
    this.close = this.closeTo(others);
    this.shoved.clear();
    for (let round = 0; round < 3; round++) this.approach(goal, weights, near);

    const slowed = Math.exp(-DRAG * STEP);
    let fastest = 0;
    for (let i = 0; i < count; i++) {
      const moved = Math.hypot(points[3 * i] - before[3 * i], points[3 * i + 1] - before[3 * i + 1], points[3 * i + 2] - before[3 * i + 2]);
      const kept = moved > MAX_MOVE ? MAX_MOVE / moved : 1;
      for (let c = 3 * i; c < 3 * i + 3; c++) speed[c] = ((points[c] - before[c]) / STEP) * slowed * kept;
      fastest = Math.max(fastest, moved / STEP);
    }
    this.still = fastest < STILL_SPEED ? this.still + 1 : 0;
    // One that hardly moves pushes nothing. Two that lean on each other would keep each other awake.
    if (this.still > 0) this.shoved.clear();
    if (this.resting) speed.fill(0);
  }

  /** The solids that the wire could touch in this step. */
  private nearby(solids: Solid[]): Solid[] {
    const low: Vec = [Infinity, Infinity, Infinity];
    const high: Vec = [-Infinity, -Infinity, -Infinity];
    this.points.forEach((v, i) => {
      low[i % 3] = Math.min(low[i % 3], v - 4);
      high[i % 3] = Math.max(high[i % 3], v + 4);
    });
    return solids.filter((solid) => {
      if (solid.kind === "capsule") return low.every((v, i) => Math.max(solid.from[i], solid.to[i]) + solid.radius > v && Math.min(solid.from[i], solid.to[i]) - solid.radius < high[i]);
      const reach = Math.hypot(...solid.half);
      return low.every((v, i) => solid.center[i] + reach > v && solid.center[i] - reach < high[i]);
    });
  }

  private closeTo(others: Iterable<Wire>): { link: number; other: Wire; piece: number }[] {
    const { points, count } = this;
    const found: { link: number; other: Wire; piece: number }[] = [];
    for (const other of others) {
      if (other === this) continue;
      for (let piece = 0; piece < other.count - 1; piece++) {
        const q = 3 * piece;
        const thick = other.radius(piece) + 2 * MAX_MOVE + other.links[piece] / 2;
        const [x, y, z] = [0, 1, 2].map((c) => (other.points[q + c] + other.points[q + 3 + c]) / 2);
        for (let link = 0; link < count - 1; link++) {
          const p = 3 * link;
          const reach = thick + this.links[link] / 2 + this.radius(link);
          const dx = (points[p] + points[p + 3]) / 2 - x;
          if (dx > reach || dx < -reach) continue;
          const dy = (points[p + 1] + points[p + 4]) / 2 - y;
          const dz = (points[p + 2] + points[p + 5]) / 2 - z;
          if (dx * dx + dy * dy + dz * dz < reach * reach) found.push({ link, other, piece });
        }
      }
    }
    return found;
  }

  /** How deep a link is in a piece of another wire, and the way out: back to the side that it was on before this step. */
  private overlap(link: number, other: Wire, piece: number): { depth: number; normal: Vec; along: number } | null {
    const [a, b, c, d] = [this.point(link), this.point(link + 1), other.point(piece), other.point(piece + 1)];
    const [s, t] = closest(a, b, c, d);
    const thick = this.radius(link) + other.radius(piece);
    const from = (points: Float64Array, k: number) => points[3 * link + k] * (1 - s) + points[3 * link + 3 + k] * s - c[k] - t * (d[k] - c[k]);
    const away: Vec = [from(this.points, 0), from(this.points, 1), from(this.points, 2)];
    const old: Vec = [from(this.before, 0), from(this.before, 1), from(this.before, 2)];
    const crossed = away[0] * old[0] + away[1] * old[1] + away[2] * old[2] < 0;
    const distance = Math.hypot(...away);
    if (!crossed && (distance >= thick || distance === 0)) return null;
    const out = crossed ? old : away;
    const size = Math.hypot(...out);
    const normal = out.map((v) => v / size) as Vec;
    return { depth: crossed ? thick - (away[0] * normal[0] + away[1] * normal[1] + away[2] * normal[2]) : thick - distance, normal, along: s };
  }

  /** One round of Newton's method towards the end of the step: inertia, bending and contacts in balance, with every link at its length. */
  private approach(goal: Float64Array, weights: Float64Array, solids: Solid[]): void {
    const { points, before, links, count } = this;
    const w = BAND + 1;
    const rows = new Float64Array(BLOCK * count * w);
    const b = new Float64Array(BLOCK * count);
    /** Add to the entry for two unknowns, the later one first. */
    const add = (i: number, j: number, v: number) => void (rows[i * w + j - i + BAND] += v);

    for (let i = 0; i < count; i++) {
      const inertia = weights[i] / STEP ** 2;
      for (let c = 0; c < 3; c++) {
        add(BLOCK * i + c, BLOCK * i + c, inertia);
        b[BLOCK * i + c] = inertia * (goal[3 * i + c] - points[3 * i + c]);
      }
    }
    // Bending: the change of direction at a point, compared with the bend that the wire has when it is free.
    for (let i = 1; i < count - 1; i++) {
      const spacing = Math.min(links[i - 1], links[i]);
      const share = [1 / links[i - 1], -1 / links[i - 1] - 1 / links[i], 1 / links[i]];
      const stiffness = STIFFNESS / spacing;
      for (let c = 0; c < 3; c++) {
        const bend = share.reduce((sum, v, k) => sum + v * points[3 * (i + k - 1) + c], 0) - this.set[c] * spacing;
        for (let k = 0; k < 3; k++) {
          const at = BLOCK * (i + k - 1) + c;
          b[at] -= stiffness * share[k] * bend;
          for (let m = 0; m <= k; m++) add(at, BLOCK * (i + m - 1) + c, stiffness * share[k] * share[m]);
        }
      }
    }
    // Contacts: springs that push out, and friction against the way that the wire has slid in this step.
    const isFirm = (link: number) => (link === 0 && this.holds[0]?.firm) || (link === count - 2 && this.holds[1]?.firm);
    /** Push the place that is part `t` along link `i` out by `depth`. */
    const press = (i: number, t: number, depth: number, normal: Vec) => {
      const parts = [1 - t, t];
      const at = (from: Float64Array, c: number) => parts[0] * from[3 * i + c] + parts[1] * from[3 * i + 3 + c];
      const slid = [0, 1, 2].map((c) => at(points, c) - at(before, c));
      const along = slid.reduce((sum, v, c) => sum + v * normal[c], 0);
      const sideways = slid.map((v, c) => v - along * normal[c]);
      const push = CONTACT_STIFFNESS * depth;
      const grip = (FRICTION * push) / Math.max(SLIP, Math.hypot(...sideways));
      for (let k = 0; k < 2; k++) {
        if (parts[k] === 0) continue;
        for (let c = 0; c < 3; c++) {
          const row = BLOCK * (i + k) + c;
          b[row] += parts[k] * (push * normal[c] - grip * sideways[c]);
          for (let m = 0; m <= k; m++) {
            for (let d = 0; d < (m === k ? c + 1 : 3); d++) {
              const both = normal[c] * normal[d];
              add(row, BLOCK * (i + m) + d, parts[k] * parts[m] * (CONTACT_STIFFNESS * both + grip * ((c === d ? 1 : 0) - both)));
            }
          }
        }
      }
    };
    for (let i = 0; i < count - 1; i++) {
      if (isFirm(i)) continue;
      const isPlug = i === 0 || i === count - 2;
      const samples = isPlug ? 8 : 3;
      for (let s = 0; s < samples || (i === count - 2 && s === samples); s++) {
        const t = s / samples;
        const at = (c: number) => (1 - t) * points[3 * i + c] + t * points[3 * i + 3 + c];
        const p: Vec = [at(0), at(1), at(2)];
        for (const solid of solids) {
          const hit = depthIn(solid, p, this.radius(i));
          if (hit) press(i, t, hit.depth, hit.normal);
        }
      }
    }
    for (const { link, other, piece } of this.close) {
      if (isFirm(link)) continue;
      const hit = this.overlap(link, other, piece);
      if (!hit) continue;
      press(link, hit.along, hit.depth, hit.normal);
      if (hit.depth > SHOVE) this.shoved.add(other);
    }
    // Lengths. The unknown is the pull in the link, which sits with the point after it.
    add(BLOCK - 1, BLOCK - 1, 1);
    for (let i = 1; i < count; i++) {
      const link = BLOCK * i + 3;
      const span = [0, 1, 2].map((c) => points[3 * i + c] - points[3 * i - 3 + c]);
      const length = Math.hypot(...span);
      for (let c = 0; c < 3; c++) {
        add(link, BLOCK * i + c, span[c] / length);
        add(link, BLOCK * (i - 1) + c, -span[c] / length);
      }
      add(link, link, -1e-9);
      // A taut link resists being turned out of line, like a string. Without this the solution for a taut wire overshoots.
      const taut = Math.max(0, this.pull[i]) / length;
      for (let c = 0; c < 3; c++) {
        for (let d = 0; d < 3; d++) {
          const across = taut * ((c === d ? 1 : 0) - (span[c] * span[d]) / length ** 2);
          add(BLOCK * i + c, BLOCK * (i - 1) + d, -across);
          if (d > c) continue;
          add(BLOCK * i + c, BLOCK * i + d, across);
          add(BLOCK * (i - 1) + c, BLOCK * (i - 1) + d, across);
        }
      }
      b[link] = links[i - 1] - length;
    }
    solveBanded(rows, b);
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < 3; c++) points[3 * i + c] += b[BLOCK * i + c];
      this.pull[i] = b[BLOCK * i + 3];
    }
  }
}

/** Points for a wire that starts out: up from each plug, and an arc between them that is close to the right length. */
function startCurve(length: number, pieces: number, [a, b]: [Pose, Pose], tips: [Tip, Tip]): Vec[] {
  const along = (from: Vec, by: Vec, distance: number) => from.map((v, i) => v + by[i] * distance) as Vec;
  const from = along(a.at, a.up, tips[0].length);
  const to = along(b.at, b.up, tips[1].length);
  // A wire that lies down has to bow sideways, or its spare length would fold back on itself.
  const bow = (up: Vec) => 0.6 * (1 - Math.abs(up[1]));
  const side: Vec = [from[2] - to[2], 0, to[0] - from[0]];
  const wide = Math.hypot(...side) || 1;
  const curve = (reach: number) => {
    const lean = (at: Vec, up: Vec) => along(along(at, up, reach * (1 - bow(up))), side, (reach * bow(up)) / wide);
    const [c1, c2] = [lean(from, a.up), lean(to, b.up)];
    return Array.from({ length: 8 * pieces + 1 }, (_, i) => {
      const t = i / (8 * pieces);
      const s = 1 - t;
      return from.map((v, k) => s ** 3 * v + 3 * s * s * t * c1[k] + 3 * s * t * t * c2[k] + t ** 3 * to[k]) as Vec;
    });
  };
  const gaps = (points: Vec[]) => points.slice(1).map((p, i) => Math.hypot(...p.map((v, k) => v - points[i][k])));
  const measure = (points: Vec[]) => gaps(points).reduce((sum, gap) => sum + gap, 0);
  let [low, high] = [0, 2 * length];
  for (let i = 0; i < 30; i++) {
    const middle = (low + high) / 2;
    if (measure(curve(middle)) < length) low = middle;
    else high = middle;
  }
  // Take points at even distances along it.
  const fine = curve(low);
  const steps = gaps(fine);
  const spacing = measure(fine) / pieces;
  const even: Vec[] = [from];
  let passed = 0;
  steps.forEach((gap, i) => {
    while (even.length < pieces && passed + gap >= even.length * spacing) {
      const t = (even.length * spacing - passed) / gap;
      even.push(fine[i].map((v, k) => v + t * (fine[i + 1][k] - v)) as Vec);
    }
    passed += gap;
  });
  return [a.at, ...even, to, b.at];
}
