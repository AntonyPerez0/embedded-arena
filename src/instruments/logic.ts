// An eight-channel logic analyzer: turns recorded voltages into levels, and levels into the bytes of UART, I2C and SPI.
import type { Trace } from "./trace.ts";

/** A digital line: its level at the start, and the times at which it changes. */
export type Line = { start: boolean; edges: number[] };
export type Decoded = { from: number; to: number; text: string };
export type Decoder =
  | { kind: "none" }
  | { kind: "uart"; channel: number; baud: number }
  | { kind: "i2c"; data: number; clock: number }
  | { kind: "spi"; clock: number; out: number; in: number; select: number; mode: number };
export type LogicSettings = { seconds: number; trigger: { channel: number; rising: boolean } | null; decoder: Decoder; running: boolean };
/** Times are in seconds from the left edge. */
export type LogicFrame = { seconds: number; lines: (Line | null)[]; decoded: Decoded[]; triggered: boolean };

/** Levels as a 3.3 V input sees them. */
const HIGH = 2;
const LOW = 0.8;
const MOST_EDGES = 20_000;

export function digitize(trace: Trace, from: number, to: number): Line {
  const start = trace.at(from) > (HIGH + LOW) / 2;
  let level = start;
  const edges: number[] = [];
  let [t0, v0] = [from, trace.at(from)];
  trace.walk(from, to, (time, volts) => {
    const limit = level ? LOW : HIGH;
    if (edges.length < MOST_EDGES && (level ? volts < limit : volts > limit)) {
      edges.push(volts === v0 ? time : t0 + ((time - t0) * (limit - v0)) / (volts - v0));
      level = !level;
    }
    [t0, v0] = [time, volts];
  });
  return { start, edges };
}

/** The level at some time. Reading times that only go up is quick. */
export function reader({ start, edges }: Line): (time: number) => boolean {
  let i = 0;
  return (time) => {
    while (i > 0 && edges[i - 1] > time) i--;
    while (i < edges.length && edges[i] <= time) i++;
    return start !== (i % 2 === 1);
  };
}
/** The times of one kind of edge. */
const edgesOf = ({ start, edges }: Line, rising: boolean) => edges.filter((_, i) => (i % 2 === 0) === (start !== rising));

const hex = (byte: number) => `0x${byte.toString(16).padStart(2, "0").toUpperCase()}`;
const character = (byte: number) => (byte > 32 && byte < 127 ? `${hex(byte)} '${String.fromCharCode(byte)}'` : hex(byte));

/** Eight data bits, no parity, one stop bit. */
export function decodeUart(line: Line, baud: number, end: number): Decoded[] {
  const bit = 1 / baud;
  const level = reader(line);
  const found: Decoded[] = [];
  let free = 0;
  for (const start of edgesOf(line, false)) {
    if (start < free || start + 9.5 * bit > end) continue;
    let byte = 0;
    for (let i = 0; i < 8; i++) if (level(start + (1.5 + i) * bit)) byte |= 1 << i;
    const isWhole = level(start + 9.5 * bit);
    free = start + (isWhole ? 9.5 : 10) * bit;
    found.push({ from: start, to: start + 10 * bit, text: isWhole ? character(byte) : `${hex(byte)}, no stop bit: check the baud rate` });
  }
  return found;
}

export function decodeI2c(data: Line, clock: Line): Decoded[] {
  const [sda, scl] = [reader(data), reader(clock)];
  const found: Decoded[] = [];
  /** Bits since the last start or byte: null before the first start. */
  let bits: { time: number; high: boolean }[] | null = null;
  let isAddress = false;
  const events = [
    ...edgesOf(clock, true).map((time) => ({ time, kind: "clock" as const, high: false })),
    ...[true, false].flatMap((high) => edgesOf(data, high).map((time) => ({ time, kind: "data" as const, high }))),
  ].sort((a, b) => a.time - b.time);
  for (const { time, kind, high } of events) {
    if (kind === "data") {
      // Data that changes while the clock is high is a start or a stop.
      if (!scl(time)) continue;
      found.push({ from: time, to: time, text: high ? "stop" : bits ? "start again" : "start" });
      bits = high ? null : [];
      isAddress = !high;
    } else if (bits) {
      bits.push({ time, high: sda(time) });
      if (bits.length < 9) continue;
      const byte = bits.slice(0, 8).reduce((sum, bit) => sum * 2 + Number(bit.high), 0);
      const answer = bits[8].high ? "no answer" : "ok";
      found.push({ from: bits[0].time, to: time, text: `${isAddress ? `address ${hex(byte >> 1)} ${byte & 1 ? "read" : "write"}` : hex(byte)}, ${answer}` });
      bits = [];
      isAddress = false;
    }
  }
  return found;
}

export function decodeSpi(clock: Line, out: Line | null, input: Line | null, select: Line | null, mode: number): Decoded[] {
  // Modes 0 and 3 read on the rising edge.
  const reads = edgesOf(clock, mode === 0 || mode === 3);
  const readers = [out, input].map((line) => line && reader(line));
  const selected = select && reader(select);
  const begins = select ? edgesOf(select, false) : [];
  const found: Decoded[] = [];
  let bits: { time: number; levels: (boolean | null)[] }[] = [];
  let next = 0;
  for (const time of reads) {
    // Counting starts anew whenever the chip is selected.
    while (next < begins.length && begins[next] <= time) {
      next++;
      bits = [];
    }
    if (selected?.(time)) continue;
    bits.push({ time, levels: readers.map((level) => level && level(time)) });
    if (bits.length < 8) continue;
    const [sent, received] = [0, 1].map((k) => (readers[k] ? hex(bits.reduce((sum, { levels }) => sum * 2 + Number(levels[k]), 0)) : null));
    found.push({ from: bits[0].time, to: time, text: [sent && `out ${sent}`, received && `in ${received}`].filter(Boolean).join(", ") });
    bits = [];
  }
  return found;
}

export class Logic {
  private frame: LogicFrame | null = null;

  look(traces: (Trace | null)[], { seconds, trigger, decoder, running }: LogicSettings, now: number): LogicFrame {
    if (this.frame && !running) return this.frame;
    const span = seconds * 1e9;
    const source = trigger && traces[trigger.channel];
    // The trigger is a tenth of the way in, so that most of the picture shows what follows it.
    const latest = now - 0.9 * span;
    const found = trigger && source ? source.crossings((HIGH + LOW) / 2, trigger.rising, Math.max(source.from, latest - Math.max(10 * span, 1e9)), latest, 0.5) : [];
    // Show the first of a burst: the last trigger that has a pause before it.
    const starts = found.filter((time, i) => i === 0 || time - found[i - 1] > 0.9 * span);
    const at = starts[starts.length - 1];
    if (trigger && at === undefined && this.frame?.triggered && this.frame.seconds === seconds) return this.frame;
    const from = at === undefined ? now - span : at - 0.1 * span;
    const lines = traces.map((trace) => {
      if (!trace) return null;
      const { start, edges } = digitize(trace, from, from + span);
      return { start, edges: edges.map((time) => (time - from) / 1e9) };
    });
    const line = (channel: number) => lines[channel] ?? null;
    const decoded = (): Decoded[] => {
      if (decoder.kind === "uart") return line(decoder.channel) ? decodeUart(line(decoder.channel)!, decoder.baud, seconds) : [];
      if (decoder.kind === "i2c") return line(decoder.data) && line(decoder.clock) ? decodeI2c(line(decoder.data)!, line(decoder.clock)!) : [];
      if (decoder.kind === "spi") return line(decoder.clock) ? decodeSpi(line(decoder.clock)!, line(decoder.out), line(decoder.in), line(decoder.select), decoder.mode) : [];
      return [];
    };
    this.frame = { seconds, lines, decoded: decoded(), triggered: at !== undefined };
    return this.frame;
  }
}
