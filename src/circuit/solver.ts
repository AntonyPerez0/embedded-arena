// Works out the voltage at every node of a network of resistors, diodes and supplies.
// Kirchhoff's current law gives one equation for each node, and Newton's method solves them together.

/** Node 0 is ground. Current is positive from `a` through the element to `b`. */
export type Element =
  | { kind: "resistor"; a: number; b: number; ohms: number }
  /** A junction (Shockley's equation) in series with a resistance. */
  | { kind: "diode"; a: number; b: number; saturation: number; thermal: number; ohms: number }
  /** Pulls node b towards `volts` above node a through a resistance. */
  | { kind: "source"; a: number; b: number; volts: number; ohms: number }
  /** Holds node b at `volts` above node a behind a resistance. It gives at most `limit` amps, and takes none back. */
  | { kind: "supply"; a: number; b: number; volts: number; ohms: number; limit: number };

/** Leakage from every node to ground, in siemens. It gives a node that nothing else holds a definite voltage. */
const LEAK = 1e-9;
/** The current that may be unaccounted for at a node, in amps. */
const TOLERANCE = 1e-10;

/** The current through an element at the voltage `v` from a to b, and how steeply it rises with it. */
function branch(e: Element, v: number): { amps: number; siemens: number } {
  if (e.kind === "resistor") return { amps: v / e.ohms, siemens: 1 / e.ohms };
  if (e.kind === "source") return { amps: (v + e.volts) / e.ohms, siemens: 1 / e.ohms };
  if (e.kind === "supply") {
    const amps = (v + e.volts) / e.ohms;
    if (amps <= 0) return { amps: 0, siemens: 0 };
    return amps >= e.limit ? { amps: e.limit, siemens: 0 } : { amps, siemens: 1 / e.ohms };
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
  return { amps: saturation * Math.expm1(junction / thermal), siemens: siemens / (1 + ohms * siemens) };
}

/** Solve the symmetric positive definite system m x = b in place. The answer replaces b. */
function solveLinear(m: Float64Array, b: Float64Array): void {
  const n = b.length;
  for (let k = 0; k < n; k++) {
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

/** The voltage of each node and the current through each element. */
export function solve(nodes: number, elements: Element[]): { volts: Float64Array; amps: Float64Array } {
  const n = nodes - 1;
  const amps = new Float64Array(elements.length);
  const matrix = new Float64Array(n * n);
  /** Fills in `amps`, `matrix` and the current that is left over at each node, and returns the largest one. */
  const evaluate = (volts: Float64Array, left: Float64Array) => {
    matrix.fill(0);
    for (let i = 0; i < n; i++) {
      left[i] = -LEAK * volts[i + 1];
      matrix[i * n + i] = LEAK;
    }
    elements.forEach((e, k) => {
      const at = branch(e, volts[e.a] - volts[e.b]);
      amps[k] = at.amps;
      const a = e.a - 1;
      const b = e.b - 1;
      if (a >= 0) {
        left[a] -= at.amps;
        matrix[a * n + a] += at.siemens;
      }
      if (b >= 0) {
        left[b] += at.amps;
        matrix[b * n + b] += at.siemens;
      }
      if (a >= 0 && b >= 0) {
        matrix[a * n + b] -= at.siemens;
        matrix[b * n + a] -= at.siemens;
      }
    });
    return left.reduce((sum, amp) => sum + amp * amp, 0);
  };
  let volts = new Float64Array(nodes);
  let left = new Float64Array(n);
  let error = evaluate(volts, left);
  for (let i = 0; i < 200 && error > TOLERANCE ** 2; i++) {
    const step = left.slice();
    solveLinear(matrix, step);
    // The full step overshoots where a diode starts to conduct. A small enough part of it always brings the currents closer to balance.
    let part = 1;
    let next: Float64Array<ArrayBuffer>;
    let nextLeft: Float64Array<ArrayBuffer>;
    let nextError: number;
    do {
      next = volts.map((v, node) => (node === 0 ? 0 : v + part * step[node - 1]));
      nextLeft = new Float64Array(n);
      nextError = evaluate(next, nextLeft);
      part /= 2;
    } while (nextError >= error && part > 1e-6);
    [volts, left, error] = [next, nextLeft, nextError];
  }
  return { volts, amps };
}
