// The electrical network of a board: which holes and legs are joined, what is between them, and the solved voltages and currents.
import { CATALOG, CHIPS, HOLES, PICO_PINS, SEGMENTS, describe, endHole, isPlaced, type Board, type LedColor, type Part, type Point } from "./board.ts";
import { Network, type Element } from "./solver.ts";
import { Transient } from "./transient.ts";

/** What a GPIO pin does to its wire: drive it high or low with a rated strength in mA, or only listen, with or without a pull resistor. */
export type Drive = "none" | "up" | "down" | `${"high" | "low"} ${2 | 4 | 8 | 12}`;

/**
 * A GPIO's output at each drive strength: a resistance at small currents, levelling off at `amps`. It follows the typical curves in the RP2040
 * datasheet, Figure 172 (section 5.5.3.5, "Interpreting GPIO output voltage specifications"). One curve serves both directions, and lies
 * between them. Voltage drop at the pin in V, driving high / driving low:
 *    2 mA: 0.70 / 0.45 at 10 mA, 1.19 / 0.72 at 15 mA, 2.18 / 1.05 at 20 mA
 *    4 mA: 0.45 / 0.30 at 10 mA, 1.03 / 0.64 at 20 mA, 1.45 / 0.84 at 25 mA
 *    8 mA: 0.27 / 0.18 at 10 mA, 0.57 / 0.38 at 20 mA, 0.92 / 0.59 at 30 mA
 *   12 mA: 0.23 / 0.16 at 10 mA, 0.47 / 0.32 at 20 mA, 0.75 / 0.49 at 30 mA
 * The datasheet's table guarantees at most 0.5 V of drop at the rated current, which all of them keep well within.
 */
const OUTPUT: Record<string, { ohms: number; amps: number }> = {
  2: { ohms: 55, amps: 0.022 },
  4: { ohms: 40, amps: 0.035 },
  8: { ohms: 24, amps: 0.06 },
  12: { ohms: 19, amps: 0.08 },
};
const PULL_OHMS = 60e3;
const CLOSED_OHMS = 0.05;
export const OPEN_OHMS = 1e10;
/** What is left of a pin that was destroyed: a leak to ground. */
const DEAD_OHMS = 1000;

/** The voltage of LED chips at 4 mA. The green one in an RGB LED is of the same kind as the blue one. */
const LED_VOLTS: Record<LedColor | "bright green", number> = { red: 1.8, yellow: 1.95, green: 2.05, blue: 2.85, "bright green": 2.8 };
/**
 * `ohms` sets how steeply the current of a 5 mm LED rises above its knee, used for every colour. It is fitted to the forward current against
 * forward voltage curve of a red HLMP-3301 (datasheet, Figure 2): about 2.1 V at 20 mA, 2.95 V at 60 mA and 3.55 V at 90 mA, so about 80 mA
 * at 3.3 V. Vishay's TLHR5400 (datasheet, Fig. 4) gives about 120 mA there. A red one straight across 3.3 V here carries about 90 mA.
 */
const LED = { thermal: 0.0517, ohms: 15 };
const ledDiode = (a: number, b: number, color: keyof typeof LED_VOLTS): Element =>
  ({ kind: "diode", a, b, ...LED, saturation: 0.004 / Math.expm1((LED_VOLTS[color] - 0.004 * LED.ohms) / LED.thermal) });

const DIODE = {
  "1N4148": { saturation: 2.52e-9, thermal: 0.0453, ohms: 0.57, most: 0.3 },
  "1N4007": { saturation: 7e-9, thermal: 0.0465, ohms: 0.034, most: 1 },
};
const NPN = { saturation: 6.7e-15, gain: 160, breakdown: 40, most: 0.2 };
/** An IRLZ44N: 35 milliohms at 4 V on its gate. */
const MOSFET = { threshold: 1.8, strength: 13, breakdown: 55, body: 0.8 };
const POT_OHMS = 10e3;
/** A small brushed motor for 3 to 6 V. `held` is its friction with two fingers on the shaft. */
const MOTOR = { ohms: 10, henries: 2e-3, rotor: { torque: 0.004, inertia: 3e-7, friction: 1.6e-4 }, held: 6e-4 };
/** Above this the brushes of a motor, or the contacts that open, make a spark. */
const SPARK_VOLTS = 300;
const SERVO = { rest: 800, moving: 22 };
const CAPACITOR = { ceramic: { ohms: 0.02 }, electrolytic: { ohms: 0.3, rated: 16, backwards: 1.2, leak: 6 } };
/** What the small boards draw from their supply. */
const MODULE_OHMS = { oled: 330, thermometer: 47e3, accelerometer: 22e3 };
const METER = { volts: 10e6, amps: 0.1, ohms: { volts: 0.4, ohms: 1000 }, diode: { volts: 3, ohms: 2000 } };
const PROBE_OHMS = 1e6;
/** A Pico's pin protects itself with diodes that conduct beyond these voltages. */
const PIN_CLAMP = { low: -0.6, high: 3.9, ohms: 30 };

/** Capacitance that wires and pins have without anyone wanting it: for each strip, each cm of wire, each pin of a chip. */
const STRAY = { strip: 3e-12, wire: 1.5e-12, pin: 6e-12 };

/** The most that each thing may carry, in amps. The Pico's figures are from its datasheet. */
const MAX = { led: 0.02, pin: 0.012, supply: 0.3 };
const RESISTOR_WATTS = 0.25;

/** The resistance of the light sensor (a GL5528: 10 kilohms at 10 lux) and of the thermistor (10 kilohms at 25 °C, B = 3950). */
export const ldrOhms = (lux: number) => Math.min(1e6, 1e4 * (Math.max(lux, 0.001) / 10) ** -0.65);
export const ntcOhms = (celsius: number) => 1e4 * Math.exp(3950 * (1 / (celsius + 273.15) - 1 / 298.15));

export type Solution = {
  /** The voltage of each node. */
  volts: Float64Array;
  /** The current through each LED, in the order of `Circuit.leds`. */
  leds: Float64Array;
  /** The current through each part, by id, from its first leg to its last. */
  amps: ReadonlyMap<string, number>;
  /** The power that heats each part, in the order of `Circuit.heaters`. */
  watts: Float64Array;
  /** What carries more than it should, in words. */
  faults: string[];
};
/** A line of a bus as the chips on it see it: its voltage when released and when pulled low, and how fast it rises (its time constant, in seconds). */
export type Line = { high: number; low: number; rise: number };

type Heater = { id: string; kind: Part["kind"] | "pin"; elements: number[] };

export class Circuit {
  /** The LEDs by name: a part's id, or its id and the chip or segment, such as "rgb1.red". The last one is the green LED on the Pico itself. */
  readonly leds: string[] = [];
  /** What gets hot: parts by their id, and the Pico's pins as "GP15". */
  readonly heaters: Heater[] = [];
  /** The state of the network now. */
  solution: Solution;
  private readonly nodes = new Map<string, number>();
  private readonly elements: Element[] = [];
  private readonly ledElement: number[] = [];
  /** The element whose current stands for each part, and that of each GPIO pin that something is connected to. */
  private readonly partElement = new Map<string, number>();
  private readonly pinElement = new Map<number, number>();
  /** Resistances that the world around the circuit changes: contacts, sensors, a servo's motor. */
  private readonly variable = new Map<string, number>();
  private readonly pinNode: number[] = [];
  private readonly drives: Drive[] = new Array<Drive>(30).fill("none");
  /** What each pin's driver or pull resistor holds it at when nothing else is connected. */
  private readonly ownVolts = new Float64Array(30);
  private readonly dead: ReadonlySet<number>;
  private readonly solved = new Map<string, Solution>();
  private readonly floats = new Map<string, number>();
  private readonly lines = new Map<string, Line>();
  private readonly board: Board;
  private readonly nodeCount: number;
  /** Set when something on the board stores energy, so that time matters. */
  private readonly network: Network | null;
  private readonly transient: Transient | null;
  private readonly coils = new Map<string, Extract<Element, { kind: "coil" }>>();
  private readonly charges = new Map<string, Extract<Element, { kind: "capacitor" }>>();

  /** `before` is the circuit that this one takes the place of. Charges, coil currents and turning motors stay as they are. */
  constructor(board: Board, before?: Circuit) {
    this.board = board;
    const joined = new Map<string, string>();
    const root = (net: string): string => {
      const up = joined.get(net);
      return up === undefined ? net : root(up);
    };
    const join = (a: string, b: string) => {
      if (root(a) !== root(b)) joined.set(root(a), root(b));
    };
    const net = (point: Point) => this.netOf(point);
    const leg = (part: Part, i: number) => net(`${part.id}.${i}`);
    for (const wire of board.wires) {
      const [a, b] = wire.ends.map(endHole);
      if (a && b) join(net(a), net(b));
    }
    const pico = board.parts.find((part) => part.kind === "pico");
    this.dead = new Set(pico?.dead);
    const pinNet = (name: string) => (pico && PICO_PINS.includes(name) ? leg(pico, PICO_PINS.indexOf(name)) : `pico.${name}`);
    PICO_PINS.forEach((name, i) => name === "GND" && pico && join(leg(pico, i), "ground"));
    for (const part of board.parts) {
      if (part.kind === "button") {
        join(leg(part, 0), leg(part, 1));
        join(leg(part, 2), leg(part, 3));
      }
      if (part.kind === "digit") join(leg(part, 2), leg(part, 7));
    }

    const numbers = new Map([[root("ground"), 0]]);
    const node = (name: string) => {
      const key = root(name);
      if (!numbers.has(key)) numbers.set(key, numbers.size);
      this.nodes.set(name, numbers.get(key)!);
      return numbers.get(key)!;
    };
    const add = (element: Element) => this.elements.push(element) - 1;
    const resistor = (a: number, b: number, ohms: number) => add({ kind: "resistor", a, b, ohms });
    this.nodes.set("ground", 0);

    // The USB cable feeds 5 V in. A diode passes it on to VSYS, and the Pico's regulator makes 3.3 V.
    add({ kind: "supply", a: 0, b: node(pinNet("VBUS")), volts: 5, ohms: 0.1, limit: 0.5 });
    add({ kind: "diode", a: node(pinNet("VBUS")), b: node(pinNet("VSYS")), saturation: 1e-6, thermal: 0.026, ohms: 0.05 });
    add({ kind: "supply", a: 0, b: node(pinNet("3V3")), volts: 3.3, ohms: 0.05, limit: 0.8 });
    resistor(node(pinNet("3V3")), node(pinNet("ADC_VREF")), 200);
    resistor(node(pinNet("3V3")), node(pinNet("RUN")), 50e3);
    resistor(node(pinNet("VSYS")), node(pinNet("3V3_EN")), 100e3);

    const light = (name: string, a: number, b: number, color: keyof typeof LED_VOLTS, broken: boolean) => {
      const element = add(broken ? { kind: "resistor", a, b, ohms: OPEN_OHMS } : ledDiode(a, b, color));
      this.leds.push(name);
      this.ledElement.push(element);
      return element;
    };
    const vary = (id: string, a: number, b: number, ohms: number) => {
      const element = resistor(a, b, ohms);
      this.variable.set(id, element);
      return element;
    };
    for (const part of board.parts) {
      if (part.kind === "pico") continue;
      const at = CATALOG[part.kind].legs.map((_, i) => node(leg(part, i)));
      const { id } = part;
      const broken = part.broken !== undefined;
      const [a, b] = at;
      /** The elements in which this part turns power into heat. The first one's current stands for the part. */
      let hot: number[] = [];
      switch (part.kind) {
        case "resistor":
          hot = [resistor(a, b, broken ? OPEN_OHMS : part.ohms)];
          break;
        case "led":
          hot = [light(id, a, b, part.color, broken)];
          break;
        case "rgb":
          hot = (["red", "green", "blue"] as const).map((color) => light(`${id}.${color}`, at[CHIPS[color]], b, color === "green" ? "bright green" : color, broken));
          break;
        case "digit":
          hot = Object.entries(SEGMENTS).map(([name, i]) => light(`${id}.${name}`, at[i], at[2], "red", broken));
          break;
        case "button":
          this.partElement.set(id, vary(id, a, at[2], OPEN_OHMS));
          break;
        case "pot":
          // A track with a slider on it. The very ends still have an ohm or so.
          this.partElement.set(id, resistor(a, b, Math.max(1, POT_OHMS * part.set)));
          resistor(b, at[2], Math.max(1, POT_OHMS * (1 - part.set)));
          break;
        case "ldr":
          this.partElement.set(id, vary(id, a, b, ldrOhms(board.room.lux)));
          break;
        case "ntc":
          this.partElement.set(id, vary(id, a, b, ntcOhms(board.room.celsius)));
          break;
        case "ceramic":
        case "electrolytic": {
          if (broken) {
            resistor(a, b, OPEN_OHMS);
            break;
          }
          const charge: Element = { kind: "capacitor", a, b, farads: part.farads, ohms: CAPACITOR[part.kind].ohms, volts: before?.charges.get(id)?.volts ?? 0, lag: 0 };
          this.charges.set(id, charge);
          this.partElement.set(id, add(charge));
          const { rated, backwards, leak } = CAPACITOR.electrolytic;
          if (part.kind === "electrolytic") hot = [add({ kind: "clamp", a, b, low: -backwards, high: rated * 1.3, ohms: leak })];
          break;
        }
        case "diode":
          hot = [add(broken ? { kind: "resistor", a, b, ohms: OPEN_OHMS } : { kind: "diode", a, b, ...DIODE[part.model] })];
          break;
        case "npn": {
          const [emitter, base, collector] = at;
          if (broken) resistor(collector, emitter, OPEN_OHMS);
          else hot = [add({ kind: "npn", a: collector, b: emitter, gate: base, saturation: NPN.saturation, gain: NPN.gain }), add({ kind: "clamp", a: collector, b: emitter, low: -7, high: NPN.breakdown, ohms: 5 })];
          break;
        }
        case "mosfet": {
          const [gate, drain, source] = at;
          if (broken) resistor(drain, source, OPEN_OHMS);
          else {
            hot = [
              add({ kind: "mosfet", a: drain, b: source, gate, threshold: MOSFET.threshold, strength: MOSFET.strength }),
              add({ kind: "clamp", a: drain, b: source, low: -MOSFET.body, high: MOSFET.breakdown, ohms: 0.05 }),
            ];
          }
          break;
        }
        case "motor": {
          const old = before?.coils.get(id);
          const coil: Element = { kind: "coil", a, b, henries: MOTOR.henries, ohms: MOTOR.ohms, amps: old?.amps ?? 0, emf: old?.emf ?? 0, lag: 0, rotor: { ...MOTOR.rotor, speed: old?.rotor?.speed ?? 0 } };
          this.coils.set(id, coil);
          this.partElement.set(id, add(coil));
          add({ kind: "clamp", a, b, low: -SPARK_VOLTS, high: SPARK_VOLTS, ohms: 100 });
          break;
        }
        case "servo":
          this.partElement.set(id, vary(id, b, a, SERVO.rest));
          resistor(at[2], a, 1e5);
          break;
        case "piezo":
          // Its capacitance (some 15 nF) charges in under a microsecond, which nobody hears, so it is left out.
          this.partElement.set(id, resistor(a, b, 1e6));
          break;
        case "oled":
        case "accelerometer":
          this.partElement.set(id, resistor(b, a, MODULE_OHMS[part.kind]));
          break;
        case "thermometer":
          this.partElement.set(id, resistor(a, b, MODULE_OHMS.thermometer));
          break;
      }
      if (hot.length > 0) {
        if (!this.partElement.has(id)) this.partElement.set(id, hot[0]);
        if (!broken) this.heaters.push({ id, kind: part.kind, elements: hot });
      }
    }
    const onboard = node("pico.led");
    resistor(node(pinNet("GP25")), onboard, 470);
    this.partElement.set("pico", light("pico", onboard, 0, "green", false));
    this.connectInstruments(add, (point) => node(net(point)));

    // A pin with nothing on it needs no solving, and most pins have nothing on them.
    const pins = Array.from({ length: 30 }, (_, pin) => root(pinNet(`GP${pin}`)));
    for (const [pin, key] of pins.entries()) {
      if (pins.indexOf(key) !== pin) node(key);
    }
    for (let pin = 0; pin < 30; pin++) {
      const key = pins[pin];
      this.pinNode.push(numbers.get(key) ?? -1);
      if (this.pinNode[pin] < 0) continue;
      const b = node(pinNet(`GP${pin}`));
      this.pinElement.set(pin, resistor(0, b, this.dead.has(pin) ? DEAD_OHMS : OPEN_OHMS));
      // GP25 only has the Pico's own LED on it. It has no leg that anything could reach.
      if (b !== 0 && !this.dead.has(pin) && PICO_PINS.includes(`GP${pin}`)) this.heaters.push({ id: `GP${pin}`, kind: "pin", elements: [add({ kind: "clamp", a: b, b: 0, ...PIN_CLAMP })] });
    }
    for (const { strip } of HOLES.values()) if (numbers.has(root(strip))) node(strip);
    this.nodeCount = numbers.size;
    const stores = this.elements.some(({ kind }) => kind === "capacitor" || kind === "coil");
    this.network = stores ? new Network(this.nodeCount, this.elements) : null;
    this.transient = this.network && new Transient(this.network);
    this.solution = this.current();
  }

  /** Instruments are part of the circuit: a meter loads what it measures a little, or shorts it when it is set to amps. */
  private connectInstruments(add: (element: Element) => number, node: (point: Point) => number): void {
    const { leads, meter, supply } = this.board;
    const at = (lead: keyof typeof leads) => (leads[lead] === undefined ? undefined : node(leads[lead]));
    const [red, black] = [at("meter.red"), at("meter.black")];
    if (red !== undefined && black !== undefined && meter !== "off") {
      const element: Element = meter === "volts" || meter === "ac volts" ? { kind: "resistor", a: red, b: black, ohms: METER.volts }
        : meter === "amps" ? { kind: "resistor", a: red, b: black, ohms: METER.amps }
        : { kind: "source", a: black, b: red, ...(meter === "diode" ? METER.diode : METER.ohms) };
      this.partElement.set("meter", add(element));
    }
    for (const lead of ["scope.1", "scope.2"] as const) {
      const tip = at(lead);
      if (tip !== undefined) add({ kind: "resistor", a: tip, b: 0, ohms: PROBE_OHMS });
    }
    // The clip of a scope is earth, and so is the Pico's ground, through the computer. Clipped to anything else it is a short.
    for (const lead of ["scope.ground", "logic.ground"] as const) {
      const clip = at(lead);
      if (clip) add({ kind: "resistor", a: clip, b: 0, ohms: CLOSED_OHMS });
    }
    for (let i = 0; i < 8; i++) at(`logic.${i}` as "logic.0");
    const [plus, minus] = [at("supply.plus"), at("supply.minus")];
    if (plus !== undefined && minus !== undefined && supply.on) this.partElement.set("supply", add({ kind: "supply", a: minus, b: plus, volts: supply.volts, ohms: 0.02, limit: Math.max(0.001, supply.amps) }));
  }

  /** The metal that a point belongs to, by name. A part that lies on the mat has a net for each leg. */
  private netOf(point: Point): string {
    const hole = HOLES.get(point);
    if (hole) return hole.strip;
    const [id, leg] = point.split(".");
    const part = this.board.parts.find((p) => p.id === id);
    return part && isPlaced(part) ? HOLES.get(part.at[Number(leg)])!.strip : point;
  }

  /** Change what a GPIO pin does. */
  drive(pin: number, drive: Drive): void {
    if (this.drives[pin] === drive || this.dead.has(pin)) return;
    this.drives[pin] = drive;
    const [level, strength] = drive.split(" ");
    this.ownVolts[pin] = level === "high" || level === "up" ? 3.3 : 0;
    const element = this.pinElement.get(pin);
    if (element === undefined) return;
    this.elements[element] = this.driver(pin, drive, strength);
    this.solution = this.current();
  }

  private driver(pin: number, drive: Drive, strength = drive.split(" ")[1]): Element {
    const b = this.pinNode[pin];
    return drive === "none" ? { kind: "resistor", a: 0, b, ohms: OPEN_OHMS }
      : { kind: "source", a: 0, b, volts: drive.startsWith("high") || drive === "up" ? 3.3 : 0, ...(strength ? { ohms: OUTPUT[strength].ohms, limit: OUTPUT[strength].amps } : { ohms: PULL_OHMS }) };
  }

  /** Open or close a button's contacts. */
  contact(id: string, closed: boolean): void {
    this.vary(id, closed ? CLOSED_OHMS : OPEN_OHMS);
  }

  /** Change the resistance of a contact or a sensor. */
  vary(id: string, ohms: number): void {
    const element = this.elements[this.variable.get(id) ?? -1];
    if (element?.kind !== "resistor" || element.ohms === ohms) return;
    element.ohms = ohms;
    this.solution = this.current();
  }

  /** A servo's motor draws far more while it moves. */
  servo(id: string, moving: boolean): void {
    this.vary(id, moving ? SERVO.moving : SERVO.rest);
  }

  /** Two fingers on a motor's shaft rub against it. */
  hold(id: string, held: boolean): void {
    const rotor = this.coils.get(id)?.rotor;
    if (!rotor) return;
    rotor.friction = held ? MOTOR.held : MOTOR.rotor.friction;
    this.solution = this.current();
  }

  /** True when voltages change by themselves as time passes. */
  get moving(): boolean {
    return this.transient !== null && !this.transient.still;
  }

  /** Let time pass. `onStep` is told of each step, with `solution` as it is at the step's end. */
  advance(seconds: number, onStep: (seconds: number) => void): void {
    if (!this.moving) return onStep(seconds);
    this.transient!.advance(seconds, (step) => {
      this.solution = this.read(this.network!);
      onStep(step);
    });
  }

  /** How fast a motor turns, in radians a second. */
  speed(id: string): number {
    return this.coils.get(id)?.rotor?.speed ?? 0;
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

  /** The voltage of any metal, or undefined when nothing is connected to it. */
  volts(point: Point): number | undefined {
    return this.stripVolts(this.netOf(point));
  }

  /** The number of the node that a point is on. Points with the same number are joined. Undefined when nothing is connected to it. */
  nodeOf(point: Point): number | undefined {
    return this.nodes.get(this.netOf(point));
  }
  /** The node of a GPIO pin, or -1 when nothing is connected to it. */
  nodeOfPin(pin: number): number {
    return this.pinNode[pin];
  }

  /** The resistance through which the circuit holds a pin that only listens. A huge one means that nothing does, and that the pin picks up noise. */
  holding(pin: number): number {
    if (this.dead.has(pin)) return DEAD_OHMS;
    if (this.drives[pin] !== "none") return PULL_OHMS;
    if (this.pinNode[pin] < 0) return OPEN_OHMS;
    if (this.pinNode[pin] === 0) return 0;
    const key = `${pin},${this.key()}`;
    const known = this.floats.get(key);
    if (known !== undefined) return known;
    // Push a tiny current in, and see how far the voltage moves.
    const push = 1e-8;
    const [rest, pushed] = [0, push].map((amps) => this.steady([{ kind: "source", a: 0, b: this.pinNode[pin], volts: amps * OPEN_OHMS, ohms: OPEN_OHMS }])[this.pinNode[pin]]);
    const ohms = Math.abs(pushed - rest) / push;
    this.floats.set(key, ohms);
    return ohms;
  }

  /** How a pin's wire behaves as an open-drain line of a bus. */
  line(pin: number): Line {
    const node = this.pinNode[pin];
    const own = PULL_OHMS;
    if (node < 0) return { high: this.ownVolts[pin], low: 0, rise: own * STRAY.pin };
    const key = `${pin},${this.key()}`;
    const known = this.lines.get(key);
    if (known) return known;
    const high = this.steady([])[node];
    const low = this.steady([{ kind: "source", a: 0, b: node, volts: 0, ohms: OUTPUT[4].ohms }])[node];
    const ohms = low > 0 ? OUTPUT[4].ohms * Math.max(0, high / low - 1) : own;
    const line = { high, low, rise: ohms * this.capacitance(node) };
    this.lines.set(key, line);
    return line;
  }

  /** The voltages when every charge has settled, with some elements added. */
  private steady(extra: Element[]): Float64Array {
    const settled = this.elements.map((e): Element => (e.kind === "capacitor" ? { kind: "resistor", a: e.a, b: e.b, ohms: OPEN_OHMS } : e.kind === "coil" ? { kind: "resistor", a: e.a, b: e.b, ohms: e.ohms } : e));
    const network = new Network(this.nodeCount, [...settled, ...extra]);
    network.solve();
    return network.volts;
  }

  /** What a node has to be charged with: its strips, wires and pins, and any capacitor on it. */
  private capacitance(node: number): number {
    const strips = new Set([...HOLES.values()].map(({ strip }) => strip).filter((strip) => this.nodes.get(strip) === node));
    let farads = strips.size * STRAY.strip;
    for (const { ends, length } of this.board.wires) {
      const [a, b] = ends.map(endHole);
      if (a && b && strips.has(HOLES.get(a)!.strip)) farads += (length / 10) * STRAY.wire;
    }
    for (const part of this.board.parts) {
      const isChip = part.kind === "pico" || part.kind === "oled" || part.kind === "thermometer" || part.kind === "accelerometer";
      if (isChip) CATALOG[part.kind].legs.forEach((_, i) => this.nodeOf(`${part.id}.${i}`) === node && (farads += STRAY.pin));
    }
    for (const element of this.charges.values()) if (element.a === node || element.b === node) farads += element.farads;
    return farads;
  }

  /** Everything that decides the solution when nothing on the board stores energy. */
  private key(): string {
    let key = "";
    for (const pin of this.pinElement.keys()) key += `${this.drives[pin]},`;
    for (const element of this.variable.values()) key += `${(this.elements[element] as { ohms: number }).ohms},`;
    return key;
  }

  /** Solve the network, or recall the answer: firmware that toggles a pin comes back to the same few states thousands of times a second. */
  private current(): Solution {
    if (this.transient) {
      this.transient.switched();
      return this.read(this.network!);
    }
    const key = this.key();
    const known = this.solved.get(key);
    if (known) return known;
    const network = new Network(this.nodeCount, this.elements);
    network.solve();
    const solution = this.read(network);
    if (this.solved.size > 4096) this.solved.clear();
    this.solved.set(key, solution);
    return solution;
  }

  private read(network: Network): Solution {
    const { amps, gateAmps } = network;
    const volts = network.volts.slice();
    const watts = Float64Array.from(this.heaters, ({ kind, elements }) => {
      const each = elements.map((k) => {
        const e = this.elements[k];
        return amps[k] * (volts[e.a] - volts[e.b]) + ("gate" in e ? gateAmps[k] * (volts[e.gate] - volts[e.b]) : 0);
      });
      // The chips of a seven-segment digit lie far apart, so it is as hot as its hottest one.
      return kind === "digit" ? Math.max(...each) : each.reduce((sum, one) => sum + one, 0);
    });
    return {
      volts, watts,
      leds: Float64Array.from(this.ledElement, (element) => amps[element]),
      amps: new Map([...this.partElement].map(([id, element]) => [id, amps[element]])),
      faults: this.faults(volts, amps, watts),
    };
  }

  private faults(volts: Float64Array, amps: Float64Array, watts: Float64Array): string[] {
    const mA = (a: number) => `${Math.round(Math.abs(a) * 1000)} mA`;
    const found: string[] = [];
    const parts = new Map(this.board.parts.map((part) => [part.id, part]));
    this.heaters.forEach(({ id, elements }, i) => {
      const part = parts.get(id);
      if (!part) return;
      const current = amps[elements[0]];
      switch (part.kind) {
        case "led":
          if (current > MAX.led) found.push(`The ${describe(part)} carries ${mA(current)}. It is made for ${mA(MAX.led)} at most. Put a larger resistor in series with it.`);
          break;
        case "rgb":
        case "digit": {
          const most = Math.max(...elements.map((k) => amps[k]));
          if (most > MAX.led) found.push(`One of the LEDs in the ${describe(part)} carries ${mA(most)}. Each is made for ${mA(MAX.led)} at most. Give each its own resistor.`);
          break;
        }
        case "resistor":
          if (watts[i] > RESISTOR_WATTS) found.push(`The ${describe(part)} turns ${watts[i].toFixed(2)} W into heat. It is made for ${RESISTOR_WATTS} W at most.`);
          break;
        case "diode":
          if (current > DIODE[part.model].most) found.push(`The ${describe(part)} carries ${mA(current)}. It is made for ${mA(DIODE[part.model].most)} at most.`);
          break;
        case "npn":
          if (current > NPN.most) found.push(`The ${describe(part)} carries ${mA(current)}. It is made for ${mA(NPN.most)} at most. A MOSFET carries more.`);
          break;
        case "electrolytic":
          if (current < 0) found.push(`The ${describe(part)} is connected the wrong way round. Its stripe marks the minus leg.`);
          if (current > 0) found.push(`The ${describe(part)} is made for ${CAPACITOR.electrolytic.rated} V at most.`);
          break;
      }
    });
    for (const [pin, element] of this.pinElement) {
      const isDriven = this.elements[element].kind === "source";
      if (isDriven && Math.abs(amps[element]) > MAX.pin) found.push(`Pin GP${pin} carries ${mA(amps[element])}. A pin of the Pico is made for ${mA(MAX.pin)} at most.`);
      if (volts[this.pinNode[pin]] > 3.63) found.push(`Pin GP${pin} is at ${volts[this.pinNode[pin]].toFixed(1)} V. The Pico's pins are made for 3.3 V.`);
    }
    for (const [name, element] of [["VBUS", 0], ["3V3", 2]] as const) {
      const supply = this.elements[element];
      if (volts[supply.b] < 1) found.push(`${name} is shorted to ground. Its supply gives all it can, ${mA(amps[element])}. Take out the wire that joins them.`);
      else if (amps[element] > MAX.supply) found.push(`The ${name} pin gives ${mA(amps[element])}. Keep it below ${mA(MAX.supply)}.`);
    }
    const bench = this.elements[this.partElement.get("supply") ?? -1];
    if (bench?.kind === "supply" && amps[this.partElement.get("supply")!] >= bench.limit) {
      found.push(`The bench supply is at its current limit of ${mA(bench.limit)}, so its voltage fell to ${(volts[bench.b] - volts[bench.a]).toFixed(1)} V. Look for a short, or raise the limit if the circuit needs more.`);
    }
    return found;
  }
}
