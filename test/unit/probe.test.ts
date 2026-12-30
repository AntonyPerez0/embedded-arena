import { describe, expect, test } from "vitest";
import { TIP, WAYS, depthOf, gapToBox, inReach, leanClear, solidsOf } from "../../src/physics/probe.ts";
import type { Solid, Vec } from "../../src/physics/wire.ts";

const board: Solid = { kind: "box", center: [0, -5, 0], half: [80, 5, 27], turn: 0 };
/** The body of an LED in c30 and c31, seen from d30: 1.27 mm to the right, and one hole nearer to the learner. */
const led: Solid = { kind: "capsule", from: [1.27, 6.3, 2.14], to: [1.27, 9.8, 2.14], radius: 2.7 };
const at: Vec = [0, 0.2, 0];
const towards: Vec = [0, Math.cos(0.4), Math.sin(0.4)];
const angle = (a: Vec, b: Vec) => (Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180) / Math.PI;

describe("a probe on a hole", () => {
  test("stands as it wants to where nothing is near", () => {
    expect(leanClear(TIP.probe, at, towards, [board])).toEqual(towards);
  });

  test("leans away from an LED in the next holes, and no further than it has to", () => {
    expect(depthOf(TIP.probe, at, towards, [board, led])).toBeGreaterThan(2);
    const way = leanClear(TIP.probe, at, towards, [board, led]);
    expect(Math.hypot(...way)).toBeCloseTo(1, 9);
    expect(depthOf(TIP.probe, at, way, [board, led])).toBe(0);
    expect(angle(way, towards)).toBeGreaterThan(20);
    expect(angle(way, towards)).toBeLessThan(60);
  });

  test("leaves room for the one that is there already, with its thick handle too", () => {
    const first = leanClear(TIP.probe, at, towards, [board, led]);
    const taken = solidsOf(TIP.probe, at, first);
    expect(taken.map((solid) => solid.kind === "capsule" && [Math.hypot(...solid.from.map((v, i) => v - at[i])), Math.hypot(...solid.to.map((v, i) => v - at[i])), solid.radius].map((v) => Math.round(v * 10) / 10)))
      .toEqual([[0, 14.6, 1], [14.6, 21.4, 3], [21.4, 24.3, 5.6], [24.3, 62, 4]]);
    const next: Vec = [2.54, 0.2, 0];
    expect(depthOf(TIP.probe, next, first, taken)).toBeGreaterThan(1);
    const second = leanClear(TIP.probe, next, towards, [board, led, ...taken]);
    expect(depthOf(TIP.probe, next, second, [board, led, ...taken])).toBe(0);
  });

  test("does the best it can where every way is blocked", () => {
    const wall = (x: number): Solid => ({ kind: "box", center: [x, 30, 0], half: [40, 60, 100], turn: 0 });
    // A slot that is narrower than the handle: along it, the handle is 1 mm into both walls and the guard more.
    const slot = [wall(-43), wall(43)];
    const way = leanClear(TIP.probe, at, [Math.sin(0.4), Math.cos(0.4), 0], slot);
    expect(way[0]).toBeCloseTo(0, 9);
    expect(depthOf(TIP.probe, at, way, slot)).toBeCloseTo(2.6, 6);
    // Every slant along the slot is as deep as every other. Of those it takes the one closest to what it wants, which is upright.
    expect(angle(way, [0, 1, 0])).toBeCloseTo(0, 6);
  });

  test("looks no further once it stands clear", () => {
    let looks = 0;
    const far: Solid = { kind: "capsule", from: [50, 0, 0], to: [50, 40, 0], radius: 2 };
    const watched = new Proxy(far, { get: (solid, key) => (key === "kind" && looks++, Reflect.get(solid, key)) });
    expect(leanClear(TIP.probe, at, towards, [watched])).toEqual(towards);
    // One look to see that it is in reach, and one for each of the four thicknesses of the probe, for one way to stand.
    expect(looks).toBe(5);
  });

  test("may touch what it measures with its thin end, but not with more", () => {
    const pin = (y: number): Solid => ({ kind: "capsule", from: [0, 0, 0], to: [0, y, 0], radius: 0.3 });
    expect(depthOf(TIP.probe, [0, 0, 0], [0, 1, 0], [pin(1.5)])).toBe(0);
    expect(depthOf(TIP.probe, [0, 0, 0], [0, 1, 0], [pin(2)])).toBeCloseTo(0.3, 6);
    // The end of the handle counts as well.
    expect(depthOf(TIP.probe, [0, 0, 0], [0, 1, 0], [{ kind: "box", center: [0, 70, 0], half: [9, 4.5, 9], turn: 0 }])).toBeCloseTo(0.5, 6);
  });

  test("can stand upright, or at 12 slants in 24 directions, each of them once", () => {
    expect(new Set(WAYS.map((way) => way.map((v) => (v + 0).toFixed(6).replace("-0.000000", "0.000000")).join())).size).toBe(289);
    expect(WAYS).toHaveLength(289);
    for (const way of WAYS) expect(Math.hypot(...way)).toBeCloseTo(1, 9);
    const slants = [...new Set(WAYS.map((way) => Math.round(angle(way, [0, 1, 0]))))].sort((a, b) => a - b);
    expect(slants).toEqual([0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72]);
  });

  test("tries first what was in the way the last time, among forty posts that leave no way", () => {
    let looks = 0;
    const posts = Array.from({ length: 40 }, (_, i): Solid => {
      const post: Solid = { kind: "box", center: [9 * Math.cos((i * Math.PI) / 20), 30, 9 * Math.sin((i * Math.PI) / 20)], half: [3, 30, 3], turn: 0 };
      return new Proxy(post, { get: (solid, key) => (key === "half" && looks++, Reflect.get(solid, key)) });
    });
    leanClear(TIP.probe, at, towards, posts);
    // Without that it takes 2.5 times as many, and a learner who carries a motor past a crowded board sees it stutter.
    expect(looks).toBeLessThan(9000);
  });

  test("takes the clear way that is closest to the one it wants, wherever that points", () => {
    const post = (x: number, z: number): Solid => ({ kind: "capsule", from: [x, 0, z], to: [x, 40, z], radius: 1.5 });
    for (const [x, y, z] of [[0.5, 0.8, 0.2], [-0.3, 0.7, 0.6], [0.1, 0.9, -0.5], [-0.6, 0.6, -0.3], [0.7, 0.4, 0.5]]) {
      const size = Math.hypot(x, y, z);
      const wanted: Vec = [x / size, y / size, z / size];
      // A post stands where the probe wants to be.
      const solids = [board, post(wanted[0] * 14, wanted[2] * 14)];
      expect(depthOf(TIP.probe, at, wanted, solids)).toBeGreaterThan(0);
      const nearest = Math.min(...WAYS.filter((way) => depthOf(TIP.probe, at, way, solids) === 0).map((way) => angle(way, wanted)));
      const way = leanClear(TIP.probe, at, wanted, solids);
      expect(depthOf(TIP.probe, at, way, solids)).toBe(0);
      expect(angle(way, wanted)).toBeCloseTo(nearest, 6);
    }
  });

  test("goes as deep into a solid as the two overlap", () => {
    const up: Vec = [0, 1, 0];
    const box = (center: Vec, half: Vec): Solid => ({ kind: "box", center, half, turn: 0 });
    // A box that only the lowest place of the shaft reaches, one that only the guard does, and a small one in the middle of the handle.
    expect(depthOf(TIP.probe, [0, 0, 0], up, [box([0, -5, 0], [9, 7.5, 9])])).toBeCloseTo(0.5, 9);
    expect(depthOf(TIP.probe, [0, 0, 0], up, [box([10, 23, 0], [5, 0.4, 5])])).toBeCloseTo(0.6, 9);
    expect(depthOf(TIP.probe, [0, 0, 0], up, [box([6, 43, 0], [3, 1.2, 3])])).toBeCloseTo(1, 9);
    // The same with round ones that lie askew, from a place that is not the middle.
    const rod: Solid = { kind: "capsule", from: [7, 30, -9], to: [7, 34, 11], radius: 1.5 };
    expect(depthOf(TIP.probe, [2, 0, 1], up, [rod])).toBeCloseTo(0.5, 9);
    expect(depthOf(TIP.probe, [2, 0, 1], up, [{ ...rod, from: [-8, 30, 5], to: [12, 33, 5] }])).toBeCloseTo(1.5, 9);
    const leaning: Vec = [0.6, 0.8, 0];
    expect(depthOf(TIP.probe, [1, 2, 3], leaning, [{ kind: "capsule", from: [19, 26, 0], to: [19, 26, 6], radius: 1 }])).toBeCloseTo(5, 9);
    // The worst counts.
    expect(depthOf(TIP.probe, [2, 0, 1], up, [rod, { ...rod, radius: 2 }])).toBeCloseTo(1, 9);
  });

  test("is as thick as the one that is drawn, at every height", () => {
    // From the outlines in buildTip in src/bench/instruments.ts.
    expect(TIP).toEqual({
      probe: { length: 62, radius: 4, wide: [[14.6, 1], [21.4, 3], [24.3, 5.6], [62, 4]] },
      hook: { length: 40, radius: 2.6, wide: [[3.6, 0.8], [17, 1.5], [40, 2.8]] },
      clip: { length: 40, radius: 4, wide: [[4.4, 1], [13, 2.9], [15, 4.7], [40, 3.6]] },
    });
  });

  test("feels a thin plate at any height", () => {
    for (const height of [3.1, 17, 23.3, 40.7, 61.9]) {
      const plate: Solid = { kind: "box", center: [5.5, height, 0], half: [5, 1e-9, 2], turn: 0 };
      const thick = TIP.probe.wide.find(([upTo]) => height < upTo)![1];
      expect(depthOf(TIP.probe, [0, 0, 0], [0, 1, 0], [plate])).toBeCloseTo(thick - 0.5, 2);
    }
  });

  test("counts what it can reach, however it stands, and nothing else", () => {
    const ball = (x: number, y: number, z: number): Solid => ({ kind: "capsule", from: [x, y, z], to: [x, y + 1e-6, z], radius: 1 });
    const place: Vec = [10, 20, 30];
    // The end of the probe's handle comes 66 mm far, and that of the hook, which is thicker than its lead, 42.8 mm.
    for (const [tip, reach] of [[TIP.probe, 66], [TIP.hook, 42.8]] as const) {
      const near = [ball(10 + reach + 0.5, 20, 30), ball(10 - reach - 0.5, 20, 30), ball(10, 20, 30 + reach + 0.5), ball(10, 20, 30 - reach - 0.5), ball(10, 20 + reach + 3.5, 30)];
      const far = [ball(10 + reach + 1.5, 20, 30), ball(10 - reach - 1.5, 20, 30), ball(10, 20, 30 + reach + 1.5), ball(10, 20, 30 - reach - 1.5), ball(10, 20 + reach + 4.5, 30), ball(10, 20 - reach - 1.5, 30)];
      expect(inReach(tip, place, [...far, ...near])).toEqual(near);
    }
  });
});

describe("the gap between a straight piece and a box", () => {
  const box: Extract<Solid, { kind: "box" }> = { kind: "box", center: [3, -2, 5], half: [4, 2, 3], turn: 0 };

  test("is as small as at the closest of many places along it", () => {
    let seed = 5;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5;
    let [apart, through] = [0, 0];
    for (let i = 0; i < 900; i++) {
      const turned = { ...box, turn: i % 3 ? random() * 6 : 0 };
      const size = i % 2 ? 24 : 1.5;
      const middle: Vec = [3 + random() * 14, -2 + random() * 8, 5 + random() * 12];
      const [a, b] = [1, -1].map(() => middle.map((v) => v + random() * size) as Vec);
      const at = (s: number) => {
        // The gap at one place: the way to the box's surface, in the box's own directions.
        const [x, y, z] = a.map((v, c) => v + s * (b[c] - v) - turned.center[c]);
        const [cos, sin] = [Math.cos(turned.turn), Math.sin(turned.turn)];
        const over = [cos * x - sin * z, y, sin * x + cos * z].map((v, c) => Math.abs(v) - turned.half[c]);
        const most = Math.max(...over);
        return most > 0 ? Math.hypot(...over.map((v) => Math.max(0, v))) : most;
      };
      const least = Math.min(...Array.from({ length: 1001 }, (_, k) => at(k / 1000)));
      const gap = gapToBox(turned, a, b);
      expect(Math.abs(gap - least)).toBeLessThan(size / 1000);
      if (least > 0) apart++;
      else through++;
      // With a limit it may stop early, but it never says that something close is far.
      const limited = gapToBox(turned, a, b, 2);
      if (gap <= 2) expect(limited).toBe(gap);
      else expect(limited).toBeGreaterThan(2);
    }
    expect(apart).toBeGreaterThan(100);
    expect(through).toBeGreaterThan(100);
  });

  test("is found to 1 / 24576 of the length of the piece where it falls and grows steeply", () => {
    // A plate that is 1 mm thick, a third of the way up. After 12 halvings the search is that close to a third, and not closer.
    const plate = { ...box, center: [0, 2, 0] as Vec, half: [5, 0.5, 5] as Vec };
    expect(gapToBox(plate, [0, 0, 0], [0, 6, 0])).toBeCloseTo(-0.5 + 6 / 24576, 9);
  });

  test("is exact at the ends of the piece", () => {
    expect(gapToBox(box, [3, 0.25, 5], [3, 9, 5])).toBe(0.25);
    expect(gapToBox(box, [3, 9, 5], [3, 0.25, 5])).toBe(0.25);
  });

  test("is not worked out for a box that is seen at once to be too far away", () => {
    // 10 mm along the box, 15 mm over it: from the middle alone, it is at least 10 mm away.
    const [a, b]: [Vec, Vec] = [[-2, 15, 5], [8, 15, 5]];
    expect(gapToBox(box, a, b, 9.5)).toBe(10);
    expect(gapToBox(box, a, b, 10)).toBe(15);
  });
});
