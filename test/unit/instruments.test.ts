import { describe, expect, test } from "vitest";
import { Logic, decodeI2c, decodeSpi, decodeUart, digitize, type Line } from "../../src/instruments/logic.ts";
import { readMeter } from "../../src/instruments/meter.ts";
import { COLUMNS, Scope, measure, type ScopeSettings } from "../../src/instruments/scope.ts";
import { Trace } from "../../src/instruments/trace.ts";

const MS = 1e6;
/** A square wave of 0 V and 3 V: `period` in ms, high for the first part of it. */
function square(period: number, high: number, until: number): Trace {
  const trace = new Trace();
  for (let t = 0; t < until; t += period) {
    trace.jump(t * MS, 3);
    trace.jump((t + high) * MS, 0);
  }
  return trace;
}

describe("a recording", () => {
  test("knows the voltage at any time, on lines and jumps", () => {
    const trace = new Trace();
    expect([trace.at(5), trace.from]).toEqual([0, Infinity]);
    trace.jump(10, 1);
    trace.line(20, 3);
    trace.jump(30, 0);
    expect([0, 10, 15, 20, 25, 30, 99].map((t) => trace.at(t))).toEqual([1, 1, 2, 3, 3, 0, 0]);
    trace.line(5, 9);
    expect(trace.last).toBe(30);
    expect(trace.crossings(2, true, 0, 40)).toEqual([15]);
    expect(trace.crossings(2, false, 0, 40)).toEqual([30]);
  });

  test("forgets the oldest points when it is full, and keeps level lines short", () => {
    const trace = new Trace();
    for (let i = 0; i < 300_000; i++) trace.line(i, 1);
    expect(trace.from).toBe(0);
    for (let i = 0; i < 200_000; i++) trace.line(300_000 + i, i % 2);
    expect(trace.from).toBeGreaterThan(300_000);
    expect(trace.at(499_999)).toBe(1);
    expect(trace.at(499_998)).toBe(0);
  });

  test("shows a short pulse in its column, however wide the picture is", () => {
    const trace = square(1000, 0.001, 1500);
    const columns = trace.columns(500 * MS, 1500 * MS, 100);
    expect([columns[2 * 50], columns[2 * 50 + 1]]).toEqual([0, 3]);
    expect([columns[2 * 20], columns[2 * 20 + 1]]).toEqual([0, 0]);
    const slope = new Trace();
    slope.line(0, 0);
    slope.line(100, 10);
    expect([...slope.columns(0, 100, 4)]).toEqual([0, 2.5, 2.5, 5, 5, 7.5, 7.5, 10]);
  });
});

describe("the scope", () => {
  const settings: ScopeSettings = { secondsPerDivision: 0.001, source: 1, rising: true, level: 1.5, mode: "auto", running: true };
  const middle = (columns: Float32Array) => [columns[2 * (COLUMNS / 2 - 3) + 1], columns[2 * (COLUMNS / 2 + 3)]];

  test("puts the chosen edge in the middle of its screen", () => {
    const traces: [Trace, null] = [square(4, 1, 40), null];
    const up = new Scope().look(traces, settings, 39 * MS);
    expect(up.triggered).toBe(true);
    expect(middle(up.channels[0]!)).toEqual([0, 3]);
    const down = new Scope().look(traces, { ...settings, rising: false }, 39 * MS);
    expect(middle(down.channels[0]!)).toEqual([3, 0]);
    expect(up.channels[1]).toBeNull();
    expect(up.measures[0]).toEqual({ low: 0, high: 3, mean: expect.closeTo(0.9, 6), hertz: expect.closeTo(250, 6) });
  });

  test("auto runs without a trigger, normal keeps the last picture, and single stops at the first", () => {
    const traces: [Trace, null] = [square(4, 1, 40), null];
    const missing = new Scope().look(traces, { ...settings, level: 5 }, 39 * MS);
    expect([missing.triggered, missing.channels[0] !== null]).toEqual([false, true]);
    const normal = new Scope();
    expect(normal.look(traces, { ...settings, mode: "normal", level: 5 }, 39 * MS).channels[0]).toBeNull();
    const seen = normal.look(traces, { ...settings, mode: "normal" }, 39 * MS);
    expect(normal.look(traces, { ...settings, mode: "normal", level: 5 }, 40 * MS)).toEqual({ ...seen, triggered: false });
    const single = new Scope();
    single.arm(10 * MS);
    const shot = single.look(traces, { ...settings, mode: "single" }, 39 * MS);
    expect([shot.triggered, shot.stopped]).toEqual([true, true]);
    expect(single.look(traces, { ...settings, mode: "single" }, 60 * MS)).toBe(shot);
    single.arm(41 * MS);
    expect(single.look(traces, { ...settings, mode: "single" }, 60 * MS).stopped).toBe(false);
    expect(new Scope().look([null, null], settings, 5).channels).toEqual([null, null]);
    const held = new Scope();
    const frame = held.look(traces, settings, 39 * MS);
    expect(held.look(traces, { ...settings, running: false }, 50 * MS)).toBe(frame);
  });

  test("measures the mean of what is under the curve", () => {
    const slope = new Trace();
    slope.line(0, 0);
    slope.line(100, 10);
    expect(measure(slope, 0, 100)).toEqual({ low: 0, high: 10, mean: 5, hertz: 0 });
  });
});

describe("the analyzer", () => {
  /** A line from its level at the start and the lengths of the levels that follow each other. */
  const line = (start: boolean, ...lengths: number[]): Line => {
    let at = 0;
    return { start, edges: lengths.map((length) => (at += length)) };
  };
  const levels = (bits: string, step: number, from = 0): Line => {
    const start = bits[0] === "1";
    const edges: number[] = [];
    [...bits].forEach((bit, i) => i > 0 && bit !== bits[i - 1] && edges.push(from + i * step));
    return { start, edges };
  };

  test("turns voltages into levels as a 3.3 V input does", () => {
    const trace = new Trace();
    for (const [t, v] of [[0, 0], [10, 1.9], [20, 1.9], [30, 3.3], [40, 1], [50, 1], [60, 0]]) trace.line(t, v);
    const { start, edges } = digitize(trace, 0, 100);
    expect(start).toBe(false);
    expect(edges[0]).toBeCloseTo(20 + (10 * 0.1) / 1.4, 5);
    expect(edges[1]).toBeCloseTo(52, 5);
    expect(edges).toHaveLength(2);
  });

  test("reads UART, and says when the baud rate is wrong", () => {
    // Idle, a start bit, 0x41 with its lowest bit first, a stop bit.
    const bits = levels("1" + "0" + "10000010" + "1", 1 / 9600);
    expect(decodeUart(bits, 9600, 1).map(({ text }) => text)).toEqual(["0x41 'A'"]);
    expect(decodeUart(bits, 9600, 0.0005)).toEqual([]);
    expect(decodeUart(line(true, 0.001, 0.01), 9600, 1)[0].text).toBe("0x00, no stop bit: check the baud rate");
  });

  test("reads I2C with its starts, addresses, answers and stops", () => {
    const clock: string[] = ["1", "1"];
    const data: string[] = ["1", "0"];
    const send = (bits: string) => [...bits].forEach((bit) => {
      clock.push("0", "0", "1", "1");
      data.push(data[data.length - 1], bit, bit, bit);
    });
    send("10010000" + "0");
    send("00000001" + "1");
    clock.push("0", "0", "1", "1");
    data.push("1", "0", "0", "1");
    expect(decodeI2c(levels(data.join(""), 1), levels(clock.join(""), 1)).map(({ text }) => text)).toEqual(["start", "address 0x48 write, ok", "0x01, no answer", "stop"]);
  });

  test("reads SPI in each mode, and starts anew with each chip select", () => {
    const decode = (mode: number) => {
      const [polarity, phase] = [mode >> 1, mode & 1];
      const [clock, out, select] = [[polarity], [0], [1]];
      const add = (c: number, o: number, s: number) => (clock.push(c), out.push(o), select.push(s));
      for (const byte of [0xa5, 0x3c]) {
        add(polarity, 0, 0);
        for (let i = 7; i >= 0; i--) {
          const bit = (byte >> i) & 1;
          if (phase) add(1 - polarity, bit, 0), add(polarity, bit, 0);
          else add(polarity, bit, 0), add(1 - polarity, bit, 0);
        }
        add(polarity, 0, 0);
        add(polarity, 0, 1);
      }
      const as = (bits: number[]) => levels(bits.join(""), 1);
      return decodeSpi(as(clock), as(out), null, as(select), mode).map(({ text }) => text);
    };
    for (const mode of [0, 1, 2, 3]) expect(decode(mode)).toEqual(["out 0xA5", "out 0x3C"]);
  });

  test("finds the start of a burst for its trigger", () => {
    const trace = new Trace();
    for (const burst of [0, 50, 100]) for (let i = 0; i < 5; i++) {
      trace.jump((burst + 2 * i) * MS, 3);
      trace.jump((burst + 2 * i + 1) * MS, 0);
    }
    const frame = new Logic().look([trace], { seconds: 0.02, trigger: { channel: 0, rising: true }, decoder: { kind: "none" }, running: true }, 140 * MS);
    expect(frame.triggered).toBe(true);
    expect(frame.lines[0]!.edges[0]).toBeCloseTo(0.002, 6);
    expect(frame.lines[0]!.edges).toHaveLength(10);
  });
});

test("a meter shows four digits, the right unit, and OL above its range", () => {
  const show = (...args: Parameters<typeof readMeter>) => {
    const { text, unit, beeps } = readMeter(...args);
    return `${text} ${unit}${beeps ? " beep" : ""}`;
  };
  expect(show("off", 1, 1, 1)).toBe(" ");
  expect([show("volts", 3.3, 0, 0), show("volts", -12.346, 0, 0), show("volts", 0.05, 0, 0), show("volts", 0, 0, 0), show("volts", 0.6, 0, 0)]).toEqual(["3.300 V", "-12.35 V", "50.00 mV", "0.000 mV", "0.600 V"]);
  expect([show("ac volts", 1, 0, 0.7071), show("amps", 0, 0.0045, 0), show("amps", 0, 0.8, 0)]).toEqual(["0.707 V", "4.500 mA", "0.800 A"]);
  expect([show("ohms", 0.4, 0.4 / 330, 0), show("ohms", 0.4, 0.4 / 4700, 0), show("ohms", 0.4, 0.4 / 1e6, 0), show("ohms", 0.4, 1e-9, 0)]).toEqual(["330.0 Ω", "4.700 kΩ", "1.000 MΩ", "OL MΩ"]);
  expect([show("continuity", 0.01, 0.01, 0), show("continuity", 0.4, 0.004, 0), show("continuity", 0.4, 0, 0)]).toEqual(["1.0 Ω beep", "100.0 Ω", "OL Ω"]);
  expect([show("diode", 0.58, 0.001, 0), show("diode", 3, 0, 0)]).toEqual(["0.580 V", "OL V"]);
});
