import { expect, test } from "vitest";
import { Network, type Element } from "../../src/circuit/solver.ts";
import { Transient } from "../../src/circuit/transient.ts";

test("a change that is quicker than the shortest step still happens, and time goes on", () => {
  // 1 nF behind 0.03 ohm is charged within 30 picoseconds.
  const capacitor: Element = { kind: "capacitor", a: 1, b: 0, farads: 1e-9, ohms: 0.02, volts: 0, lag: 0 };
  const transient = new Transient(new Network(2, [{ kind: "source", a: 0, b: 1, volts: 3.3, ohms: 0.01 }, capacitor]));
  transient.switched();
  let steps = 0;
  let first = 0;
  transient.advance(1e-6, () => {
    if (steps++ === 0) first = capacitor.volts;
    if (steps > 1000) throw new Error("it goes nowhere");
  });
  expect(first).toBeGreaterThan(3);
  expect(capacitor.volts).toBeCloseTo(3.3, 4);
});

test("a shaft starts to turn only when it is pushed harder than friction holds it", () => {
  const still = (friction: number) => {
    // Half an amp flows and stays: half a volt at the winding's one ohm. It pushes with exactly 1 Nm.
    const coil: Element = { kind: "coil", a: 1, b: 0, henries: 1, ohms: 1, amps: 0.5, emf: 0, lag: 0, rotor: { torque: 2, inertia: 1, friction, speed: 0 } };
    const transient = new Transient(new Network(2, [{ kind: "source", a: 0, b: 1, volts: 1, ohms: 1 }, coil]));
    transient.switched();
    return transient.still;
  };
  expect([still(1.001), still(1), still(0.999)]).toEqual([true, true, false]);
});

test("what changes by a hundred thousandth in a second is at rest, and what changes faster is not", () => {
  const still = (amps: number) => {
    // A shorted winding of 1 ohm and 1 henry loses as many amps in a second as flow in it.
    const transient = new Transient(new Network(2, [{ kind: "coil", a: 0, b: 0, henries: 1, ohms: 1, amps, emf: 0, lag: 0 }]));
    transient.switched();
    return transient.still;
  };
  expect([still(1e-5), still(-1e-5), still(1.01e-5)]).toEqual([true, true, false]);
});

test("steps grow at most fourfold while a curve flattens out", () => {
  const steps: number[] = [];
  const capacitor: Element = { kind: "capacitor", a: 1, b: 0, farads: 1e-6, ohms: 0.02, volts: 0, lag: 0 };
  const transient = new Transient(new Network(2, [{ kind: "source", a: 0, b: 1, volts: 3.3, ohms: 1000 }, capacitor]));
  transient.switched();
  transient.advance(1, (step) => steps.push(step));
  expect(Math.max(...steps.slice(1, -1).map((step, i) => step / steps[i]))).toBeCloseTo(4, 6);
});
