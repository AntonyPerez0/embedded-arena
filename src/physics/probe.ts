// How an instrument's lead stands on the metal that it touches: as it would by itself, or leaning out of the way of what is around it.
import { closest, type Solid, type Tip, type Vec } from "./wire.ts";

/** What a lead ends in. `wide` is its outline: up to which height over the tip it has which radius. All in mm. */
export type Probe = Tip & { wide: readonly (readonly [upTo: number, radius: number])[] };
export const TIP = {
  probe: { length: 62, radius: 4, wide: [[14.6, 1], [21.4, 3], [24.3, 5.6], [62, 4]] },
  hook: { length: 40, radius: 2.6, wide: [[3.6, 0.8], [17, 1.5], [40, 2.8]] },
  clip: { length: 40, radius: 4, wide: [[4.4, 1], [13, 2.9], [15, 4.7], [40, 3.6]] },
} satisfies Record<string, Probe>;

/** Below this height the thin end is at the metal that it touches, which may be part of a solid itself. */
const CONTACT = 3;
/** Ways to stand: every 6 degrees from upright, all round. */
export const WAYS = Array.from({ length: 13 }, (_, i) => (i * Math.PI) / 30).flatMap((tilt) =>
  Array.from({ length: tilt === 0 ? 1 : 24 }, (_, i): Vec => [Math.sin(tilt) * Math.cos((i * Math.PI) / 12), Math.cos(tilt), Math.sin(tilt) * Math.sin((i * Math.PI) / 12)]));

/** The straight pieces of a probe that stands like this, from `start` over its tip. */
function piecesOf({ wide }: Probe, at: Vec, up: Vec, start: number): { from: Vec; to: Vec; radius: number }[] {
  const along = (s: number): Vec => [at[0] + up[0] * s, at[1] + up[1] * s, at[2] + up[2] * s];
  let from = along(start);
  return wide.map(([upTo, radius]) => {
    const piece = { from, to: along(upTo), radius };
    from = piece.to;
    return piece;
  });
}

/** How often the search for the closest place along a piece halves its step: that finds it to 1 / 8192 of its length. */
const HALVINGS = 12;

/**
 * How far the surface of a box is from a straight piece, or, below 0, how deep the piece goes into it.
 * Of a box that is seen at once to be further away than `enough`, it only says some distance that is more than enough.
 */
export function gapToBox({ center, half, turn }: Extract<Solid, { kind: "box" }>, a: Vec, b: Vec, enough = Infinity): number {
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const local = (x: number, y: number, z: number): Vec => [cos * x - sin * z, y, sin * x + cos * z];
  const start = local(a[0] - center[0], a[1] - center[1], a[2] - center[2]);
  const way = local(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  let slope = NaN;
  /** The gap at a part of the way, and in `slope` whether it still grows from there. */
  const gapAt = (s: number): number => {
    let outside = 0;
    let uphill = 0;
    let inside = -Infinity;
    let steep = NaN;
    for (let c = 0; c < 3; c++) {
      const v = start[c] + s * way[c];
      const over = Math.abs(v) - half[c];
      const rise = Math.sign(v) * way[c];
      const beyond = Math.max(0, over);
      outside += beyond * beyond;
      uphill += beyond * rise;
      inside = Math.max(inside, over);
      if (over === inside) steep = rise;
    }
    slope = outside > 0 ? uphill : steep;
    return outside > 0 ? Math.sqrt(outside) : inside;
  };
  // No place on the piece is further from its middle than half its length.
  const least = gapAt(0.5) - 0.5 * Math.sqrt(way[0] * way[0] + way[1] * way[1] + way[2] * way[2]);
  if (least > enough) return least;
  // A box has no hollows, so along a straight line the gap only falls, and then only grows.
  let [s, step] = [0.5, 0.25];
  for (let i = 0; i < HALVINGS; i++) {
    gapAt(s);
    s -= step * Math.sign(slope);
    step *= 0.5;
  }
  return Math.min(gapAt(0), gapAt(s), gapAt(1));
}

/** How deep the pieces of a probe are in one solid, or 0 when they are clear of it. */
function depthIn(pieces: ReturnType<typeof piecesOf>, solid: Solid): number {
  let worst = 0;
  for (const { from: a, to: b, radius } of pieces) {
    if (solid.kind === "box") worst = Math.max(worst, radius - gapToBox(solid, a, b, radius));
    else {
      const [s, t] = closest(a, b, solid.from, solid.to);
      const gap = (c: number) => a[c] + s * (b[c] - a[c]) - solid.from[c] - t * (solid.to[c] - solid.from[c]);
      worst = Math.max(worst, solid.radius + radius - Math.hypot(gap(0), gap(1), gap(2)));
    }
  }
  return worst;
}

/** How deep a probe that stands like this is in the worst of the solids, or 0 when it is clear of all. */
export function depthOf(probe: Probe, at: Vec, up: Vec, solids: Solid[]): number {
  const pieces = piecesOf(probe, at, up, CONTACT);
  return Math.max(0, ...solids.map((solid) => depthIn(pieces, solid)));
}

/** The solids that a probe on this point can touch at all, however it stands. */
export function inReach({ wide }: Probe, at: Vec, solids: Solid[]): Solid[] {
  const reach = Math.max(...wide.map(([upTo, radius]) => upTo + radius));
  const foot = { from: at, to: [at[0], at[1] + CONTACT, at[2]] as Vec, radius: reach };
  return solids.filter((solid) => depthIn([foot], solid) > 0);
}

/** The way to stand that is closest to `wanted` and touches nothing. Where there is no such way, the one that goes the least into something. */
export function leanClear(probe: Probe, at: Vec, wanted: Vec, solids: Solid[]): Vec {
  const same = (way: Vec) => way[0] * wanted[0] + way[1] * wanted[1] + way[2] * wanted[2];
  let order = inReach(probe, at, solids);
  let best = { way: wanted, depth: Infinity };
  for (const way of [wanted, ...[...WAYS].sort((a, b) => same(b) - same(a))]) {
    const pieces = piecesOf(probe, at, way, CONTACT);
    let depth = 0;
    const stop = order.find((solid) => (depth = Math.max(depth, depthIn(pieces, solid))) >= best.depth);
    if (stop) {
      // What was in the way here is likely to be in the way of the next one as well, so that one is tried first.
      order = [stop, ...order.filter((solid) => solid !== stop)];
      continue;
    }
    if (depth === 0) return way;
    best = { way, depth };
  }
  return best.way;
}

/** What a standing probe is for the next one: its thin shaft and its thick handle. */
export function solidsOf(probe: Probe, at: Vec, up: Vec): Solid[] {
  return piecesOf(probe, at, up, 0).map((piece): Solid => ({ kind: "capsule", ...piece }));
}
