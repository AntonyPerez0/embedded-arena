// Judges a challenge by what the hardware does: the current through the LEDs over time, what the console prints and what the
// meter shows. It never sees the program's text. Every reason for a failure is for the learner to read.
import { HOLES, isPlaced, type Board, type LedColor, type Part } from "../circuit/board.ts";
import { readState, type Check } from "../content/schema.ts";
import type { Simulation } from "../emulator/simulation.ts";

/** What the grader uses of a `Simulation`. One step is a millisecond. */
export type Rig = Pick<Simulation, "step" | "press" | "send" | "amps" | "volts" | "readings" | "onSerial" | "onDamage">;
/** `reason` says why it did not pass, and is empty when it did. */
export type Result = { passed: boolean; reason: string };

/** An LED with more current than this is seen as lit. */
export const LIT_AMPS = 0.5e-3;
/** A time may be off by this part of itself, and always by this many ms. */
const SHARE = 0.1;
const SLACK = 10;
/** A state that lasts for less than this many ms is the moment between two changes, not a state of its own. */
const BLINK_OF_AN_EYE = 3;
/** How long the console has to print an expected line, in ms. */
const PATIENCE = 1500;
/** How long the meter gets to show a steady number, in ms. */
const METER_MS = 600;
/** How often the circuit is looked at for faults, in ms. */
const FAULTS_EVERY = 20;

class Failed extends Error {}
const fail = (reason: string): never => {
  throw new Failed(reason);
};

export const fits = (got: number, want: number) => Math.abs(got - want) <= Math.max(SLACK, want * SHARE);

/** A line fits what is expected when they are the same, or when it starts with what stands before a final "*". */
const matches = (line: string, want: string) => (want.endsWith("*") ? line.startsWith(want.slice(0, -1)) : line === want);

const times = (n: number) => (n === 1 ? "once" : `${n} times`);
const milliamps = (amps: number) => `${(amps * 1000).toFixed(1)} mA`;
const named = (lit: LedColor[]) => (lit.length === 0 ? "everything dark" : `the ${lit.join(" and ")} LED${lit.length > 1 ? "s" : ""} lit`);

export function grade(checks: Check[], board: Board, rig: Rig): Result {
  let serial = "";
  let read = 0;
  let passed = 0;
  let damage = "";
  /** The most by which an LED's short leg was above its long leg, by id. */
  const backwards = new Map<string, number>();
  rig.onSerial = (byte) => void (serial += String.fromCharCode(byte));
  rig.onDamage = ({ why }) => void (damage ||= why);

  const look = () => {
    if (damage) fail(damage);
    const [fault] = rig.readings().faults;
    if (fault) fail(fault);
  };
  const step = () => {
    rig.step();
    if (++passed % FAULTS_EVERY === 0 || damage) look();
    for (const part of board.parts) {
      if (part.kind !== "led") continue;
      const over = (rig.volts(`${part.id}.1`) ?? 0) - (rig.volts(`${part.id}.0`) ?? 0);
      backwards.set(part.id, Math.max(over, backwards.get(part.id) ?? 0));
    }
  };
  const wait = (ms: number) => {
    for (let i = 0; i < ms; i++) step();
  };

  const led = (color: LedColor) => board.parts.find((part) => part.kind === "led" && part.color === color) ?? fail(`There is no ${color} LED on the bench. Add one.`);
  const current = (color: LedColor) => rig.amps(led(color).id);

  /** Why an LED that should light does not. */
  const whyDark = (color: LedColor): string => {
    const part = led(color);
    const name = `The ${color} LED`;
    if (part.broken !== undefined) return part.broken;
    if (!isPlaced(part)) return `${name} is lying on the mat. Put its legs into two holes.`;
    // Every look at an LED comes after a step, which has noted this.
    if (backwards.get(part.id)! > 0.5) return `${name} is in backwards. Current only goes from the long leg to the short leg, and here the short leg has the higher voltage. Turn it round.`;
    for (const [leg, hole] of part.at.entries()) {
      if (!joinsAnything(board, part, hole)) return `Nothing else is connected to the ${leg === 0 ? "long" : "short"} leg of the ${color} LED, in hole ${hole}. That row needs a wire or another part.`;
    }
    return `No current flows through the ${color} LED. Current needs a closed loop: from a pin or 3V3, through a resistor, into the long leg, out of the short leg and back to GND. The loop is open somewhere, or the pin that feeds it is never high.`;
  };

  const lit = ({ lit: color, mA, for: ms = 1 }: Extract<Check, { lit: LedColor }>) => {
    for (let i = 0; i < ms; i++) {
      step();
      const amps = current(color);
      if (amps <= LIT_AMPS) fail(i === 0 ? whyDark(color) : `The ${color} LED went dark, and it should stay lit.`);
      if (mA && (amps * 1000 < mA[0] || amps * 1000 > mA[1])) {
        fail(`The ${color} LED carries ${milliamps(amps)}. It should carry ${mA[0]} to ${mA[1]} mA. Use a ${amps * 1000 > mA[1] ? "larger" : "smaller"} resistor.`);
      }
    }
  };

  const dark = ({ dark: color, for: ms = 1 }: Extract<Check, { dark: LedColor }>) => {
    for (let i = 0; i < ms; i++) {
      step();
      if (current(color) > LIT_AMPS) fail(`The ${color} LED lit up, and it should be dark here.`);
    }
  };

  const pattern = ({ pattern, times: rounds }: Extract<Check, { pattern: string[] }>) => {
    const want = pattern.map((text) => readState(text)!);
    const colors = [...new Set(want.flatMap((state) => state.lit))];
    for (const color of colors) led(color);
    /** What was seen: which of the pattern's LEDs were lit, and for how many ms. */
    const seen: { state: string; ms: number }[] = [];
    const key = (lit: LedColor[]) => colors.filter((color) => lit.includes(color)).join("+");
    const span = (rounds + 2) * want.reduce((sum, state) => sum + state.ms, 0);
    for (let i = 0; i < span; i++) {
      step();
      const state = key(colors.filter((color) => current(color) > LIT_AMPS));
      const last = seen[seen.length - 1];
      if (last?.state === state) last.ms++;
      else seen.push({ state, ms: 1 });
    }
    const states: typeof seen = [];
    for (const next of seen.filter(({ ms }) => ms >= BLINK_OF_AN_EYE)) {
      const last = states[states.length - 1];
      if (last?.state === next.state) last.ms += next.ms;
      else states.push({ ...next });
    }
    const words = (state: string) => named(state === "" ? [] : (state.split("+") as LedColor[]));
    for (const color of colors) if (!states.some(({ state }) => state.includes(color))) fail(whyDark(color));
    if (states.length === 1) fail(`Nothing changed: ${words(states[0].state)} the whole time. An LED that is wired to 3V3 instead of a pin cannot blink.`);
    // The first and the last state were cut off by the start and the end of the watching.
    const whole = states.slice(1, -1);
    /** Where the pattern's first state was seen. Another state of the pattern may look the same, so any of these may be its start. */
    const starts = whole.flatMap(({ state }, i) => (state === key(want[0].lit) ? [i] : []));
    if (starts.length === 0) fail(`The check never saw ${words(key(want[0].lit))} come on by itself for a while.`);
    /** What is wrong with the states from `start` on, or nothing. */
    const wrong = (start: number) => {
      for (let i = 0; i < rounds * want.length; i++) {
        const next = whole[start + i];
        if (!next) return "The pattern stopped before the check had seen enough of it. It should keep repeating.";
        const expected = want[i % want.length];
        if (next.state !== key(expected.lit)) return `The check expected ${words(key(expected.lit))} next, and saw ${words(next.state)}.`;
        if (!fits(next.ms, expected.ms)) return `The check saw ${words(next.state)} for ${next.ms} ms. It should be ${expected.ms} ms.`;
      }
    };
    if (starts.slice(0, want.length).every(wrong)) fail(wrong(starts[0])!);
  };

  const flashes = ({ flashes: color, times: want, ms }: Extract<Check, { flashes: LedColor }>) => {
    led(color);
    let count = 0;
    let was = false;
    for (let i = 0; i < ms; i++) {
      step();
      const is = current(color) > LIT_AMPS;
      if (is && !was) count++;
      was = is;
    }
    if (count === 0) fail(whyDark(color));
    if (count !== want) fail(`The ${color} LED flashed ${times(count)} in ${ms} ms. It should flash ${times(want)}.`);
  };

  const prints = (want: string) => {
    let end = serial.indexOf("\n", read);
    for (let i = 0; end < 0 && i < PATIENCE; i++) {
      step();
      end = serial.indexOf("\n", read);
    }
    if (end < 0) {
      const rest = serial.slice(read);
      fail(rest === "" ? `The program printed nothing more. The check expected the line "${want}".` : `The program printed "${rest}" without ending the line. Put \\n at the end. The check expected "${want}".`);
    }
    const line = serial.slice(read, end).trimEnd();
    read = end + 1;
    if (!matches(line, want)) fail(`The program printed "${line}". The check expected "${want}".`);
  };

  const quiet = (ms: number) => {
    wait(ms);
    const more = serial.slice(read).trim();
    if (more !== "") fail(`The program printed more than it should: "${more.split(/\r?\n/)[0]}".`);
  };

  const meter = ({ meter: mode, across, reads }: Extract<Check, { meter: string }>) => {
    wait(METER_MS);
    if (board.meter !== mode) fail(`Turn the meter's dial to ${mode}.`);
    const [red, black] = [board.leads["meter.red"], board.leads["meter.black"]];
    if (red === undefined || black === undefined) fail("Touch the circuit with both of the meter's probes.");
    const part = board.parts.find((p) => p.kind === across) ?? fail(`There is no ${across} on the bench.`);
    const reading = rig.readings().meter ?? fail("The meter shows nothing yet.");
    const value = Number(reading.text) * (reading.unit.startsWith("m") ? 1e-3 : 1);
    const show = `${reading.text} ${reading.unit}`;
    if (mode === "volts") {
      const volts = (point: string) => rig.volts(point) ?? 0;
      const probes = [volts(red!), volts(black!)].sort((a, b) => a - b);
      const legs = [volts(`${part.id}.0`), volts(`${part.id}.1`)].sort((a, b) => a - b);
      if (probes.some((v, i) => Math.abs(v - legs[i]) > 0.05)) fail(`The probes are not across the ${across}. Put one on each side of it.`);
    }
    if (value < 0) fail(`The meter reads ${show}. A minus sign means the probes are the wrong way round. Swap them.`);
    if (!(value >= reads[0] && value <= reads[1])) fail(`The meter reads ${show}, which is not what this circuit gives when the meter is connected correctly.`);
  };

  try {
    for (const check of checks) {
      if ("wait" in check) wait(check.wait);
      else if ("press" in check || "release" in check) {
        const button = board.parts.find((part) => part.kind === "button") ?? fail("There is no button on the bench. Add one.");
        rig.press(button.id, "press" in check);
      } else if ("send" in check) rig.send(check.send);
      else if ("lit" in check) lit(check);
      else if ("dark" in check) dark(check);
      else if ("pattern" in check) pattern(check);
      else if ("flashes" in check) flashes(check);
      else if ("prints" in check) prints(check.prints);
      else if ("quiet" in check) quiet(check.quiet);
      else meter(check);
      look();
    }
    return { passed: true, reason: "" };
  } catch (error) {
    if (!(error instanceof Failed)) throw error;
    return { passed: false, reason: error.message };
  }
}

/** True when something else is in the breadboard's strip under a hole: a leg of another part or a wire's plug. */
function joinsAnything(board: Board, part: Part, hole: string): boolean {
  const strip = HOLES.get(hole)!.strip;
  const others = [
    ...board.parts.filter((other) => other !== part).filter(isPlaced).flatMap((other) => other.at),
    ...board.wires.flatMap((wire) => wire.ends.flatMap((end) => ("hole" in end ? [end.hole] : []))),
    ...Object.values(board.leads),
  ];
  return others.some((other) => HOLES.get(other)?.strip === strip);
}
