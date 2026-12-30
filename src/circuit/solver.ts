// Works out the voltage at every node of a network of parts at one moment.
// Kirchhoff's current law gives one equation for each node, and Newton's method solves them together. transient.ts moves the network through time.

/** Node 0 is ground. Current is positive from `a` through the element to `b`. */
export type Element =
  | { kind: "resistor"; a: number; b: number; ohms: number }
  /** A junction (Shockley's equation) in series with a resistance. */
  | { kind: "diode"; a: number; b: number; saturation: number; thermal: number; ohms: number }
  /** Pulls node b towards `volts` above node a through a resistance. With a `limit`, the current levels off towards that many amps either way. */
  | { kind: "source"; a: number; b: number; volts: number; ohms: number; limit?: number }
  /** Holds node b at `volts` above node a behind a resistance. It gives at most `limit` amps, and takes none back. */
  | { kind: "supply"; a: number; b: number; volts: number; ohms: number; limit: number }
  /** Carries nothing while the voltage from a to b is between `low` and `high`, and is a resistance beyond them. */
  | { kind: "clamp"; a: number; b: number; low: number; high: number; ohms: number }
  /** `volts` is its charge, and `ohms` its series resistance. `lag` is for the step in time: how many volts one amp adds in it. */
  | { kind: "capacitor"; a: number; b: number; farads: number; ohms: number; volts: number; lag: number }
  /** A winding. `amps` flow in it. `emf` is the voltage that a turning motor makes against the current. `lag`: the amps that one volt adds in a step. */
  | { kind: "coil"; a: number; b: number; henries: number; ohms: number; amps: number; emf: number; lag: number; rotor?: Rotor }
  /** An NPN transistor (Ebers and Moll's equations). a is the collector, b the emitter. */
  | { kind: "npn"; a: number; b: number; gate: number; saturation: number; gain: number }
  /** An N-channel MOSFET. a is the drain, b the source. `strength` is in amps per volt squared. */
  | { kind: "mosfet"; a: number; b: number; gate: number; threshold: number; strength: number };
/** What a motor's coil turns. `torque` is in newton metres for each amp, `inertia` in kg m², `friction` in newton metres, `speed` in radians a second. */
export type Rotor = { torque: number; inertia: number; friction: number; speed: number };

/** Leakage from every node to ground, in siemens. It gives a node that nothing else holds a definite voltage. */
const LEAK = 1e-9;
/** The current that may be unaccounted for at a node, in amps. */
const TOLERANCE = 1e-10;
const ROUNDING = 1e-8;
/** No voltage changes by more than this in one step of the search. */
const FARTHEST = 10;
const QUICK = 40;
/** kT/q at room temperature. */
const THERMAL = 0.02585;
/** A transistor conducts this much worse when it is used backwards. */
const REVERSE_GAIN = 0.7;
/** Beyond this many thermal voltages a junction's curve goes on as a straight line, so that a first guess cannot overflow. */
const STEEPEST = 36;

/** The current through an element with two ends at the voltage `v` from a to b, and how steeply it rises with it. */
function branch(e: Exclude<Element, { gate: number }>, v: number, out: { amps: number; siemens: number }): void {
  switch (e.kind) {
    case "resistor":
      out.siemens = 1 / e.ohms;
      out.amps = v * out.siemens;
      return;
    case "source":
      out.siemens = 1 / e.ohms;
      out.amps = (v + e.volts) * out.siemens;
      if (e.limit !== undefined) {
        const level = Math.tanh(out.amps / e.limit);
        out.amps = e.limit * level;
        out.siemens *= 1 - level * level;
      }
      return;
    case "supply":
      out.amps = (v + e.volts) / e.ohms;
      out.siemens = 1 / e.ohms;
      if (out.amps <= 0) out.amps = out.siemens = 0;
      else if (out.amps >= e.limit) {
        out.amps = e.limit;
        out.siemens = 0;
      }
      return;
    case "clamp":
      out.siemens = v > e.high || v < e.low ? 1 / e.ohms : 0;
      out.amps = (v - (v > e.high ? e.high : e.low)) * out.siemens;
      return;
    case "capacitor":
      out.siemens = 1 / (e.ohms + e.lag);
      out.amps = (v - e.volts) * out.siemens;
      return;
    case "coil":
      out.siemens = e.lag / (1 + e.lag * e.ohms);
      out.amps = (e.amps + e.lag * (v - e.emf)) / (1 + e.lag * e.ohms);
      return;
  }
  // Find the junction's part of v. Newton's method converges from above, because the current curves upwards.
  const { saturation, thermal, ohms } = e;
  let junction = v > 0 ? Math.min(v, thermal * Math.log1p(v / ohms / saturation)) : v;
  let siemens = 0;
  for (let i = 0; i < 50; i++) {
    const grown = saturation * Math.exp(junction / thermal);
    siemens = grown / thermal;
    const step = (junction + ohms * (grown - saturation) - v) / (1 + ohms * siemens);
    junction -= step;
    if (Math.abs(step) < 1e-13) break;
  }
  out.amps = saturation * Math.expm1(junction / thermal);
  out.siemens = siemens / (1 + ohms * siemens);
}

/** e to the x less one, and its slope. */
function growth(x: number): [value: number, slope: number] {
  if (x < STEEPEST) return [Math.expm1(x), Math.exp(x)];
  const top = Math.exp(STEEPEST);
  return [top * (1 + x - STEEPEST) - 1, top];
}

/** The currents into the first end and the gate of a transistor, and how each rises with the voltages of the gate and the first end above the other end. */
type Triode = { amps: number; gateAmps: number; byGate: number; byEnd: number; gateByGate: number; gateByEnd: number };
function triode(e: Extract<Element, { gate: number }>, gate: number, end: number): Triode {
  if (e.kind === "npn") {
    const [forward, forwardSlope] = growth(gate / THERMAL);
    const [reverse, reverseSlope] = growth((gate - end) / THERMAL);
    const [f, r] = [(e.saturation * forwardSlope) / THERMAL, (e.saturation * reverseSlope) / THERMAL];
    const back = 1 + 1 / REVERSE_GAIN;
    return {
      amps: e.saturation * (forward - back * reverse), byGate: f - back * r, byEnd: back * r,
      gateAmps: e.saturation * (forward / e.gain + reverse / REVERSE_GAIN), gateByGate: f / e.gain + r / REVERSE_GAIN, gateByEnd: -r / REVERSE_GAIN,
    };
  }
  // The channel works both ways round: its source is whichever end is lower.
  const turned = end < 0;
  const over = Math.max(0, (turned ? gate - end : gate) - e.threshold);
  const across = Math.abs(end);
  const [amps, byOver, byAcross] = across < over
    ? [e.strength * (over - across / 2) * across, e.strength * across, e.strength * (over - across)]
    : [(e.strength * over * over) / 2, e.strength * over, 0];
  return { amps: turned ? -amps : amps, byGate: turned ? -byOver : byOver, byEnd: turned ? byAcross + byOver : byAcross, gateAmps: 0, gateByGate: 0, gateByEnd: 0 };
}

/** Solve the system m x = b in place. The answer replaces b. */
function solveLinear(m: Float64Array, b: Float64Array): void {
  const n = b.length;
  for (let k = 0; k < n; k++) {
    let pivot = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(m[i * n + k]) > Math.abs(m[pivot * n + k])) pivot = i;
    if (pivot !== k) {
      for (let j = k; j < n; j++) [m[k * n + j], m[pivot * n + j]] = [m[pivot * n + j], m[k * n + j]];
      [b[k], b[pivot]] = [b[pivot], b[k]];
    }
    for (let i = k + 1; i < n; i++) {
      const factor = m[i * n + k] / m[k * n + k];
      if (factor === 0) continue;
      for (let j = k; j < n; j++) m[i * n + j] -= factor * m[k * n + j];
      b[i] -= factor * b[k];
    }
  }
  for (let k = n - 1; k >= 0; k--) {
    for (let j = k + 1; j < n; j++) b[k] -= m[k * n + j] * b[j];
    b[k] /= m[k * n + k];
  }
}

/** A network whose elements may change between two solutions. */
export class Network {
  readonly elements: Element[];
  /** The voltage of each node in the last solution. The next one starts its search from here. */
  volts: Float64Array;
  /** The current through each element, and into the gate or base of each transistor. */
  readonly amps: Float64Array;
  readonly gateAmps: Float64Array;
  private readonly size: number;
  private readonly matrix: Float64Array;
  private left: Float64Array;
  private nextVolts: Float64Array;
  private nextLeft: Float64Array;
  /** Where each supply is: -1 when it gives nothing, 1 at its limit, and 0 in between. */
  private readonly regions: Int8Array;
  private readonly at = { amps: 0, siemens: 0 };

  constructor(nodes: number, elements: Element[]) {
    this.elements = elements;
    this.size = nodes - 1;
    this.volts = new Float64Array(nodes);
    this.nextVolts = new Float64Array(nodes);
    this.amps = new Float64Array(elements.length);
    this.gateAmps = new Float64Array(elements.length);
    this.regions = new Int8Array(elements.length);
    this.matrix = new Float64Array(this.size ** 2);
    this.left = new Float64Array(this.size);
    this.nextLeft = new Float64Array(this.size);
  }

  /** `current` flows from node a to node b, and rises by `siemens` for each volt of node `by`. Node 0 has no equation. */
  private slope(a: number, b: number, by: number, siemens: number): void {
    if (by === 0) return;
    if (a > 0) this.matrix[(a - 1) * this.size + by - 1] += siemens;
    if (b > 0) this.matrix[(b - 1) * this.size + by - 1] -= siemens;
  }

  /**
   * A supply's voltage changes only in the narrow range between no current and its limit. A whole step can jump from one side of that range to
   * the other and back for ever, so the quick search makes it stop inside once. Returns true when it did.
   */
  private stopInside(k: number, e: Extract<Element, { kind: "supply" }>, v: number): boolean {
    const amps = (v + e.volts) / e.ohms;
    const region = amps <= 0 ? -1 : amps >= e.limit ? 1 : 0;
    const jumped = region * this.regions[k] === -1;
    this.regions[k] = jumped ? 0 : region;
    return jumped;
  }

  /** Fills in the currents, the matrix and the current that is left over at each node, and returns the sum of its squares, or more while a supply is held inside its range. */
  private evaluate(volts: Float64Array, left: Float64Array, careful: boolean): number {
    const { size: n, matrix, elements, amps, at } = this;
    let jumped = false;
    matrix.fill(0);
    for (let i = 0; i < n; i++) {
      left[i] = -LEAK * volts[i + 1];
      matrix[i * n + i] = LEAK;
    }
    for (let k = 0; k < elements.length; k++) {
      const e = elements[k];
      const { a, b } = e;
      if ("gate" in e) {
        const { gate } = e;
        const t = triode(e, volts[gate] - volts[b], volts[a] - volts[b]);
        amps[k] = t.amps;
        this.gateAmps[k] = t.gateAmps;
        this.slope(a, b, gate, t.byGate);
        this.slope(a, b, a, t.byEnd);
        this.slope(a, b, b, -t.byGate - t.byEnd);
        this.slope(gate, b, gate, t.gateByGate);
        this.slope(gate, b, a, t.gateByEnd);
        this.slope(gate, b, b, -t.gateByGate - t.gateByEnd);
        if (gate > 0) left[gate - 1] -= t.gateAmps;
        if (b > 0) left[b - 1] += t.gateAmps;
      } else {
        const v = volts[a] - volts[b];
        if (!careful && e.kind === "supply" && this.stopInside(k, e, v)) {
          jumped = true;
          at.siemens = 1 / e.ohms;
          at.amps = (v + e.volts) * at.siemens;
        } else branch(e, v, at);
        amps[k] = at.amps;
        this.slope(a, b, a, at.siemens);
        this.slope(a, b, b, -at.siemens);
      }
      if (a > 0) left[a - 1] -= amps[k];
      if (b > 0) left[b - 1] += amps[k];
    }
    let error = jumped ? 1 : 0;
    for (let i = 0; i < n; i++) error += left[i] ** 2;
    return error;
  }

  solve(): void {
    const start = this.volts.slice();
    // Whole steps nearly always arrive within a few rounds. Around some corners they go in circles, and then only a careful search gets there.
    if (this.search(QUICK, false)) return;
    this.volts.set(start);
    this.search(200, true);
  }

  /** Look for the voltages at which all currents balance. When it is careful, it takes only as much of each step as brings them closer to that. */
  private search(rounds: number, careful: boolean): boolean {
    let error = this.evaluate(this.volts, this.left, careful);
    for (let i = 0; i < rounds && error > TOLERANCE ** 2; i++) {
      const step = this.left.slice();
      solveLinear(this.matrix, step);
      // A node that hardly anything holds would jump by thousands of volts, past every curve that could stop it.
      for (let k = 0; k < this.size; k++) step[k] = Math.max(-FARTHEST, Math.min(FARTHEST, step[k]));
      let part = 1;
      let next: number;
      do {
        for (let k = 0; k < this.size; k++) this.nextVolts[k + 1] = this.volts[k + 1] + part * step[k];
        next = this.evaluate(this.nextVolts, this.nextLeft, careful);
        part /= 2;
      } while (careful && next >= error && part > 1e-6);
      [this.volts, this.nextVolts] = [this.nextVolts, this.volts];
      [this.left, this.nextLeft] = [this.nextLeft, this.left];
      // This little can be rounding, which no step makes smaller. More than that is a corner in some curve, and the search goes on from behind it.
      if (next >= error && error < ROUNDING ** 2) return true;
      error = next;
    }
    return error <= TOLERANCE ** 2;
  }
}

/** The voltage of each node and the current through each element. */
export function solve(nodes: number, elements: Element[]): { volts: Float64Array; amps: Float64Array } {
  const network = new Network(nodes, elements);
  network.solve();
  return network;
}
