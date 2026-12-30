import { describe, expect, test } from "vitest";
import { addPart, addWire, emptyBoard, findHole, remove, type Board, type LedColor } from "../../src/circuit/board.ts";
import { Circuit, type Drive } from "../../src/circuit/circuit.ts";
import { solve, type Element } from "../../src/circuit/solver.ts";

const wire = (board: Board, from: string, to: string) => addWire(board, "red", [findHole(board, from), findHole(board, to)]);

/** `pin` through a resistor and an LED to ground. Row 25 to 29 is the resistor, 29 to 30 the LED. */
function ledBoard(pin: string, ohms = 330, color: LedColor = "red", legs = ["c29", "c30"]): Board {
  let board = addPart(emptyBoard(), { kind: "resistor", ohms }, ["e25", "e29"]);
  board = addPart(board, { kind: "led", color }, legs);
  return wire(wire(board, pin, "a25"), "a30", "GND");
}
const led = (board: Board) => new Circuit(board).solution.amps.get("led1")!;

describe("solver", () => {
  const supply = (b: number, volts: number, limit = 1): Element => ({ kind: "supply", a: 0, b, volts, ohms: 0.001, limit });

  test("a divider is within 0.5 % of theory, and the currents add up", () => {
    const { volts, amps } = solve(3, [supply(1, 10), { kind: "resistor", a: 1, b: 2, ohms: 3000 }, { kind: "resistor", a: 2, b: 0, ohms: 1000 }]);
    expect(volts[0]).toBe(0);
    expect(volts[2]).toBeCloseTo(2.5, 4);
    expect(amps[1]).toBeCloseTo(0.0025, 7);
    expect(amps[0]).toBeCloseTo(amps[1], 7);
    expect(amps[2]).toBeCloseTo(amps[1], 7);
  });

  test("a supply holds its voltage up to its limit, then gives that and no more, and takes nothing back", () => {
    const load = (ohms: number) => solve(2, [supply(1, 5, 0.5), { kind: "resistor", a: 1, b: 0, ohms }]);
    expect(load(100).volts[1]).toBeCloseTo(5, 3);
    expect(load(2).volts[1]).toBeCloseTo(1, 6);
    expect(load(2).amps[0]).toBeCloseTo(0.5, 9);
    const { volts, amps } = solve(2, [supply(1, 5), supply(1, 3)]);
    expect(volts[1]).toBeCloseTo(5, 3);
    expect(amps[1]).toBe(0);
  });

  test("a source pulls either way", () => {
    const pull = (volts: number): Element => ({ kind: "source", a: 0, b: 1, volts, ohms: 1000 });
    const { volts, amps } = solve(2, [supply(1, 2), pull(3), { kind: "resistor", a: 1, b: 0, ohms: 100 }]);
    expect(volts[1]).toBeCloseTo(2, 3);
    expect(amps[1]).toBeCloseTo(0.001, 5);
    expect(solve(2, [supply(1, 2), pull(0)]).amps[1]).toBeCloseTo(-0.002, 5);
  });

  test("a diode follows Shockley's equation with its series resistance", () => {
    const diode: Element = { kind: "diode", a: 1, b: 0, saturation: 1e-12, thermal: 0.026, ohms: 5 };
    const forward = solve(2, [supply(1, 0.8), diode]);
    const current = forward.amps[1];
    expect(0.026 * Math.log(current / 1e-12 + 1) + 5 * current).toBeCloseTo(forward.volts[1], 9);
    expect(current).toBeGreaterThan(0.01);
    const reverse = solve(2, [supply(1, 5), { ...diode, a: 0, b: 1 }]);
    expect(reverse.amps[1]).toBeCloseTo(-1e-12, 15);
  });

  test("finds the answer for many diodes that hold each other up", () => {
    const diode = (a: number, b: number): Element => ({ kind: "diode", a, b, saturation: 1e-18, thermal: 0.05, ohms: 7 });
    const elements: Element[] = [supply(1, 12), { kind: "resistor", a: 1, b: 2, ohms: 100 }, diode(2, 3), diode(3, 4), diode(4, 0), diode(0, 3), { kind: "resistor", a: 3, b: 0, ohms: 1000 }];
    const { amps } = solve(5, elements);
    expect(amps[2]).toBeCloseTo(amps[1], 7);
    expect(amps[3] + amps[6] - amps[5]).toBeCloseTo(amps[2], 7);
    expect(amps[4]).toBeCloseTo(amps[3], 7);
    expect(amps[2]).toBeGreaterThan(0.01);
  });

  test("a source with a limit levels off towards it, and the search still arrives when it is far beyond", () => {
    const into = (volts: number) => solve(2, [{ kind: "source", a: 0, b: 1, volts, ohms: 40, limit: 0.01 }, { kind: "resistor", a: 1, b: 0, ohms: 1000 }]).volts[1];
    expect(into(100)).toBeCloseTo(10, 4);
    expect(into(-100)).toBeCloseTo(-10, 4);
  });

  test("a node that nothing holds is at ground", () => {
    expect(solve(3, [supply(1, 5), { kind: "resistor", a: 2, b: 2, ohms: 5 }]).volts[2]).toBe(0);
  });
});

describe("a board's circuit", () => {
  test("3.3 V through 330 ohm and a red LED gives 4 to 5 mA, and other colours less", () => {
    const amps = (["red", "yellow", "green", "blue"] as const).map((color) => led(ledBoard("3V3", 330, color)));
    expect(amps[0]).toBeGreaterThan(0.004);
    expect(amps[0]).toBeLessThan(0.005);
    expect(amps).toEqual([...amps].sort((a, b) => b - a));
    expect(amps[3]).toBeGreaterThan(0.001);
    expect(new Circuit(ledBoard("3V3")).solution.faults).toEqual([]);
  });

  test("an LED that is reversed, unconnected or without a path to ground stays dark", () => {
    expect(Math.abs(led(ledBoard("3V3", 330, "red", ["c30", "c29"])))).toBeLessThan(1e-9);
    expect(led(remove(ledBoard("3V3"), "wire2"))).toBeLessThan(1e-7);
    expect(led(remove(ledBoard("3V3"), "wire1"))).toBeLessThan(1e-7);
    const loose = new Circuit(addPart(emptyBoard(), { kind: "led", color: "blue" })).solution;
    expect(loose.amps.get("led1")).toBe(0);
  });

  test("a divider on the breadboard is within 0.5 % of theory, and an unused strip has no voltage", () => {
    let board = addPart(emptyBoard(), { kind: "resistor", ohms: 1000 }, ["e25", "e29"]);
    board = addPart(board, { kind: "resistor", ohms: 2200 }, ["d29", "d33"]);
    const circuit = new Circuit(wire(wire(board, "3V3", "a25"), "a33", "GND"));
    expect(Math.abs(circuit.stripVolts("29a")! / ((3.3 * 2200) / 3200) - 1)).toBeLessThan(0.005);
    expect(circuit.stripVolts("33a")).toBe(0);
    expect(circuit.stripVolts("60a")).toBeUndefined();
  });

  test("the Pico's supply pins have their voltages", () => {
    const at = (pin: string) => {
      const board = addPart(wire(wire(emptyBoard(), pin, "a40"), "a44", "GND"), { kind: "resistor", ohms: 1e6 }, ["e40", "e44"]);
      return new Circuit(board).stripVolts("40a")!;
    };
    expect(at("VBUS")).toBeCloseTo(5, 2);
    expect(at("VSYS")).toBeGreaterThan(4.6);
    expect(at("VSYS")).toBeLessThan(4.97);
    expect(at("3V3")).toBeCloseTo(3.3, 2);
    expect(at("ADC_VREF")).toBeCloseTo(3.3, 2);
    expect(at("RUN")).toBeCloseTo((3.3 * 1000) / 1050, 1);
    expect(at("3V3_EN")).toBeCloseTo((4.95 * 1000) / 1100, 1);
    expect(at("GND")).toBe(0);
  });

  test("a supply sags a little under load", () => {
    const loaded = (pin: string) => {
      const circuit = new Circuit(wire(wire(addPart(emptyBoard(), { kind: "resistor", ohms: 100 }, ["e40", "e44"]), pin, "a40"), "a44", "GND"));
      return [circuit.stripVolts("40a")!, circuit.solution.amps.get("r1")!];
    };
    const [vbus, i5] = loaded("VBUS");
    expect((5 - vbus) / i5).toBeCloseTo(0.1, 2);
    const [v3, i3] = loaded("3V3");
    expect((3.3 - v3) / i3).toBeCloseTo(0.05, 2);
    const [vref, iref] = loaded("ADC_VREF");
    expect((3.3 - vref) / iref).toBeCloseTo(200, 0);
    const [vsys, is] = loaded("VSYS");
    expect(vsys).toBeCloseTo(5 - 0.026 * Math.log(is / 1e-6 + 1) - 0.15 * is, 3);
  });

  test("a pin drives its LED at each strength, or sinks it, and its pull resistors only just", () => {
    const circuit = new Circuit(ledBoard("GP15"));
    const amps = () => circuit.solution.amps.get("led1")!;
    expect(circuit.leds).toEqual(["led1", "pico"]);
    expect(amps()).toBeLessThan(1e-9);
    const rising = (["high 2", "high 4", "high 8", "high 12"] as const).map((drive) => (circuit.drive(15, drive), amps()));
    expect(rising).toEqual([...rising].sort((a, b) => a - b));
    expect(new Set(rising).size).toBe(4);
    expect(rising[1]).toBeGreaterThan(0.004);
    expect(circuit.pinVolts(15)).toBeCloseTo(3.3 - 19 * 0.08 * Math.atanh(rising[3] / 0.08), 6);
    expect([...circuit.solution.leds]).toEqual([rising[3], 0]);
    circuit.drive(15, "up");
    expect(amps()).toBeGreaterThan(1e-5);
    expect(amps()).toBeLessThan(5e-5);
    circuit.drive(15, "low 4");
    expect(amps()).toBeCloseTo(0, 9);
    circuit.drive(15, "none");
    expect(amps()).toBeLessThan(1e-9);
  });

  test("a red LED straight across 3V3 carries what a real 5 mm one does, 60 to 130 mA", () => {
    const bare = wire(wire(addPart(emptyBoard(), { kind: "led", color: "red" }, ["e29", "e30"]), "3V3", "a29"), "a30", "GND");
    expect(led(bare)).toBeGreaterThan(0.06);
    expect(led(bare)).toBeLessThan(0.13);
  });

  test("a shorted pin gives no more than its drive strength lets through, whether it drives high or sinks", () => {
    const short = (to: string, drive: Drive) => {
      const circuit = new Circuit(wire(emptyBoard(), "GP15", to));
      circuit.drive(15, drive);
      return Number(/^Pin GP15 carries (\d+) mA/.exec(circuit.solution.faults[0])![1]);
    };
    const strengths = [2, 4, 8, 12] as const;
    expect(strengths.map((mA) => short("GND", `high ${mA}`))).toEqual([22, 34, 59, 78]);
    expect(strengths.map((mA) => short("3V3", `low ${mA}`))).toEqual([22, 34, 59, 78]);
  });

  test("a pin straight into a transistor's base at 4 mA gives nearly all it can, and no more", () => {
    let board = addPart(emptyBoard(), { kind: "npn" }, ["a40", "a41", "a42"]);
    board = wire(wire(board, "GP15", "b41"), "b40", "GND");
    const circuit = new Circuit(board);
    circuit.drive(15, "high 4");
    expect(circuit.pinVolts(15)).toBeLessThan(1.2);
    expect(circuit.solution.faults).toEqual([expect.stringMatching(/^Pin GP15 carries 3[345] mA/)]);
  });

  test("at a small current a pin drops what its drive strength's resistance makes of it", () => {
    const circuit = new Circuit(wire(wire(addPart(emptyBoard(), { kind: "resistor", ohms: 10000 }, ["e25", "e29"]), "GP15", "a25"), "a29", "GND"));
    const ohms = ([2, 4, 8, 12] as const).map((mA) => {
      circuit.drive(15, `high ${mA}`);
      return (3.3 - circuit.pinVolts(15)) / circuit.solution.amps.get("r1")!;
    });
    expect(ohms.map(Math.round)).toEqual([55, 40, 24, 19]);
  });

  // RP2040 datasheet, Figure 172: the drop in V driving low and driving high. A load sized for the smaller drop must get less than the current,
  // and one sized for the larger drop more.
  test.each([
    [2, 10, 0.45, 0.7], [2, 20, 1.05, 2.18],
    [4, 10, 0.3, 0.45], [4, 20, 0.64, 1.03],
    [8, 10, 0.18, 0.27], [8, 20, 0.38, 0.57],
    [12, 10, 0.16, 0.23], [12, 20, 0.32, 0.47],
  ] as const)("at the %i mA setting a pin drops at %i mA between %f and %f V, high or low", (strength, mA, least, most) => {
    for (const [level, rail] of [["high", "GND"], ["low", "3V3"]] as const) {
      const amps = (drop: number) => {
        const load = addPart(emptyBoard(), { kind: "resistor", ohms: (3.3 - drop) / (mA / 1000) }, ["e25", "e29"]);
        const circuit = new Circuit(wire(wire(load, "GP15", "a25"), "a29", rail));
        circuit.drive(15, `${level} ${strength}`);
        return Math.abs(circuit.solution.amps.get("r1")!) * 1000;
      };
      expect(amps(least)).toBeLessThan(mA);
      expect(amps(most)).toBeGreaterThan(mA);
    }
  });

  test("two pins that fight meet half way", () => {
    const circuit = new Circuit(wire(emptyBoard(), "GP2", "GP3"));
    circuit.drive(2, "high 4");
    circuit.drive(3, "low 4");
    expect(circuit.pinVolts(2)).toBeCloseTo(1.65, 6);
  });

  test("pins read each other through a wire, and a free pin reads itself", () => {
    const circuit = new Circuit(wire(emptyBoard(), "GP2", "GP3"));
    circuit.drive(2, "high 4");
    expect(circuit.pinVolts(3)).toBeCloseTo(3.3, 3);
    circuit.drive(3, "down");
    expect(circuit.pinVolts(3)).toBeCloseTo((3.3 * 60000) / 60040, 4);
    const grounded = new Circuit(wire(emptyBoard(), "GP2", "GND"));
    grounded.drive(2, "up");
    expect(grounded.pinVolts(2)).toBe(0);
    circuit.drive(7, "up");
    expect(circuit.pinVolts(7)).toBe(3.3);
    circuit.drive(7, "low 4");
    expect(circuit.pinVolts(7)).toBe(0);
  });

  test("the Pico's own LED hangs on GP25", () => {
    const circuit = new Circuit(emptyBoard());
    circuit.drive(25, "high 4");
    expect(circuit.solution.amps.get("pico")).toBeGreaterThan(0.002);
    expect(circuit.solution.amps.get("pico")).toBeLessThan(0.003);
  });

  test("a button joins its rows only while it is pressed, and its facing legs always", () => {
    let board = addPart(emptyBoard(), { kind: "button" }, ["e40", "f40", "e42", "f42"]);
    board = wire(wire(board, "GP14", "j40"), "a42", "GND");
    const circuit = new Circuit(board);
    circuit.drive(14, "up");
    expect(circuit.pinVolts(14)).toBeCloseTo(3.3, 2);
    circuit.contact("button1", true);
    expect(circuit.pinVolts(14)).toBeLessThan(0.001);
    circuit.contact("button1", false);
    expect(circuit.pinVolts(14)).toBeCloseTo(3.3, 2);
    circuit.contact("no such button", true);
  });

  test("says in words what carries too much", () => {
    const bare = wire(wire(addPart(emptyBoard(), { kind: "led", color: "red" }, ["e29", "e30"]), "3V3", "a29"), "a30", "GND");
    expect(new Circuit(bare).solution.faults).toEqual([expect.stringMatching(/^The red LED led1 carries \d+ mA\. It is made for 20 mA at most\./)]);

    const direct = new Circuit(wire(wire(addPart(emptyBoard(), { kind: "led", color: "red" }, ["e29", "e30"]), "GP15", "a29"), "a30", "GND"));
    expect(direct.solution.faults).toEqual([]);
    direct.drive(15, "high 4");
    expect(direct.solution.faults).toEqual([expect.stringMatching(/^The red LED led1 carries 2\d mA/), expect.stringMatching(/^Pin GP15 carries 2\d mA\. A pin of the Pico is made for 12 mA/)]);

    const small = (pin: string, ohms: number) => new Circuit(wire(wire(addPart(emptyBoard(), { kind: "resistor", ohms }, ["e25", "e29"]), pin, "a25"), "a29", "GND")).solution.faults;
    expect(small("3V3", 47)).toEqual([]);
    expect(small("3V3", 39)).toEqual([expect.stringMatching(/^The 39 Ω resistor r1 turns 0\.28 W into heat\. It is made for 0\.25 W/)]);
    expect(small("3V3", 10)).toEqual([expect.stringMatching(/resistor/), expect.stringMatching(/^The 3V3 pin gives 32\d mA\. Keep it below 300 mA\./)]);

    expect(new Circuit(wire(emptyBoard(), "3V3", "GND")).solution.faults).toEqual([expect.stringMatching(/^3V3 is shorted to ground\. Its supply gives all it can, 800 mA/)]);
    expect(new Circuit(wire(emptyBoard(), "VBUS", "GND")).solution.faults).toEqual([expect.stringMatching(/^VBUS is shorted to ground\. Its supply gives all it can, 500 mA/)]);
    expect(new Circuit(wire(emptyBoard(), "VBUS", "GP2")).solution.faults).toEqual([expect.stringMatching(/^Pin GP2 is at 5\.0 V/)]);
  });

  test("the same board always gives the same numbers, also when a state comes back", () => {
    const circuit = new Circuit(ledBoard("GP15"));
    circuit.drive(15, "high 4");
    const first = circuit.solution;
    circuit.drive(15, "low 4");
    expect(circuit.solution).not.toBe(first);
    circuit.drive(15, "high 4");
    expect(circuit.solution).toBe(first);
    const again = new Circuit(ledBoard("GP15"));
    again.drive(15, "high 4");
    expect([...again.solution.volts]).toEqual([...first.volts]);
  });
});
