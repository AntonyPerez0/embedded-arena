import { describe, expect, test } from "vitest";
import { PLUG, Wire, WIRE_RADIUS, type Pose, type Solid, type Vec } from "../../src/physics/wire.ts";

const BOX = { center: [0, 4.25, 0] as Vec, half: [82.5, 4.25, 27.3] as Vec };
const TABLE: Solid = { kind: "box", center: [0, -50, 0], half: [500, 50, 500], turn: 0 };
const SOLIDS: Solid[] = [{ kind: "box", ...BOX, turn: 0 }, TABLE];
const upright = (x: number, z: number, y = 8.5): Pose => ({ at: [x, y, z], up: [0, 1, 0] });
const lying = (x: number, z: number, way: number, y = PLUG.radius): Pose => ({ at: [x, y, z], up: [way, 0, 0] });

const pointsOf = (wire: Wire) => Array.from({ length: wire.points.length / 3 }, (_, i) => wire.point(i));
function settle(wire: Wire, solids = SOLIDS, limit = 4000) {
  let steps = 0;
  while (!wire.resting && steps++ < limit) wire.step(solids);
  expect(wire.resting).toBe(true);
  return steps;
}
/** The largest change of any link's length, as a part of it. */
const stretch = (wire: Wire) => {
  const points = pointsOf(wire);
  return Math.max(...points.slice(1).map((p, i) => Math.abs(Math.hypot(...p.map((v, c) => v - points[i][c])) / wire.links[i] - 1)));
};
/** How deep the axis of the wire is in the breadboard, all along it. */
const depth = (wire: Wire) => {
  const points = pointsOf(wire);
  let deepest = -Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    for (let t = 0; t <= 1; t += 0.1) {
      const p = points[i].map((v, c) => v + t * (points[i + 1][c] - v));
      deepest = Math.max(deepest, Math.min(...p.map((v, c) => BOX.half[c] - Math.abs(v - BOX.center[c]))));
    }
  }
  return deepest;
};
const plugged = (length: number, a: Pose, b: Pose, seed = 1) => {
  const wire = new Wire(length, [a, b], seed);
  wire.hold(0, a, true);
  wire.hold(1, b, true);
  return wire;
};

test("a wire between two holes comes to rest, keeps its length and does not enter the breadboard", () => {
  for (const [length, a, b] of [[50, upright(0, 14), upright(10, 14)], [100, upright(-30, 20), upright(30, -20)], [200, upright(-78, 24), upright(78, -24)]] as const) {
    const wire = plugged(length, a, b);
    // In a tight bend the first curve cuts a corner. The first step puts that right.
    wire.step(SOLIDS);
    expect(stretch(wire)).toBeLessThan(0.03);
    expect(settle(wire)).toBeLessThan(1500);
    expect(stretch(wire)).toBeLessThan(0.001);
    expect(depth(wire)).toBeLessThanOrEqual(0.001);
    // The plugs did not move.
    expect(Math.hypot(...wire.pose(0).at.map((v, i) => v - a.at[i]))).toBeLessThan(0.01);
    expect(wire.pose(1).up[1]).toBeCloseTo(1, 3);
    const rest = wire.points.slice();
    wire.step(SOLIDS);
    expect(wire.points).toEqual(rest);
  }
});

test("it hangs in an even arc that weight pulls down", () => {
  const wire = plugged(200, upright(-60, 0), upright(60, 0));
  settle(wire);
  const heights = pointsOf(wire).map((p) => p[1]);
  const top = Math.max(...heights);
  expect(top).toBeGreaterThan(8.5 + PLUG.length + 15);
  expect(heights[10]).toBeCloseTo(heights[heights.length - 11], 0);
  expect(top).toBeLessThan(90);
});

test("dropped across the breadboard, it lies on it and on the bench", () => {
  const wire = new Wire(150, [upright(0, -50, 40), upright(0, 60, 40)], 6);
  settle(wire);
  expect(depth(wire)).toBeLessThan(0.02 - WIRE_RADIUS + 0.4);
  const heights = pointsOf(wire).map((p) => p[1]);
  expect(Math.min(...heights)).toBeGreaterThan(WIRE_RADIUS - 0.05);
  expect(heights[0]).toBeCloseTo(PLUG.radius, 0);
  expect(heights[heights.length - 1]).toBeCloseTo(PLUG.radius, 0);
  expect(heights[Math.floor(heights.length / 2)]).toBeGreaterThan(8.5 + WIRE_RADIUS - 0.05);
  expect(stretch(wire)).toBeLessThan(0.001);
});

test("one that lies on the bench stays where it is", () => {
  const ends: [Pose, Pose] = [lying(-61, 60, 1), lying(61, 62, -1)];
  const wire = new Wire(100, ends, 3);
  settle(wire);
  for (const end of [0, 1] as const) expect(Math.hypot(...wire.pose(end).at.map((v, i) => v - ends[end].at[i]))).toBeLessThan(8);
});

test("friction holds a wire on a slope that it would otherwise slide down", () => {
  // A table that is tilted by gravity's direction is the same as a wire that is thrown: it slides, then stops.
  const wire = new Wire(100, [lying(-61, 60, 1), lying(61, 60, -1)], 3);
  settle(wire);
  const from = wire.point(10);
  wire.hold(0, lying(-61, 90, 1));
  for (let i = 0; i < 60; i++) wire.step([TABLE]);
  wire.hold(0, null);
  const moving = wire.point(1);
  settle(wire, [TABLE]);
  const to = wire.point(1);
  expect(Math.hypot(to[0] - moving[0], to[2] - moving[2])).toBeLessThan(12);
  expect(wire.point(10)).not.toEqual(from);
});

describe("in the hand", () => {
  test("the rest follows the end that is dragged, and a taut wire holds the hand back", () => {
    const wire = plugged(50, upright(0, 14), upright(10, 14));
    settle(wire);
    wire.hold(1, upright(200, 14, 20));
    let worst = 0;
    for (let i = 0; i < 480; i++) {
      wire.step(SOLIDS);
      worst = Math.max(worst, stretch(wire));
    }
    const { at } = wire.pose(1);
    expect(at[0]).toBeGreaterThan(45);
    expect(at[0]).toBeLessThan(50 + 2 * PLUG.length + 1);
    expect(worst).toBeLessThan(0.02);
    expect(Math.hypot(...wire.pose(0).at.map((v, i) => v - upright(0, 14).at[i]))).toBeLessThan(0.05);
  });

  test("pulled down through the breadboard, it stays above it", () => {
    const wire = new Wire(100, [upright(-20, 0, 30), upright(20, 0, 30)], 2);
    wire.hold(0, upright(-20, 60, 3));
    wire.hold(1, upright(-20, -60, 3));
    let deepest = -Infinity;
    for (let i = 0; i < 720; i++) {
      wire.step(SOLIDS);
      deepest = Math.max(deepest, depth(wire));
    }
    expect(deepest).toBeLessThan(0.3);
  });

  test("an end that is let go falls and comes to rest", () => {
    const wire = plugged(100, upright(0, 14), upright(30, 60, 40));
    for (let i = 0; i < 100; i++) wire.step(SOLIDS);
    wire.hold(1, null);
    settle(wire);
    expect(wire.pose(1).at[1]).toBeGreaterThan(-0.05);
    expect(wire.pose(1).at[1]).toBeLessThan(4);
  });
});

test("rounded and turned things are solid too", () => {
  const solids: Solid[] = [TABLE, { kind: "capsule", from: [0, 5, -40], to: [0, 5, 40], radius: 5 }];
  const wire = new Wire(150, [lying(-85, 0, 1, 20), lying(85, 0, -1, 20)], 1);
  settle(wire, solids);
  const above = (x: number) => Math.max(...pointsOf(wire).filter((p) => Math.abs(p[0] - x) < 4).map((p) => p[1]));
  expect(above(0)).toBeGreaterThan(10 + WIRE_RADIUS - 0.1);
  expect(above(0)).toBeLessThan(13);
  // A long bar through x = 40, z = 0 that is turned by an eighth: it passes x = 54 at z = -14.
  const bar: Solid = { kind: "box", center: [40, 5, 0], half: [40, 5, 3], turn: Math.PI / 4 };
  const across = new Wire(100, [lying(-7, -14, 1, 20), lying(115, -14, -1, 20)], 1);
  settle(across, [TABLE, bar]);
  const crest = pointsOf(across).reduce((a, b) => (b[1] > a[1] ? b : a));
  expect(crest[1]).toBeGreaterThan(10 + WIRE_RADIUS - 0.1);
  expect(Math.abs(crest[0] - 54)).toBeLessThan(10);
});

test("a wire that starts inside something is pushed out of it", () => {
  const pipe: Solid = { kind: "capsule", from: [0, 5, -40], to: [0, 5, 40], radius: 5 };
  const wire = new Wire(100, [lying(-61, 0, 1, 5.4), lying(61, 0, -1, 5.4)], 1);
  settle(wire, [TABLE, pipe]);
  for (const p of pointsOf(wire)) expect(Math.hypot(p[0], p[1] - 5)).toBeGreaterThan(5 + WIRE_RADIUS - 0.1);
});

test("waking it makes it move on, and the same start always gives the same end", () => {
  const run = () => {
    const wire = plugged(100, upright(-20, 14), upright(25, -14), 5);
    settle(wire);
    wire.wake();
    expect(wire.resting).toBe(false);
    settle(wire);
    return [...wire.points];
  };
  expect(run()).toEqual(run());
  const other = plugged(100, upright(-20, 14), upright(25, -14), 6);
  settle(other);
  expect([...other.points]).not.toEqual(run());
});

test("a wire curves the same way tomorrow: points of known wires, to a hundredth of a millimetre", () => {
  const at = (wire: Wire, ...which: number[]) => which.map((i) => wire.point(i).map((v) => Math.round(v * 100) / 100 + 0));
  const start = new Wire(100, [lying(-50, 40, 1), { at: [30, 12, 70], up: [-0.6, 0.8, 0] }], 4);
  expect(at(start, 0, 1, 5, 13, 21, 26, 27)).toMatchInlineSnapshot(`
    [
      [
        -50,
        1.27,
        40,
      ],
      [
        -36,
        1.27,
        40,
      ],
      [
        -31.9,
        5.67,
        54.59,
      ],
      [
        -19.75,
        29.47,
        71.16,
      ],
      [
        7.14,
        36.68,
        72.43,
      ],
      [
        21.6,
        23.2,
        70,
      ],
      [
        30,
        12,
        70,
      ],
    ]
  `);
  const box: Solid = { kind: "box", center: [10, 6, 55], half: [12, 6, 4], turn: 0.5 };
  settle(start, [TABLE, box]);
  expect(at(start, 0, 5, 13, 21, 27)).toMatchInlineSnapshot(`
    [
      [
        -50.19,
        1.27,
        35.99,
      ],
      [
        -43.32,
        0.89,
        65.15,
      ],
      [
        -22.69,
        0.7,
        88.4,
      ],
      [
        8.37,
        0.8,
        86.76,
      ],
      [
        36.43,
        1.27,
        67.71,
      ],
    ]
  `);
  const hung = plugged(75, upright(-14, 9), { at: [17, 8.5, -6], up: [0.05, 0.99874922, 0] }, 7);
  for (let i = 0; i < 25; i++) hung.step(SOLIDS);
  expect(at(hung, 3, 11, 18)).toMatchInlineSnapshot(`
    [
      [
        -13.73,
        30.39,
        8.91,
      ],
      [
        4.02,
        50.69,
        0.87,
      ],
      [
        17.77,
        30.37,
        -5.86,
      ],
    ]
  `);
  expect(settle(hung)).toMatchInlineSnapshot(`53`);
  expect(at(hung, 3, 11, 18)).toMatchInlineSnapshot(`
    [
      [
        -13.73,
        30.39,
        8.91,
      ],
      [
        4.03,
        50.69,
        0.88,
      ],
      [
        17.77,
        30.37,
        -5.86,
      ],
    ]
  `);
});

test("a wire that passes the edge of a box further away than its own radius does not touch it", () => {
  // 0.65 mm to the side of the edge and 0.65 mm above it is 0.92 mm away, and the wire is 0.7 mm thick from its axis.
  const edge: Solid = { kind: "box", center: [-50, -50, 0], half: [50, 50, 100], turn: 0 };
  const taut = (x: number, y: number) => plugged(60, { at: [x, y, -44], up: [0, 0, 1] }, { at: [x, y, 44], up: [0, 0, -1] });
  const step = (x: number, y: number, solids: Solid[]) => {
    const wire = taut(x, y);
    wire.step(solids);
    return [...wire.points];
  };
  expect(step(0.65, 0.65, [edge])).toEqual(step(0.65, 0.65, []));
  // At 0.4 mm and 0.4 mm it is 0.57 mm away, so the edge pushes it out, both sideways and up.
  const middle = (points: number[]) => points.slice(3 * Math.floor(points.length / 6), 3 * Math.floor(points.length / 6) + 2);
  const [x, y] = middle(step(0.4, 0.4, [edge]));
  const [freeX, freeY] = middle(step(0.4, 0.4, []));
  expect(x).toBeGreaterThan(freeX + 0.02);
  expect(y).toBeGreaterThan(freeY + 0.02);
});
