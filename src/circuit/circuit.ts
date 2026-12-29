// The electrical network of a board: which holes and legs are joined, what is between them, and the solved voltages and currents.
import { HOLES, PICO_PINS, describe, endHole, isPlaced, type Board, type LedColor } from "./board.ts";
import { solve, type Element } from "./solver.ts";

/** What a GPIO pin does to its wire: drive it high or low with a rated strength in mA, or only listen, with or without a pull resistor. */
export type Drive = "none" | "up" | "down" | `${"high" | "low"} ${2 | 4 | 8 | 12}`;

/** Approximate resistance of a GPIO's output transistors at each drive strength. */
const OUTPUT_OHMS: Record<string, number> = { 2: 70, 4: 40, 8: 24, 12: 17 };
const PULL_OHMS = 60e3;
const CLOSED_OHMS = 0.05;
const OPEN_OHMS = 1e10;

/** Typical 5 mm LEDs: the voltage at 4 mA. */
const LED_VOLTS: Record<LedColor, number> = { red: 1.8, yellow: 1.95, green: 2.05, blue: 2.85 };
const LED = { thermal: 0.0517, ohms: 7 };
const ledDiode = (a: number, b: number, color: LedColor): Element =>
  ({ kind: "diode", a, b, ...LED, saturation: 0.004 / Math.expm1((LED_VOLTS[color] - 0.004 * LED.ohms) / LED.thermal) });

/** The most that each thing may carry, in amps. The Pico's figures are from its datasheet. */
const MAX = { led: 0.02, pin: 0.012, supply: 0.3 };
const RESISTOR_WATTS = 0.25;

export type Solution = {
  /** The voltage of each node. */
  volts: Float64Array;
  /** The current through each LED, in the order of `Circuit.leds`. */
  leds: Float64Array;
  /** The current through each part, by id, from its first leg to its last. */
  amps: ReadonlyMap<string, number>;
  /** What carries more than it should, in words. */
  faults: string[];
};

export class Circuit {
  /** The ids of the LEDs. The last one is the green LED on the Pico itself. */
  readonly leds: string[] = [];
  private readonly nodes = new Map<string, number>();
  private readonly elements: Element[] = [];
  /** The element of each part, and of each GPIO pin that something is connected to. */
  private readonly partElement = new Map<string, number>();
  private readonly pinElement = new Map<number, number>();
  private readonly pinNode: number[] = [];
  private readonly drives: Drive[] = new Array<Drive>(30).fill("none");
  /** What each pin's driver or pull resistor holds it at when nothing else is connected. */
  private readonly ownVolts = new Float64Array(30);
  private readonly solved = new Map<string, Solution>();
  private readonly board: Board;

  constructor(board: Board) {
    this.board = board;
    const joined = new Map<string, string>();
    const root = (net: string): string => {
      const up = joined.get(net);
      return up === undefined ? net : root(up);
    };
    const join = (a: string, b: string) => {
      if (root(a) !== root(b)) joined.set(root(a), root(b));
    };
    const legNet = (id: string, at: unknown, leg: number) => (Array.isArray(at) ? HOLES.get(at[leg])!.strip : `${id}.${leg}`);
    for (const wire of board.wires) {
      const [a, b] = wire.ends.map(endHole);
      if (a && b) join(HOLES.get(a)!.strip, HOLES.get(b)!.strip);
    }
    const pico = board.parts.filter(isPlaced).find((part) => part.kind === "pico");
    const pinNet = (name: string) => (pico && PICO_PINS.includes(name) ? HOLES.get(pico.at[PICO_PINS.indexOf(name)])!.strip : `pico.${name}`);
    PICO_PINS.forEach((name, i) => name === "GND" && pico && join(HOLES.get(pico.at[i])!.strip, "ground"));
    for (const part of board.parts) {
      if (part.kind !== "button") continue;
      join(legNet(part.id, part.at, 0), legNet(part.id, part.at, 1));
      join(legNet(part.id, part.at, 2), legNet(part.id, part.at, 3));
    }

    const numbers = new Map([[root("ground"), 0]]);
    const node = (net: string) => {
      const key = root(net);
      if (!numbers.has(key)) numbers.set(key, numbers.size);
      this.nodes.set(net, numbers.get(key)!);
      return numbers.get(key)!;
    };
    const add = (element: Element) => this.elements.push(element) - 1;
    this.nodes.set("ground", 0);

    // The USB cable feeds 5 V in. A diode passes it on to VSYS, and the Pico's regulator makes 3.3 V.
    add({ kind: "supply", a: 0, b: node(pinNet("VBUS")), volts: 5, ohms: 0.1, limit: 0.5 });
    add({ kind: "diode", a: node(pinNet("VBUS")), b: node(pinNet("VSYS")), saturation: 1e-6, thermal: 0.026, ohms: 0.05 });
    add({ kind: "supply", a: 0, b: node(pinNet("3V3")), volts: 3.3, ohms: 0.05, limit: 0.8 });
    add({ kind: "resistor", a: node(pinNet("3V3")), b: node(pinNet("ADC_VREF")), ohms: 200 });
    add({ kind: "resistor", a: node(pinNet("3V3")), b: node(pinNet("RUN")), ohms: 50e3 });
    add({ kind: "resistor", a: node(pinNet("VSYS")), b: node(pinNet("3V3_EN")), ohms: 100e3 });

    for (const part of board.parts) {
      if (part.kind === "pico") continue;
      const a = node(legNet(part.id, part.at, 0));
      const b = node(legNet(part.id, part.at, part.kind === "button" ? 2 : 1));
      if (part.kind === "led") this.leds.push(part.id);
      this.partElement.set(part.id, add(
        part.kind === "led" ? ledDiode(a, b, part.color) : { kind: "resistor", a, b, ohms: part.kind === "resistor" ? part.ohms : OPEN_OHMS },
      ));
    }
    this.leds.push("pico");
    const onboard = node("pico.led");
    add({ kind: "resistor", a: node(pinNet("GP25")), b: onboard, ohms: 470 });
    this.partElement.set("pico", add(ledDiode(onboard, 0, "green")));

    // A pin with nothing on it needs no solving, and most pins have nothing on them.
    const pins = Array.from({ length: 30 }, (_, pin) => root(pinNet(`GP${pin}`)));
    for (const [pin, key] of pins.entries()) {
      if (pins.indexOf(key) !== pin) node(key);
    }
    for (let pin = 0; pin < 30; pin++) {
      const key = pins[pin];
      this.pinNode.push(numbers.get(key) ?? -1);
      if (this.pinNode[pin] >= 0) this.pinElement.set(pin, add({ kind: "resistor", a: 0, b: node(pinNet(`GP${pin}`)), ohms: OPEN_OHMS }));
    }
    for (const { strip } of HOLES.values()) if (numbers.has(root(strip))) node(strip);
    this.nodeCount = numbers.size;
    this.solution = this.current();
  }

  private readonly nodeCount: number;
  /** The state of the network now. */
  solution: Solution;

  /** Change what a GPIO pin does. */
  drive(pin: number, drive: Drive): void {
    if (this.drives[pin] === drive) return;
    this.drives[pin] = drive;
    const [level, strength] = drive.split(" ");
    this.ownVolts[pin] = level === "high" || level === "up" ? 3.3 : 0;
    const element = this.pinElement.get(pin);
    if (element === undefined) return;
    const b = this.pinNode[pin];
    this.elements[element] = drive === "none" ? { kind: "resistor", a: 0, b, ohms: OPEN_OHMS }
      : { kind: "source", a: 0, b, volts: this.ownVolts[pin], ohms: strength ? OUTPUT_OHMS[strength] : PULL_OHMS };
    this.solution = this.current();
  }

  /** Open or close a button's contacts. */
  contact(id: string, closed: boolean): void {
    const element = this.elements[this.partElement.get(id) ?? -1];
    if (element?.kind !== "resistor") return;
    element.ohms = closed ? CLOSED_OHMS : OPEN_OHMS;
    this.solution = this.current();
  }

  /** The voltage at a GPIO pin. A pin with nothing on it follows its own driver or pull resistor. */
  pinVolts(pin: number): number {
    return this.pinNode[pin] >= 0 ? this.solution.volts[this.pinNode[pin]] : this.ownVolts[pin];
  }

  /** The voltage of a strip of the breadboard, or undefined when nothing is connected to it. */
  stripVolts(strip: string): number | undefined {
    const node = this.nodes.get(strip);
    return node === undefined ? undefined : this.solution.volts[node];
  }

  /** Solve the network, or recall the answer: firmware that toggles a pin comes back to the same few states thousands of times a second. */
  private current(): Solution {
    let key = "";
    for (const pin of this.pinElement.keys()) key += `${this.drives[pin]},`;
    for (const part of this.board.parts) if (part.kind === "button") key += (this.elements[this.partElement.get(part.id)!] as { ohms: number }).ohms;
    const known = this.solved.get(key);
    if (known) return known;
    const { volts, amps } = solve(this.nodeCount, this.elements);
    const through = new Map([...this.partElement].map(([id, element]) => [id, amps[element]]));
    const solution: Solution = {
      volts,
      leds: Float64Array.from(this.leds, (id) => through.get(id)!),
      amps: through,
      faults: this.faults(volts, amps),
    };
    if (this.solved.size > 4096) this.solved.clear();
    this.solved.set(key, solution);
    return solution;
  }

  private faults(volts: Float64Array, amps: Float64Array): string[] {
    const mA = (a: number) => `${Math.round(Math.abs(a) * 1000)} mA`;
    const found: string[] = [];
    for (const part of this.board.parts) {
      const element = this.partElement.get(part.id)!;
      const current = amps[element];
      if (part.kind === "led" && current > MAX.led) found.push(`The ${describe(part)} carries ${mA(current)}. It is made for ${mA(MAX.led)} at most. Put a larger resistor in series with it.`);
      if (part.kind === "resistor" && current ** 2 * part.ohms > RESISTOR_WATTS) {
        found.push(`The ${describe(part)} turns ${(current ** 2 * part.ohms).toFixed(2)} W into heat. It is made for ${RESISTOR_WATTS} W at most.`);
      }
    }
    for (const [pin, element] of this.pinElement) {
      if (Math.abs(amps[element]) > MAX.pin) found.push(`Pin GP${pin} carries ${mA(amps[element])}. A pin of the Pico is made for ${mA(MAX.pin)} at most.`);
      if (volts[this.pinNode[pin]] > 3.63) found.push(`Pin GP${pin} is at ${volts[this.pinNode[pin]].toFixed(1)} V. The Pico's pins are made for 3.3 V.`);
    }
    for (const [name, element] of [["VBUS", 0], ["3V3", 2]] as const) {
      const supply = this.elements[element];
      if (volts[supply.b] < 1) found.push(`${name} is shorted to ground. Its supply gives all it can, ${mA(amps[element])}. Take out the wire that joins them.`);
      else if (amps[element] > MAX.supply) found.push(`The ${name} pin gives ${mA(amps[element])}. Keep it below ${mA(MAX.supply)}.`);
    }
    return found;
  }
}
