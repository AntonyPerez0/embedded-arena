// Judges a challenge by what the hardware does: the current through the LEDs over time, what the console prints, what the meter
// shows, what goes over the wires, and what motors, servos and buzzers do. It never sees the program's text. Every reason for a failure is for the learner to read.
import { HOLES, adjust, findPoint, isPlaced, nameOf, type Board, type LedColor, type Part } from "../circuit/board.ts";
import { readState, type Check } from "../content/schema.ts";
import { decodeUart, digitize } from "../instruments/logic.ts";
import { measure } from "../instruments/scope.ts";
import type { Trace } from "../instruments/trace.ts";
import type { Simulation } from "../emulator/simulation.ts";

/** What the grader uses of a `Simulation`. One step is a millisecond. */
export type Rig = Pick<Simulation, "step" | "press" | "send" | "amps" | "volts" | "readings" | "setBoard" | "probe" | "nanos" | "onSerial" | "onDamage">;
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

/** A pin's pulses may be off by this part in frequency, and by this many percent of the time in how long they are high. */
const HERTZ_SHARE = 0.03;
const DUTY_SLACK = 2;
/** Watch this many pulses, and at least this many ms. */
const PULSES = 6;
const WATCH_MS = 100;
/** The middle of a 3.3 V signal. */
const MIDDLE = 1.65;
/** A servo's arm may be off by this many degrees. */
const DEGREES = 4;
/** A voltage is the mean over this many ms. */
const VOLTS_MS = 20;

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

  const prints = ({ prints: want, between }: Extract<Check, { prints: string }>) => {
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
    if (between) {
      const number = Number(/-?\d+(\.\d+)?/.exec(line.slice(want.length - 1))?.[0] ?? fail(`The program printed "${line}". The check expected a number there.`));
      if (number < between[0] || number > between[1]) fail(`The program printed "${line}". The number should be from ${between[0]} to ${between[1]}.`);
    }
  };

  const quiet = (ms: number) => {
    wait(ms);
    const more = serial.slice(read).trim();
    if (more !== "") fail(`The program printed more than it should: "${more.split(/\r?\n/)[0]}".`);
  };

  const part = (kind: Part["kind"]) => board.parts.find((one) => one.kind === kind) ?? fail(`There is no ${nameOf({ kind } as Part)} on the bench. Add one.`);
  const does = (kind: Part["kind"]) => rig.readings().values[part(kind).id] ?? 0;
  /** What happened at a point during some ms, with the times at both ends. */
  const record = (point: string, ms: number): { trace: Trace; from: number; to: number } => {
    const trace = rig.probe(findPoint(board, point)) ?? fail(`Nothing is connected to ${point}.`);
    const from = rig.nanos;
    wait(ms);
    return { trace, from, to: rig.nanos };
  };

  const pulses = ({ pulses: point, hertz, duty }: Extract<Check, { pulses: string }>) => {
    const { trace, from, to } = record(point, Math.max(WATCH_MS, Math.ceil((PULSES * 1000) / hertz)));
    const rises = trace.crossings(MIDDLE, true, from, to);
    if (rises.length < 2) fail(`${point} should go up and down ${hertz} times a second. The check saw it go up ${times(rises.length)} in ${Math.round((to - from) / 1e6)} ms.`);
    const [first, last] = [rises[0], rises[rises.length - 1]];
    const got = ((rises.length - 1) * 1e9) / (last - first);
    if (Math.abs(got - hertz) > hertz * HERTZ_SHARE) fail(`${point} goes up ${got.toFixed(got < 100 ? 1 : 0)} times a second. It should be ${hertz} times.`);
    const { low, high, mean } = measure(trace, first, last);
    const share = (100 * (mean - low)) / (high - low);
    if (duty !== undefined && Math.abs(share - duty) > DUTY_SLACK) fail(`${point} is high for ${share.toFixed(0)} % of the time. It should be ${duty} %.`);
  };

  const steady = ({ steady: point, for: ms }: Extract<Check, { steady: string }>) => {
    const { trace, from, to } = record(point, ms);
    const [first, second] = [true, false].flatMap((rising) => trace.crossings(MIDDLE, rising, from, to)).sort((a, b) => a - b);
    if (first === undefined) return;
    const how = second === undefined ? "it changed" : `there was a pulse of ${second - first < 1e6 ? `${((second - first) / 1000).toFixed(1)} µs` : `${((second - first) / 1e6).toFixed(1)} ms`}`;
    fail(`${point} should keep its level for ${ms} ms, and ${how}. The oscilloscope shows it when it triggers on that edge.`);
  };

  const uart = ({ uart: point, baud, says, for: ms }: Extract<Check, { uart: string }>) => {
    const { trace, from, to } = record(point, ms);
    const { start, edges } = digitize(trace, from, to);
    const bytes = decodeUart({ start, edges: edges.map((time) => (time - from) / 1e9) }, baud, (to - from) / 1e9);
    if (bytes.length === 0) fail(`Nothing was sent on ${point}.`);
    if (bytes.some(({ text }) => text.includes("no stop bit"))) fail(`The bytes on ${point} make no sense at ${baud} baud. The sender uses another speed.`);
    const text = bytes.map((byte) => String.fromCharCode(parseInt(byte.text, 16))).join("");
    if (!text.includes(says)) fail(`The check read "${text.trim()}" on ${point}. It expected "${says}".`);
  };

  const volts = ({ volts: point, reads }: Extract<Check, { volts: string }>) => {
    let sum = 0;
    for (let i = 0; i < VOLTS_MS; i++) {
      step();
      sum += rig.volts(findPoint(board, point)) ?? fail(`Nothing is connected to ${point}.`);
    }
    const mean = sum / VOLTS_MS;
    if (mean < reads[0] || mean > reads[1]) fail(`${point} is at ${mean.toFixed(2)} V. It should be at ${reads[0]} to ${reads[1]} V.`);
  };

  const peak = ({ peak: point, below, for: ms }: Extract<Check, { peak: string }>) => {
    const { trace, from, to } = record(point, ms);
    const { high } = measure(trace, from, to);
    if (high >= below) fail(`The voltage at ${point} goes up to ${high.toFixed(0)} V. It should stay below ${below} V.`);
  };

  const servo = (want: number) => {
    const is = does("servo");
    if (Math.abs(is - want) > DEGREES) fail(`The servo's arm is at ${is.toFixed(0)}°. It should be at ${want}°.`);
  };
  const tone = (want: number) => {
    const is = does("piezo");
    if (is === 0) fail(`The buzzer is silent. It should sound at ${want} Hz.`);
    if (Math.abs(is - want) > want * HERTZ_SHARE) fail(`The buzzer sounds at ${is} Hz. It should be ${want} Hz.`);
  };
  const motor = ([low, high]: [number, number]) => {
    const is = Math.abs(does("motor"));
    if (is < low || is > high) fail(is === 0 ? "The motor stands still." : `The motor turns ${is.toFixed(0)} times a second. It should be ${low} to ${high} times.`);
  };
  const move = (kind: "pot" | "accelerometer", change: { set: number } | { tilt: [number, number] }) => {
    board = adjust(board, part(kind).id, change);
    rig.setBoard(board);
  };

  const meter = ({ meter: mode, across, reads }: Extract<Check, { meter: string }>) => {
    wait(METER_MS);
    if (board.meter !== mode) fail(`Turn the meter's dial to ${mode}.`);
    const [red, black] = [board.leads["meter.red"], board.leads["meter.black"]];
    if (red === undefined || black === undefined) fail("Touch the circuit with both of the meter's probes.");
    const measured = board.parts.find((p) => p.kind === across) ?? fail(`There is no ${across} on the bench.`);
    const reading = rig.readings().meter ?? fail("The meter shows nothing yet.");
    const value = Number(reading.text) * (reading.unit.startsWith("m") ? 1e-3 : 1);
    const show = `${reading.text} ${reading.unit}`;
    if (mode === "volts") {
      const volts = (point: string) => rig.volts(point) ?? 0;
      const probes = [volts(red!), volts(black!)].sort((a, b) => a - b);
      const legs = [volts(`${measured.id}.0`), volts(`${measured.id}.1`)].sort((a, b) => a - b);
      if (probes.some((v, i) => Math.abs(v - legs[i]) > 0.05)) fail(`The probes are not across the ${across}. Put one on each side of it.`);
    }
    if (value < 0) fail(`The meter reads ${show}. A minus sign means the probes are the wrong way round. Swap them.`);
    if (!(value >= reads[0] && value <= reads[1])) fail(`The meter reads ${show}, which is not what this circuit gives when the meter is connected correctly.`);
  };

  try {
    for (const check of checks) {
      if ("wait" in check) wait(check.wait);
      else if ("press" in check || "release" in check) {
        rig.press(part("press" in check ? check.press : check.release).id, "press" in check);
      } else if ("turn" in check) move("pot", { set: check.turn });
      else if ("tilt" in check) move("accelerometer", { tilt: check.tilt });
      else if ("send" in check) rig.send(check.send);
      else if ("lit" in check) lit(check);
      else if ("dark" in check) dark(check);
      else if ("pattern" in check) pattern(check);
      else if ("flashes" in check) flashes(check);
      else if ("prints" in check) prints(check);
      else if ("quiet" in check) quiet(check.quiet);
      else if ("pulses" in check) pulses(check);
      else if ("steady" in check) steady(check);
      else if ("uart" in check) uart(check);
      else if ("volts" in check) volts(check);
      else if ("peak" in check) peak(check);
      else if ("servo" in check) servo(check.servo);
      else if ("tone" in check) tone(check.tone);
      else if ("motor" in check) motor(check.motor);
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
