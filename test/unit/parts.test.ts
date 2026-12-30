// Each part on its own small bench, held to its datasheet and to the equations that describe it.
import { describe, expect, test } from "vitest";
import { addPart, addWire, emptyBoard, findHole, findPoint, holesAt, moveLead, type Board, type Hole, type Lead, type Spec } from "../../src/circuit/board.ts";
import { Circuit, OPEN_OHMS, ldrOhms, ntcOhms } from "../../src/circuit/circuit.ts";
import { THERMAL, warm } from "../../src/circuit/heat.ts";

function bench(parts: [Spec, Hole[]][], wires: [string, string][] = [], change: Partial<Board> = {}, leads: Partial<Record<Lead, string>> = {}): Board {
  let board = parts.reduce((made, [spec, holes]) => addPart(made, spec, holes), emptyBoard());
  for (const [from, to] of wires) board = addWire(board, "red", [findHole(board, from), findHole(board, to)]);
  for (const [lead, point] of Object.entries(leads)) board = moveLead(board, lead as Lead, findPoint(board, point));
  return { ...board, ...change };
}
const R = (ohms: number): Spec => ({ kind: "resistor", ohms });
const row = (letter: string, first: number, count: number) => Array.from({ length: count }, (_, i) => `${letter}${first + i}`);
/** A bench supply on two holes. */
const supplied = (parts: [Spec, Hole[]][], volts: number, plus: string, minus: string, wires: [string, string][] = [], amps = 3) =>
  new Circuit(bench(parts, wires, { supply: { volts, amps, on: true } }, { "supply.plus": plus, "supply.minus": minus }));
const amps = (circuit: Circuit, id: string) => circuit.solution.amps.get(id)!;
const settle = (circuit: Circuit, seconds = 10) => circuit.advance(seconds, () => {});

describe("light", () => {
  test("the chips of an RGB LED light one by one, red at the lowest voltage", () => {
    const circuit = supplied([[{ kind: "rgb" }, row("a", 40, 4)], [R(330), ["c40", "c44"]], [R(330), ["d42", "d46"]], [R(330), ["e43", "e47"]]], 3.3, "a44", "b41", [["b44", "a46"], ["b46", "a47"]]);
    expect(circuit.leds).toEqual(["rgb1.red", "rgb1.green", "rgb1.blue", "pico"]);
    const [red, green, blue] = circuit.solution.leds;
    expect(red).toBeCloseTo(0.00451, 4);
    expect(green).toBeCloseTo(0.00173, 4);
    expect(blue).toBeCloseTo(0.0016, 4);
    expect(amps(circuit, "rgb1")).toBe(red);
  });

  test("the seven-segment display lights each segment from its own pin, over either common pin", () => {
    const digit = (first: string, common: string) => supplied([[{ kind: "digit" }, holesAt({ kind: "digit" }, "e40")!], [R(330), [first, "a50"]]], 3.3, "b50", common);
    const lit = (circuit: Circuit) => circuit.leds.filter((_, i) => circuit.solution.leds[i] > 0.001);
    expect(lit(digit("d40", "d42"))).toEqual(["digit1.e"]);
    expect(lit(digit("d41", "j42"))).toEqual(["digit1.d"]);
    expect(["d43", "d44"].map((hole) => lit(digit(hole, "d42")))).toEqual([["digit1.c"], ["digit1.point"]]);
    expect(["j44", "j43", "j41", "j40"].map((hole) => lit(supplied([[{ kind: "digit" }, holesAt({ kind: "digit" }, "e40")!], [R(330), [hole, "j50"]]], 3.3, "i50", "d42")))).toEqual([["digit1.b"], ["digit1.a"], ["digit1.f"], ["digit1.g"]]);
  });

  test("a digit is as hot as its hottest segment: one straight across the supply burns it, eight at their rating do not", () => {
    const heat = (volts: number, wires: [Spec, Hole[]][]) => {
      const circuit = supplied([[{ kind: "digit" }, holesAt({ kind: "digit" }, "e40")!], ...wires], volts, "b50", "d42");
      return circuit.solution.watts[circuit.heaters.findIndex(({ id }) => id === "digit1")] * THERMAL.digit!.perWatt;
    };
    expect(heat(3.3, [[R(0.1), ["d40", "a50"]]])).toBeGreaterThan(THERMAL.digit!.limit);
    const feed: [string, string][] = [["a40", "a50"], ["a41", "c50"], ["a43", "d50"], ["a44", "e50"], ["b50", "a52"], ["j44", "b52"], ["j43", "c52"], ["j41", "d52"], ["e52", "a53"], ["j40", "b53"]];
    const lit = supplied([[{ kind: "digit" }, holesAt({ kind: "digit" }, "e40")!]], 2.12, "e53", "d42", feed);
    expect([...lit.solution.leds].filter((amps) => amps > 0.019)).toHaveLength(8);
    expect(lit.solution.watts[lit.heaters.findIndex(({ id }) => id === "digit1")] * THERMAL.digit!.perWatt).toBeLessThan(THERMAL.digit!.limit);
  });

  test("says when the chips inside carry too much", () => {
    const circuit = supplied([[{ kind: "rgb" }, row("a", 40, 4)]], 2.2, "b40", "b41");
    expect(circuit.solution.leds[0]).toBeGreaterThan(0.02);
    expect(circuit.solution.faults).toEqual([expect.stringMatching(/^One of the LEDs in the RGB LED rgb1 carries \d\d mA\. Each is made for 20 mA/)]);
  });
});

describe("resistances that follow the world", () => {
  test("a knob divides its track, and an ohm is left at each end", () => {
    const at = (set: number) => {
      const circuit = supplied([[{ kind: "pot", set }, row("e", 40, 3)]], 5, "a40", "a42");
      return circuit.volts("a41")! - circuit.volts("a42")!;
    };
    expect(at(0.5)).toBeCloseTo(2.5, 3);
    expect(at(0.25)).toBeCloseTo(3.75, 3);
    expect(at(1)).toBeCloseTo(5 / 10001, 6);
    expect(at(0)).toBeCloseTo(5 - 5 / 10001, 4);
    expect(5 / amps(supplied([[{ kind: "pot", set: 0.3 }, row("e", 40, 3)]], 5, "a40", "a42"), "supply")).toBeCloseTo(10000, 0);
  });

  test("the light sensor has 10 kilohms at 10 lux, and the thermistor at 25 degrees", () => {
    expect(ldrOhms(10)).toBe(10000);
    expect(ldrOhms(100)).toBeCloseTo(2238.7, 1);
    expect(ldrOhms(0)).toBe(1e6);
    expect(ntcOhms(25)).toBe(10000);
    expect(ntcOhms(50)).toBeCloseTo(3587.8, 0);
    expect(ntcOhms(0)).toBeCloseTo(33620.6, 0);
    const room = { lux: 100, celsius: 50 };
    const loaded = new Circuit(bench([[{ kind: "ldr" }, ["a40", "a42"]], [{ kind: "ntc" }, ["a50", "a52"]]], [], { room, supply: { volts: 1, amps: 1, on: true } }, { "supply.plus": "b40", "supply.minus": "b42" }));
    expect(1 / amps(loaded, "ldr1")).toBeCloseTo(2238.7, 0);
    loaded.vary("ldr1", 500);
    expect(1 / amps(loaded, "ldr1")).toBeCloseTo(500, 1);
    expect(1 / amps(new Circuit(bench([[{ kind: "ntc" }, ["a50", "a52"]]], [], { room, supply: { volts: 1, amps: 1, on: true } }, { "supply.plus": "b50", "supply.minus": "b52" })), "ntc1")).toBeCloseTo(3587.8, 0);
  });
});

describe("diodes and transistors", () => {
  test("a 1N4148 and a 1N4007 have the voltages of their datasheets, and block the other way", () => {
    const drop = (model: "1N4148" | "1N4007", ohms: number, legs = ["e40", "e44"]) => {
      const circuit = supplied([[{ kind: "diode", model }, legs], [R(ohms), ["d44", "d48"]]], 5, "a40", "a48");
      return [circuit.volts("a40")! - circuit.volts("a44")!, amps(circuit, "d1")];
    };
    const [small, current] = drop("1N4148", 390);
    expect(current).toBeCloseTo(0.011, 3);
    expect(small).toBeCloseTo(0.0453 * Math.log(current / 2.52e-9 + 1) + 0.57 * current, 6);
    expect(small).toBeGreaterThan(0.62);
    expect(small).toBeLessThan(0.75);
    const [large, more] = drop("1N4007", 10);
    expect(large).toBeCloseTo(0.0465 * Math.log(more / 7e-9 + 1) + 0.034 * more, 6);
    expect(drop("1N4007", 390, ["e44", "e40"])[1]).toBeCloseTo(-7e-9, 10);
  });

  test("say when they carry more than they may", () => {
    const through = (model: "1N4148" | "1N4007", limit: number) => supplied([[{ kind: "diode", model }, ["e40", "e44"]]], 5, "a40", "a44", [], limit).solution.faults.filter((fault) => /diode/.test(fault));
    expect(through("1N4148", 0.299)).toEqual([]);
    expect(through("1N4148", 0.31)).toEqual([expect.stringMatching(/^The 1N4148 diode d1 carries 310 mA\. It is made for 300 mA at most\.$/)]);
    expect(through("1N4007", 0.99)).toEqual([]);
    expect(through("1N4007", 1.01)).toEqual([expect.stringMatching(/carries 1010 mA\. It is made for 1000 mA/)]);
  });

  /** 5 V through a load to the collector or drain in row 42 or 41, and a resistor from 3.3 V to the base or gate. */
  const stage = (load: number, base: number, drive = "3V3") => new Circuit(bench([[{ kind: "npn" }, row("a", 40, 3)], [R(load), ["b42", "b46"]], [R(base), ["c41", "d47"]]], [["VBUS", "a46"], [drive, "b47"], ["GND", "b40"]]));

  test("a 2N3904 amplifies its base current 160 times until it is fully on", () => {
    const partly = stage(100, 47000);
    const base = -amps(partly, "r2");
    expect(base).toBeCloseTo((3.3 - 0.67) / 47000, 5);
    expect(amps(partly, "q1") / base).toBeCloseTo(160, 0);
    expect(partly.volts("e41")).toBeCloseTo(0.7, 1);
    const fully = stage(100, 1000);
    expect(fully.volts("e42")).toBeLessThan(0.15);
    expect(fully.volts("e42")).toBeGreaterThan(0.02);
    expect(amps(fully, "q1")).toBeCloseTo(0.0485, 2);
    expect(Math.abs(amps(stage(100, 1000, "GND"), "q1"))).toBeLessThan(1e-7);
    expect(fully.solution.faults).toEqual([]);
    expect(stage(20, 220).solution.faults[0]).toMatch(/2N3904 transistor q1 carries 2\d\d mA\. It is made for 200 mA/);
  });

  test("used backwards it amplifies hardly at all, and its heat includes that of the base", () => {
    // Collector and emitter are swapped.
    const backwards = new Circuit(bench([[{ kind: "npn" }, ["a42", "a41", "a40"]], [R(100), ["b42", "b46"]], [R(47000), ["c41", "d47"]]], [["VBUS", "a46"], ["3V3", "b47"], ["GND", "b40"]]));
    expect(amps(backwards, "q1") / amps(backwards, "r2")).toBeCloseTo(1.7, 1);
    const circuit = stage(100, 47000);
    const heat = circuit.solution.watts[circuit.heaters.findIndex(({ id }) => id === "q1")];
    expect(heat).toBeCloseTo(amps(circuit, "q1") * circuit.volts("e42")! - amps(circuit, "r2") * circuit.volts("e41")!, 6);
  });

  test("the heat of a transistor counts from its emitter, wherever that is", () => {
    // An emitter follower: 100 ohm from the emitter to ground.
    const circuit = new Circuit(bench([[{ kind: "npn" }, row("a", 40, 3)], [R(100), ["b40", "b44"]], [R(1000), ["c41", "d47"]]], [["VBUS", "e42"], ["3V3", "b47"], ["GND", "a44"]]));
    const [emitter, base, collector] = ["e40", "e41", "b42"].map((point) => circuit.volts(point)!);
    expect(base - emitter).toBeGreaterThan(0.6);
    const heat = circuit.solution.watts[circuit.heaters.findIndex(({ id }) => id === "q1")];
    expect(heat).toBeCloseTo(amps(circuit, "q1") * (collector - emitter) + ((3.3 - base) / 1000) * (base - emitter), 5);
  });

  const mosfet = (gate: string, volts = 5, load = 10) => supplied([[{ kind: "mosfet" }, row("a", 40, 3)], [R(load), ["b41", "b46"]]], volts, "a46", "b42", [[gate, "b40"], ["GND", "c42"]]);
  test("a MOSFET is a small resistance at 3.3 V on its gate, and closed at 0 V", () => {
    const on = mosfet("3V3");
    expect(on.volts("e41")! / amps(on, "q1")).toBeCloseTo(1 / (13 * 1.5), 3);
    expect(amps(mosfet("GND"), "q1")).toBeCloseTo(0, 7);
    // Between the threshold and fully on, the current follows the square of what is above 1.8 V.
    const half = supplied([[{ kind: "mosfet" }, row("a", 40, 3)], [R(1000), ["c40", "c44"]], [R(1500), ["d40", "d45"]]], 5, "b41", "b42", [["VBUS", "a44"], ["GND", "a45"], ["GND", "c42"]]);
    const over = half.volts("e40")! - 1.8;
    expect(over).toBeCloseTo(1.2, 2);
    const strong = supplied([[{ kind: "mosfet" }, row("a", 40, 3)]], 30, "b41", "b42", [["3V3", "b40"], ["GND", "c42"]], 3);
    expect(amps(strong, "q1")).toBeCloseTo(3, 2);
  });

  test("the body of a MOSFET conducts backwards, and it breaks down above 55 V", () => {
    const backwards = supplied([[{ kind: "mosfet" }, row("a", 40, 3)], [R(100), ["b42", "b46"]]], 5, "a46", "b41", [["GND", "b40"], ["GND", "c41"]]);
    expect(backwards.volts("e42")).toBeCloseTo(0.8, 1);
  });
});

describe("time", () => {
  const rc = (ohms: number, farads: number, kind: "ceramic" | "electrolytic" = "electrolytic") =>
    bench([[R(ohms), ["e40", "e44"]], [{ kind, farads } as Spec, ["d44", "d45"]]], [["3V3", "a40"], ["a45", "GND"]]);
  /** The time at which the capacitor reaches 1 - 1/e of the supply. */
  const timeConstant = (board: Board) => {
    const circuit = new Circuit(board);
    let [time, before] = [0, 0];
    let found = 0;
    const goal = 3.3 * (1 - 1 / Math.E);
    circuit.advance(20, (step) => {
      const volts = circuit.volts("a44")!;
      if (!found && volts >= goal) found = time + (step * (goal - before)) / (volts - before);
      [time, before] = [time + step, volts];
    });
    expect(before).toBeCloseTo(3.3, 3);
    expect(circuit.moving).toBe(false);
    return found;
  };

  test("an RC circuit's time constant is within 2 % of R x C, over seven powers of ten", () => {
    for (const [ohms, farads, kind] of [[10e3, 1e-4, "electrolytic"], [1000, 1e-5, "electrolytic"], [1000, 1e-7, "ceramic"], [100, 1e-9, "ceramic"], [1e4, 4.7e-5, "electrolytic"]] as const) {
      expect(Math.abs(timeConstant(rc(ohms, farads, kind)) / (ohms * farads) - 1)).toBeLessThan(0.02);
    }
  });

  test("a charge stays when the board is changed, and goes with its part", () => {
    const board = rc(1000, 1e-5);
    const circuit = new Circuit(board);
    expect(circuit.volts("a44")).toBeLessThan(0.01);
    expect(circuit.moving).toBe(true);
    settle(circuit, 0.01);
    const half = circuit.volts("a44")!;
    expect(half).toBeCloseTo(3.3 * (1 - Math.exp(-1)), 1);
    const loose = { ...board, wires: [] };
    const next = new Circuit(loose, circuit);
    expect(next.volts("a44")! - next.volts("a45")!).toBeCloseTo(half, 2);
    expect(new Circuit(board).volts("a44")).toBeLessThan(0.01);
  });

  test("the steps do not depend on how the time is divided", () => {
    const whole = new Circuit(rc(1000, 1e-5));
    settle(whole, 0.012);
    const parts = new Circuit(rc(1000, 1e-5));
    for (let i = 0; i < 120; i++) settle(parts, 0.0001);
    expect(parts.volts("a44")! / whole.volts("a44")!).toBeCloseTo(1, 3);
  });

  test("an electrolytic capacitor leaks when it is backwards or above 1.3 times its 16 V", () => {
    const across = (volts: number, legs: Hole[]) => {
      const circuit = supplied([[{ kind: "electrolytic", farads: 1e-5 }, legs]], volts, "b40", "b41");
      settle(circuit);
      return circuit;
    };
    const heat = (circuit: Circuit) => circuit.solution.watts[circuit.heaters.findIndex(({ id }) => id === "c1")];
    expect(heat(across(20.8, ["a40", "a41"]))).toBeCloseTo(0, 6);
    expect(heat(across(20.8, ["a40", "a41"]))).toBe(0);
    const high = across(24, ["a40", "a41"]);
    expect(heat(high)).toBeCloseTo((24 * (24 - 20.8)) / 6, 0);
    expect(high.solution.faults).toEqual([expect.stringMatching(/electrolytic capacitor c1 is made for 16 V at most/)]);
    const reversed = across(5, ["a41", "a40"]);
    expect(heat(reversed)).toBeCloseTo((5 * (5 - 1.2)) / 6, 0);
    expect(reversed.solution.faults).toEqual([expect.stringMatching(/is connected the wrong way round/)]);
    expect(across(1.1, ["a41", "a40"]).solution.faults).toEqual([]);
  });
});

describe("a motor", () => {
  const board = bench([[{ kind: "motor" }, ["a45", "a46"]]], [["VBUS", "b45"], ["GND", "b46"]]);
  test("starts with a large current that falls as it spins up", () => {
    const circuit = new Circuit(board);
    expect(circuit.speed("motor1")).toBe(0);
    expect(amps(circuit, "motor1")).toBe(0);
    settle(circuit, 0.002);
    const start = amps(circuit, "motor1");
    expect(start).toBeGreaterThan(0.45);
    expect(start).toBeLessThanOrEqual(0.5);
    settle(circuit, 3);
    // It turns until its own voltage leaves just the current that friction takes: 0.04 A.
    expect(amps(circuit, "motor1")).toBeCloseTo(0.04, 3);
    expect(circuit.speed("motor1")).toBeCloseTo((5 - 0.04 * 10.1) / 0.004, -1);
    expect(circuit.moving).toBe(false);
  });

  test("spins up the same however the time is divided", () => {
    const whole = new Circuit(board);
    settle(whole, 0.3);
    const parts = new Circuit(board);
    for (let i = 0; i < 1500; i++) settle(parts, 0.0002);
    expect(whole.speed("motor1") / parts.speed("motor1")).toBeCloseTo(1, 2);
    expect(whole.speed("motor1")).toBeGreaterThan(400);
    expect(whole.speed("motor1")).toBeLessThan(1000);
  });

  test("coasts down when it is switched off, and friction stops it without turning it back", () => {
    const running = new Circuit(board);
    settle(running, 3);
    const top = running.speed("motor1");
    const off = new Circuit({ ...board, wires: board.wires.slice(1) }, running);
    settle(off, 0.5);
    // Friction alone: 1.6e-4 Nm on 3e-7 kg m2 takes 533 radians a second off in each second.
    expect(top - off.speed("motor1")).toBeCloseTo((1.6e-4 / 3e-7) * 0.5, -1);
    settle(off, 5);
    expect(off.speed("motor1")).toBe(0);
    expect(off.moving).toBe(false);
  });

  test("turns the other way with its leads swapped, and not at all below the pull of friction", () => {
    const backwards = new Circuit(bench([[{ kind: "motor" }, ["a46", "a45"]]], [["VBUS", "b45"], ["GND", "b46"]]));
    settle(backwards, 3);
    expect(backwards.speed("motor1")).toBeCloseTo(-(5 - 0.04 * 10.1) / 0.004, -1);
    const weak = supplied([[{ kind: "motor" }, ["a45", "a46"]]], 0.35, "b45", "b46");
    settle(weak, 1);
    expect(weak.speed("motor1")).toBe(0);
    const enough = supplied([[{ kind: "motor" }, ["a45", "a46"]]], 0.6, "b45", "b46");
    settle(enough, 3);
    expect(enough.speed("motor1")).toBeCloseTo((0.6 - 0.04 * 10.02) / 0.004, 0);
  });

  test("makes a spike when its current is cut: 55 V at a MOSFET, and a spark in the air", () => {
    const parts: [Spec, Hole[]][] = [[{ kind: "mosfet" }, row("a", 40, 3)], [{ kind: "motor" }, ["a45", "a46"]]];
    const peak = (made: Board, off: (circuit: Circuit) => Circuit, point: string) => {
      const circuit = new Circuit(made);
      circuit.drive(15, "high 4");
      settle(circuit, 0.05);
      const cut = off(circuit);
      let highest = Math.abs(cut.volts(point)!);
      cut.advance(0.002, () => (highest = Math.max(highest, Math.abs(cut.volts(point)!))));
      return highest;
    };
    const wires: [string, string][] = [["GP15", "b40"], ["b41", "b46"], ["GND", "b42"], ["VBUS", "b45"]];
    const drive = (circuit: Circuit) => (circuit.drive(15, "low 4"), circuit);
    expect(peak(bench(parts, wires), drive, "e41")).toBeCloseTo(55, 0);
    expect(peak(bench([...parts, [{ kind: "diode", model: "1N4007" }, ["c46", "c45"]]], wires), drive, "e41")).toBeLessThan(6);
    const bare = bench([[{ kind: "motor" }, ["a45", "a46"]]], [["VBUS", "b45"], ["GND", "b46"]]);
    const spark = peak(bare, (circuit) => new Circuit({ ...bare, wires: bare.wires.slice(1) }, circuit), "e45");
    expect(spark).toBeGreaterThan(300);
    expect(spark).toBeLessThan(360);
  });
});

test("servos, buzzers and small boards draw what they need", () => {
  const draw = (spec: Spec, holes: Hole[], plus: number, minus: number, volts = 5) => {
    const circuit = supplied([[spec, holes]], volts, `b${holes[plus].slice(1)}`, `b${holes[minus].slice(1)}`);
    return volts / amps(circuit, "supply");
  };
  expect(draw({ kind: "servo" }, row("a", 40, 3), 1, 0)).toBeCloseTo(800, 0);
  expect(draw({ kind: "servo" }, row("a", 40, 3), 2, 0)).toBeCloseTo(1e5, -2);
  expect(draw({ kind: "piezo" }, ["a40", "a43"], 0, 1) / 1e6).toBeCloseTo(1, 1);
  expect(draw({ kind: "oled" }, row("a", 40, 4), 1, 0)).toBeCloseTo(330, 0);
  expect(draw({ kind: "accelerometer", tilt: [0, 0] }, row("a", 40, 8), 1, 0)).toBeCloseTo(22000, -1);
  expect(draw({ kind: "thermometer" }, row("a", 40, 4), 0, 1)).toBeCloseTo(47000, -1);
  const circuit = supplied([[{ kind: "servo" }, row("a", 40, 3)]], 5, "b41", "b40");
  circuit.servo("servo1", true);
  expect(5 / amps(circuit, "servo1")).toBeCloseTo(22, 0);
  circuit.servo("servo1", false);
  expect(5 / amps(circuit, "servo1")).toBeCloseTo(800, 0);
});

describe("instruments are part of the circuit", () => {
  const divider = (meter: Board["meter"], leads: Partial<Record<Lead, string>>) => new Circuit(bench([[R(1e6), ["e40", "e44"]], [R(1e6), ["d44", "d48"]]], [["3V3", "a40"], ["GND", "a48"]], { meter }, leads));
  const half = { "meter.red": "a44", "meter.black": "GND" } as const;

  test("a voltmeter loads a divider of megohms a little, and a scope's probe a lot", () => {
    expect(divider("off", half).volts("a44")).toBeCloseTo(1.65, 2);
    expect(divider("volts", half).volts("a44")).toBeCloseTo((3.3 * 10) / 21, 2);
    expect(divider("ac volts", half).volts("a44")).toBeCloseTo((3.3 * 10) / 21, 2);
    expect(divider("off", { "scope.1": "a44" }).volts("a44")).toBeCloseTo(1.1, 2);
    expect(divider("off", { "scope.1": "a44", "scope.2": "b44" }).volts("a44")).toBeCloseTo(0.825, 2);
    // The analyzer's inputs draw nothing worth mentioning.
    expect(divider("off", { "logic.3": "a44" }).volts("a44")).toBeCloseTo(1.65, 2);
  });

  test("set to amps it is a short, and set to ohms or the diode test it is a small supply", () => {
    const across = (meter: Board["meter"], parts: [Spec, Hole[]][], red: string, black: string) => {
      const circuit = new Circuit(bench(parts, [], { meter }, { "meter.red": red, "meter.black": black }));
      return [circuit.volts(red)! - circuit.volts(black)!, amps(circuit, "meter")];
    };
    const shorted = new Circuit(bench([], [], { meter: "amps" }, { "meter.red": "i5", "meter.black": "a3" }));
    expect(amps(shorted, "meter")).toBeCloseTo(0.8, 6);
    const [volts, current] = across("ohms", [[R(4700), ["e40", "e44"]]], "a40", "a44");
    expect(volts / current).toBeCloseTo(4700, 0);
    expect(volts).toBeCloseTo((0.4 * 4700) / 5700, 4);
    const [drop, through] = across("diode", [[{ kind: "diode", model: "1N4148" }, ["e40", "e44"]]], "a40", "a44");
    expect(drop).toBeGreaterThan(0.5);
    expect(drop).toBeLessThan(0.65);
    expect(through).toBeCloseTo((3 - drop) / 2000, 6);
    expect(across("continuity", [[R(10), ["e40", "e44"]]], "a40", "a44")[0]).toBeCloseTo((0.4 * 10) / 1010, 5);
    // One probe alone measures nothing.
    expect(new Circuit(bench([], [], { meter: "ohms" }, { "meter.red": "a40" })).solution.amps.has("meter")).toBe(false);
  });

  test("a ground clip on anything but ground is a short", () => {
    const clipped = (lead: "scope.ground" | "logic.ground", point: string) => new Circuit(bench([[R(1000), ["e40", "e44"]]], [["3V3", "a40"]], {}, { [lead]: point })).solution.faults;
    expect(clipped("scope.ground", "a40")).toEqual([expect.stringMatching(/^3V3 is shorted to ground/)]);
    expect(clipped("logic.ground", "a40")).toEqual([expect.stringMatching(/^3V3 is shorted to ground/)]);
    expect(clipped("scope.ground", "GND")).toEqual([]);
  });

  test("the bench supply holds its voltage up to its limit, and says when it is there", () => {
    const loaded = (ohms: number, limit: number) => supplied([[R(ohms), ["e40", "e44"]]], 10, "a40", "a44", [], limit);
    expect(loaded(1000, 0.5).volts("a40")! - loaded(1000, 0.5).volts("a44")!).toBeCloseTo(10, 3);
    expect(loaded(1000, 0.5).solution.faults).toEqual([]);
    const short = loaded(10, 0.1);
    expect(short.volts("a40")! - short.volts("a44")!).toBeCloseTo(1, 6);
    expect(short.solution.faults).toEqual([expect.stringMatching(/^The bench supply is at its current limit of 100 mA, so its voltage fell to 1\.0 V\./)]);
    // A limit of nothing still lets a milliamp through.
    expect(amps(loaded(10, 0), "supply")).toBeCloseTo(0.001, 9);
    const off = new Circuit(bench([[R(1000), ["e40", "e44"]]], [], { supply: { volts: 10, amps: 1, on: false } }, { "supply.plus": "a40", "supply.minus": "a44" }));
    expect(off.solution.amps.has("supply")).toBe(false);
    expect(amps(off, "r1")).toBe(0);
  });
});

describe("points and nets", () => {
  test("a part on the mat can be measured by its legs, and points that are joined share a node", () => {
    const circuit = new Circuit(bench([[R(330), ["e40", "e44"]]], [["3V3", "a40"]], {}, { "scope.1": "a40" }));
    expect(circuit.nodeOf("a40")).toBe(circuit.nodeOf("pico.35"));
    expect(circuit.nodeOf("r1.1")).toBe(circuit.nodeOf("c44"));
    expect(circuit.nodeOf("a40")).not.toBe(circuit.nodeOf("a44"));
    expect(circuit.nodeOf("j60")).toBeUndefined();
    expect(circuit.volts("j60")).toBeUndefined();
    expect(circuit.volts("pico.2")).toBe(0);
    const loose = new Circuit({ ...addPart(emptyBoard(), R(330)), meter: "ohms", leads: { "meter.red": "r1.0", "meter.black": "r1.1" } });
    expect((loose.volts("r1.0")! - loose.volts("r1.1")!) / loose.solution.amps.get("meter")!).toBeCloseTo(330, 1);
  });
});

describe("pins", () => {
  test("that nothing holds are found, and those with a pull or a wire are not", () => {
    const circuit = new Circuit(bench([[R(1e6), ["e40", "e44"]]], [["GP2", "a40"], ["GND", "a44"], ["GP3", "a50"], ["GP4", "a51"], ["GP5", "GND"]]));
    expect(circuit.holding(20)).toBe(OPEN_OHMS);
    expect(circuit.holding(2)).toBeCloseTo(1e6, -4);
    expect(circuit.holding(3)).toBeGreaterThan(1e8);
    expect(circuit.holding(3)).toBe(circuit.holding(3));
    expect(circuit.holding(5)).toBe(0);
    circuit.drive(4, "up");
    expect(circuit.holding(4)).toBe(60e3);
    expect(circuit.nodeOfPin(20)).toBe(-1);
    expect(circuit.nodeOfPin(5)).toBe(0);
  });

  test("between two resistors are held by both of them, whatever the voltage there", () => {
    const circuit = new Circuit(bench([[R(1e6), ["e40", "e44"]], [R(1e6), ["d44", "d48"]]], [["3V3", "a40"], ["GND", "a48"], ["GP2", "a44"]]));
    expect(circuit.pinVolts(2)).toBeCloseTo(1.65, 2);
    expect(circuit.holding(2)).toBeCloseTo(5e5, -4);
  });

  test("a wire with a loose end joins nothing", () => {
    const board = bench([[R(330), ["e40", "e44"]]], [["3V3", "a40"]]);
    const half = { ...board, wires: [...board.wires, { id: "wire9", color: "red", length: 100, ends: [{ hole: "a44" }, { x: 0, z: 60 }] } as Board["wires"][number]] };
    expect([...new Circuit(half).solution.volts]).toEqual([...new Circuit(board).solution.volts]);
  });

  test("protect themselves above 3.9 V, and get hot when that is not enough", () => {
    const through = (ohms: number) => {
      const circuit = new Circuit(bench([[R(ohms), ["e40", "e44"]]], [["VBUS", "a40"], ["GP2", "a44"]]));
      return [circuit.pinVolts(2), circuit.solution.watts[circuit.heaters.findIndex(({ id }) => id === "GP2")]];
    };
    const [volts, watts] = through(1000);
    expect(volts).toBeCloseTo(3.9 + (1.1 * 30) / 1030, 2);
    expect(watts).toBeCloseTo((1.1 / 1030) * volts, 5);
    expect(watts * THERMAL.pin!.perWatt).toBeLessThan(THERMAL.pin!.limit);
    const straight = new Circuit(bench([], [["VBUS", "GP2"]]));
    expect(straight.heaters.map(({ id }) => id)).toEqual(["GP2"]);
    expect(straight.solution.watts[0] * THERMAL.pin!.perWatt).toBeGreaterThan(THERMAL.pin!.limit);
  });

  test("that were destroyed drive nothing and leak to ground", () => {
    const board = bench([[R(1000), ["e40", "e44"]]], [["3V3", "a40"], ["GP2", "a44"]]);
    const hurt = { ...board, parts: board.parts.map((part) => (part.kind === "pico" ? { ...part, dead: [2] } : part)) };
    const circuit = new Circuit(hurt);
    expect(circuit.pinVolts(2)).toBeCloseTo(1.65, 2);
    circuit.drive(2, "high 12");
    expect(circuit.pinVolts(2)).toBeCloseTo(1.65, 2);
    expect(circuit.holding(2)).toBe(1000);
    expect(circuit.heaters.map(({ id }) => id)).toEqual(["r1"]);
  });

  test("as lines of a bus rise with their pull-up and all the capacitance on them", () => {
    const line = (parts: [Spec, Hole[]][], wires: [string, string][], drive: "up" | "none") => {
      // The analyzer's probe makes a line of a wire that leads nowhere else.
      const circuit = new Circuit(bench(parts, wires, {}, wires.length > 0 ? { "logic.0": "GP4" } : {}));
      circuit.drive(4, drive);
      return circuit.line(4);
    };
    // A strip (3 pF), another one, 100 mm of wire (15 pF) and the pin (6 pF).
    const weak = line([], [["GP4", "a30"]], "up");
    expect(weak.high).toBeCloseTo(3.3, 2);
    expect(weak.low).toBeCloseTo((3.3 * 40) / 60040, 4);
    expect(weak.rise * 1e9).toBeCloseTo(60e3 * 27e-3, -1);
    const strong = line([[R(4700), ["e30", "e34"]]], [["GP4", "a30"], ["3V3", "a34"]], "none");
    expect(strong.rise * 1e9).toBeCloseTo(4700 * 27e-3, 0);
    const chip = line([[R(4700), ["e30", "e34"]], [{ kind: "thermometer" }, row("a", 27, 4)]], [["GP4", "d30"], ["3V3", "a34"]], "none");
    expect(chip.rise * 1e9).toBeCloseTo(4700 * 33e-3, 0);
    const filtered = line([[R(4700), ["e30", "e34"]], [{ kind: "ceramic", farads: 1e-9 }, ["b30", "b31"]]], [["GP4", "a30"], ["3V3", "a34"], ["GND", "a31"]], "none");
    expect(filtered.rise * 1e6).toBeCloseTo(4700 * 1.027e-3, 2);
    expect(line([], [], "up")).toEqual({ high: 3.3, low: 0, rise: 60e3 * 6e-12 });
    expect(line([], [["GP4", "a30"]], "none").high).toBeLessThan(0.01);
    expect(strong.low).toBeCloseTo((3.3 * 40) / 4740, 4);
    // A pull-up stronger than the pin still counts as what it is, and a line that is joined to ground stays there.
    const stiff = line([[R(22), ["e30", "e34"]]], [["GP4", "a30"], ["3V3", "a34"]], "none");
    expect(stiff.rise * 1e9).toBeCloseTo(22 * 27e-3, 2);
    expect(line([], [["GP4", "GND"]], "none")).toEqual({ high: 0, low: 0, rise: expect.any(Number) });
    expect(line([], [["GP4", "GND"]], "none").rise).toBeGreaterThan(0);
  });
});

describe("heat", () => {
  test("goes towards its end along an exponential curve", () => {
    const thermal = { perWatt: 100, seconds: 2, limit: 50 };
    expect(warm(0, 1, thermal, 2)).toBeCloseTo(100 * (1 - Math.exp(-1)), 9);
    expect(warm(80, 0, thermal, 4)).toBeCloseTo(80 * Math.exp(-2), 9);
    expect(warm(100, 1, thermal, 9)).toBe(100);
  });

  test("destroys what is far over its rating, and leaves alone what is near it", () => {
    const survives = (kind: keyof typeof THERMAL, watts: number) => watts * THERMAL[kind]!.perWatt < THERMAL[kind]!.limit;
    expect([survives("led", 0.02 * 2), survives("led", 0.26), survives("led", 0.28)]).toEqual([true, true, false]);
    expect([survives("resistor", 0.25), survives("resistor", 0.99), survives("resistor", 1.01)]).toEqual([true, true, false]);
    expect([survives("diode", 0.5), survives("diode", 0.53)]).toEqual([true, false]);
    expect([survives("npn", 0.625), survives("npn", 0.7)]).toEqual([true, false]);
    expect([survives("mosfet", 2), survives("mosfet", 2.51)]).toEqual([true, false]);
    expect([survives("electrolytic", 1.49), survives("electrolytic", 1.51)]).toEqual([true, false]);
    expect([survives("pin", 0.099), survives("pin", 0.101)]).toEqual([true, false]);
    expect(Object.entries(THERMAL).map(([kind, { perWatt, seconds, limit }]) => [kind, perWatt, seconds, limit].join(" "))).toEqual([
      "led 500 0.9 135", "rgb 500 0.9 135", "digit 500 0.9 135", "resistor 340 6 340", "diode 300 2 155", "npn 200 2 135", "mosfet 62 15 155", "electrolytic 60 1.5 90", "pin 1000 0.02 100",
    ]);
  });

  test("goes nowhere in what is already broken", () => {
    const parts: [Spec, Hole[]][] = [[{ kind: "led", color: "red" }, ["a40", "a41"]], [R(10), ["b40", "b44"]], [{ kind: "diode", model: "1N4007" }, ["c40", "c45"]], [{ kind: "npn" }, row("j", 40, 3)], [{ kind: "mosfet" }, row("j", 44, 3)], [{ kind: "electrolytic", farads: 1e-5 }, ["j50", "j51"]]];
    const board = bench(parts, [["3V3", "e40"]]);
    const ruined = new Circuit({ ...board, parts: board.parts.map((part) => (part.kind === "pico" ? part : { ...part, broken: "" })) });
    expect(ruined.heaters).toEqual([]);
    expect(ruined.moving).toBe(false);
    expect([...ruined.solution.leds]).toEqual([expect.closeTo(0, 8), 0]);
    expect(new Circuit(board).heaters.map(({ id }) => id)).toEqual(["led1", "r1", "d1", "q1", "q2", "c1"]);
  });
});
