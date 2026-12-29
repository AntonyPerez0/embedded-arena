// Moves a network through time. Capacitors, coils and motors carry their state from one moment to the next, and the steps are as long as
// the accuracy allows: short after a switch, long when a curve flattens out.
import type { Element, Network } from "./solver.ts";

type Store = Extract<Element, { kind: "capacitor" | "coil" }>;

/** Each step is solved twice, first for this part of it and then for its end (an SDIRK method of second order). It is stable for any step. */
const GAMMA = 1 - Math.SQRT1_2;
/** The error that one step may make in a voltage or a current: this much, and this part of the value. */
const EXACT = { capacitor: 0.004, coil: 0.003 };
const RELATIVE = 0.004;
const SHORTEST = 1e-9;
const LONGEST = 0.05;
/** A motor changes its voltage only between two steps, so they stay short. */
const LONGEST_TURNING = 0.002;
/** What changes by less than this much in a second, in volts, amps or radians, is at rest. */
const STILL = 1e-5;

/** The charge of a capacitor in volts, or the current in a coil in amps. */
const stateOf = (store: Store) => (store.kind === "capacitor" ? store.volts : store.amps);
function setState(store: Store, value: number) {
  if (store.kind === "capacitor") store.volts = value;
  else store.amps = value;
}

/** Let a motor's current and its friction act on its shaft for some time. */
function turn(coil: Extract<Element, { kind: "coil" }>, amps: number, seconds: number): void {
  const { rotor } = coil;
  if (!rotor) return;
  const push = rotor.torque * amps;
  const { speed } = rotor;
  if (speed === 0 && Math.abs(push) <= rotor.friction) return;
  const drag = rotor.friction * Math.sign(speed || push);
  rotor.speed += ((push - drag) / rotor.inertia) * seconds;
  // Friction stops a shaft. It never turns it the other way.
  if (speed !== 0 && Math.sign(rotor.speed) !== Math.sign(speed) && Math.abs(push) <= rotor.friction) rotor.speed = 0;
  coil.emf = rotor.torque * rotor.speed;
}

/** True while a motor's shaft gets faster or slower. */
function isTurning(store: Store): boolean {
  if (store.kind !== "coil" || !store.rotor) return false;
  const { torque, friction, speed, inertia } = store.rotor;
  const push = torque * store.amps;
  if (speed === 0) return Math.abs(push) > friction;
  return Math.abs(push - friction * Math.sign(speed)) > STILL * inertia * 1000;
}

export class Transient {
  private readonly network: Network;
  private readonly stores: { element: Store; index: number }[];
  private readonly before: Float64Array;
  private next = 0;
  /** True when nothing changes until something is switched. */
  still = false;

  constructor(network: Network) {
    this.network = network;
    this.stores = network.elements.flatMap((element, index) => (element.kind === "capacitor" || element.kind === "coil" ? [{ element, index }] : []));
    this.before = new Float64Array(this.stores.length);
  }

  /** Solve for this very moment, after something was switched: charges and coil currents are what they were. */
  switched(): void {
    for (const { element } of this.stores) element.lag = 0;
    this.network.solve();
    // Start with a step in which nothing changes by much more than the error that is allowed.
    this.next = LONGEST;
    this.still = true;
    this.stores.forEach(({ element, index }) => {
      const rate = Math.abs(this.rate(element, index));
      this.next = Math.min(this.next, (4 * EXACT[element.kind]) / rate);
      if (rate > STILL || isTurning(element)) this.still = false;
    });
    this.next = Math.max(SHORTEST, this.next);
  }

  /** How fast a store's state changes now, in volts or amps for each second. */
  private rate(element: Store, index: number): number {
    if (element.kind === "capacitor") return this.network.amps[index] / element.farads;
    const { volts } = this.network;
    return (volts[element.a] - volts[element.b] - element.emf - element.ohms * element.amps) / element.henries;
  }

  /** Let `seconds` pass. `onStep` is told of each step, once the network is solved for its end. */
  advance(seconds: number, onStep: (seconds: number) => void): void {
    let left = seconds;
    while (left > 0) {
      if (this.still) return onStep(left);
      const isLast = this.next >= left;
      const step = isLast ? left : this.next;
      const error = this.attempt(step);
      if (error > 1 && step > SHORTEST) {
        this.next = Math.max(SHORTEST, step * Math.max(0.1, 0.8 / Math.sqrt(error)));
        continue;
      }
      const longest = this.stores.some(({ element }) => "rotor" in element) ? LONGEST_TURNING : LONGEST;
      const wanted = step * Math.min(4, 0.8 / Math.sqrt(Math.max(1e-6, error)));
      // A last step that was cut short says little about how long the next may be.
      this.next = Math.max(SHORTEST, Math.min(longest, isLast ? Math.max(wanted, this.next) : wanted));
      left = isLast ? 0 : left - step;
      onStep(step);
    }
  }

  /** Move on by one step. When its error, as a part of the one allowed, is above one, everything stays as it was. */
  private attempt(step: number): number {
    const { network, stores, before } = this;
    stores.forEach(({ element }, i) => {
      before[i] = stateOf(element);
      element.lag = (GAMMA * step) / (element.kind === "capacitor" ? element.farads : element.henries);
    });
    /** The state at the end of a part of the step: what the element started that part with, and what it gained in it. */
    const reached = ({ element, index }: (typeof stores)[number]) => (element.kind === "capacitor" ? element.volts + element.lag * network.amps[index] : network.amps[index]);
    network.solve();
    const early = stores.map(reached);
    stores.forEach(({ element }, i) => setState(element, before[i] + ((1 - GAMMA) / GAMMA) * (early[i] - before[i])));
    network.solve();
    let worst = 0;
    const late = stores.map(reached);
    stores.forEach(({ element }, i) => {
      // A method of first order would have ended here. The difference is more than the error of this one.
      const simple = before[i] + (early[i] - before[i]) / GAMMA;
      worst = Math.max(worst, Math.abs(late[i] - simple) / (EXACT[element.kind] + RELATIVE * Math.abs(late[i])));
    });
    if (worst > 1 && step > SHORTEST) {
      stores.forEach(({ element }, i) => setState(element, before[i]));
      return worst;
    }
    this.still = true;
    stores.forEach(({ element, index }, i) => {
      setState(element, late[i]);
      if (element.kind === "coil") turn(element, late[i], step);
      if (Math.abs(this.rate(element, index)) > STILL || isTurning(element)) this.still = false;
    });
    return worst;
  }
}
