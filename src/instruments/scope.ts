// A two-channel oscilloscope: finds the trigger in what was recorded, and cuts out what its screen shows.
import type { Trace } from "./trace.ts";

/** A screen is ten divisions wide, and this many columns. The trigger is in the middle. */
export const DIVISIONS = 10;
export const COLUMNS = 500;
export const TIMEBASES = [1e-6, 2e-6, 5e-6, 1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3, 1e-2, 2e-2, 5e-2, 0.1, 0.2, 0.5];
export const VOLTS_PER_DIVISION = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20];

export type ScopeSettings = {
  secondsPerDivision: number;
  source: 1 | 2;
  rising: boolean;
  level: number;
  /** Auto draws also without a trigger. Normal waits for one. Single stops after the first. */
  mode: "auto" | "normal" | "single";
  running: boolean;
};
export type Measures = { low: number; high: number; mean: number; hertz: number };
export type ScopeFrame = {
  /** For each channel the lowest and highest voltage of each column, or null when its probe touches nothing. */
  channels: [Float32Array<ArrayBuffer> | null, Float32Array<ArrayBuffer> | null];
  measures: [Measures | null, Measures | null];
  secondsPerDivision: number;
  triggered: boolean;
  /** A single shot was taken, and the scope waits for the next press of its button. */
  stopped: boolean;
};

export function measure(trace: Trace, from: number, to: number): Measures {
  let [low, high, area] = [Infinity, -Infinity, 0];
  let [t0, v0] = [from, trace.at(from)];
  trace.walk(from, to, (time, volts) => {
    low = Math.min(low, volts);
    high = Math.max(high, volts);
    area += ((volts + v0) / 2) * (time - t0);
    [t0, v0] = [time, volts];
  });
  const rises = high - low > 0.05 ? trace.crossings((low + high) / 2, true, from, to, (high - low) / 10) : [];
  return { low, high, mean: area / (to - from), hertz: rises.length > 1 ? ((rises.length - 1) * 1e9) / (rises[rises.length - 1] - rises[0]) : 0 };
}

export class Scope {
  private frame: ScopeFrame | null = null;
  private armed = 0;

  /** Press the button for a new single shot. */
  arm(now: number): void {
    this.armed = now;
    if (this.frame) this.frame = { ...this.frame, stopped: false, triggered: false };
  }

  /** What the screen shows now. */
  look(traces: [Trace | null, Trace | null], settings: ScopeSettings, now: number): ScopeFrame {
    const { secondsPerDivision, mode, level, rising } = settings;
    const span = secondsPerDivision * DIVISIONS * 1e9;
    const old = this.frame;
    if (old && (!settings.running || (mode === "single" && old.stopped))) return old;
    const source = traces[settings.source - 1];
    // The newest trigger that has half a screen after it.
    const latest = now - span / 2;
    const oldest = Math.max(source?.from ?? now, latest - Math.max(3 * span, 1e8), mode === "single" ? this.armed : 0);
    const found = source && latest > oldest ? source.crossings(level, rising, oldest, latest) : [];
    const trigger = mode === "single" ? found[0] : found[found.length - 1];
    if (trigger === undefined && mode !== "auto" && old) return old.secondsPerDivision === secondsPerDivision ? { ...old, triggered: false } : { ...old, secondsPerDivision, triggered: false, channels: [null, null] };
    const middle = trigger ?? latest;
    const [from, to] = [middle - span / 2, middle + span / 2];
    const shows = trigger !== undefined || mode === "auto";
    this.frame = {
      channels: traces.map((trace) => (trace && shows ? trace.columns(from, to, COLUMNS) : null)) as ScopeFrame["channels"],
      measures: traces.map((trace) => (trace && shows ? measure(trace, from, to) : null)) as ScopeFrame["measures"],
      secondsPerDivision,
      triggered: trigger !== undefined,
      stopped: mode === "single" && trigger !== undefined,
    };
    return this.frame;
  }
}
