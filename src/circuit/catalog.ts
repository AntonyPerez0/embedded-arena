// Every part that the bench has: its values, its legs and where they are, and how it is named. Numbers are from datasheets.
export const PITCH = 2.54;

/** The Pico's pins 1 to 40, by the names in its datasheet. */
export const PICO_PINS = [
  "GP0", "GP1", "GND", "GP2", "GP3", "GP4", "GP5", "GND", "GP6", "GP7", "GP8", "GP9", "GND", "GP10", "GP11", "GP12", "GP13", "GND", "GP14", "GP15",
  "GP16", "GP17", "GND", "GP18", "GP19", "GP20", "GP21", "GND", "GP22", "RUN", "GP26", "GP27", "GND", "GP28", "ADC_VREF", "3V3", "3V3_EN", "GND", "VSYS", "VBUS",
];

export const LED_COLORS = ["red", "green", "yellow", "blue"] as const;
export type LedColor = (typeof LED_COLORS)[number];
export const DIODES = ["1N4148", "1N4007"] as const;
export type DiodeModel = (typeof DIODES)[number];
/** The E12 series from 10 ohm to 1 megohm. */
export const E12 = [10, 100, 1e3, 1e4, 1e5].flatMap((decade) => [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82].map((n) => (n * decade) / 10)).concat(1e6);
export const CERAMICS = [1e-9, 1e-8, 1e-7, 1e-6];
export const ELECTROLYTICS = [1e-5, 4.7e-5, 1e-4, 4.7e-4];

/** What a part is. */
export type Spec =
  | { kind: "pico" }
  | { kind: "resistor"; ohms: number }
  | { kind: "led"; color: LedColor }
  | { kind: "rgb" }
  | { kind: "button" }
  /** `set` is where the knob stands, from 0 (at the first leg) to 1. */
  | { kind: "pot"; set: number }
  | { kind: "ldr" }
  | { kind: "ntc" }
  | { kind: "ceramic"; farads: number }
  | { kind: "electrolytic"; farads: number }
  | { kind: "diode"; model: DiodeModel }
  | { kind: "npn" }
  | { kind: "mosfet" }
  | { kind: "motor" }
  | { kind: "servo" }
  | { kind: "piezo" }
  | { kind: "oled" }
  | { kind: "thermometer" }
  /** `tilt` is how far it leans on its pins, in degrees: to the right, and towards the learner. */
  | { kind: "accelerometer"; tilt: [number, number] }
  | { kind: "digit" };
export type Kind = Spec["kind"];

/** How far the accelerometer can lean on its header pins, in degrees. */
export const MAX_TILT = 15;

type Leg = { name: string; x: number; z: number };
type Entry = {
  /** The name in a list of parts, and the start of its id. */
  title: string;
  prefix: string;
  /** The legs in order, in hole pitches from the first one. */
  legs: Leg[];
  /** For legs that bend: the furthest that they can be apart, in mm. */
  reach?: number;
  /** The quarter turns in which a rigid part goes in. */
  turns?: number[];
  /** What the body hides below it, in mm from the first leg. No other leg or plug fits there. */
  covers?: { left: number; right: number; back: number; front: number };
};

const row = (...names: string[]): Leg[] => names.map((name, x) => ({ name, x, z: 0 }));
const pair = (a: string, b: string, apart: number): Leg[] => [{ name: a, x: 0, z: 0 }, { name: b, x: apart, z: 0 }];
const ANY = [0, 1, 2, 3];

export const CATALOG: Record<Kind, Entry> = {
  pico: { title: "Raspberry Pi Pico", prefix: "pico", turns: [0], legs: PICO_PINS.map((name, i) => (i < 20 ? { name, x: i, z: 0 } : { name, x: 39 - i, z: -7 })), covers: { left: -1, right: 19 * PITCH + 1, back: -7 * PITCH - 1, front: 1 } },
  resistor: { title: "Resistor", prefix: "r", legs: pair("first leg", "second leg", 4), reach: 40 },
  led: { title: "LED", prefix: "led", legs: pair("long leg", "short leg", 1), reach: 10.2 },
  rgb: { title: "RGB LED", prefix: "rgb", legs: row("red", "common cathode", "green", "blue"), turns: ANY },
  button: { title: "Button", prefix: "button", turns: [0, 2], legs: [{ name: "leg 1", x: 0, z: 0 }, { name: "leg 2", x: 0, z: -3 }, { name: "leg 3", x: 2, z: 0 }, { name: "leg 4", x: 2, z: -3 }] },
  pot: { title: "Potentiometer 10 kΩ", prefix: "pot", legs: row("left end", "wiper", "right end"), turns: ANY, covers: { left: -2.3, right: 7.4, back: -12.5, front: -1.4 } },
  ldr: { title: "Light sensor (LDR)", prefix: "ldr", legs: pair("first leg", "second leg", 2), reach: 20 },
  ntc: { title: "Thermistor 10 kΩ (NTC)", prefix: "ntc", legs: pair("first leg", "second leg", 2), reach: 20 },
  ceramic: { title: "Ceramic capacitor", prefix: "c", legs: pair("first leg", "second leg", 2), reach: 13 },
  electrolytic: { title: "Electrolytic capacitor", prefix: "c", legs: pair("plus leg", "minus leg", 1), reach: 13 },
  diode: { title: "Diode", prefix: "d", legs: pair("anode", "cathode", 4), reach: 40 },
  npn: { title: "Transistor 2N3904", prefix: "q", legs: row("emitter", "base", "collector"), turns: ANY },
  mosfet: { title: "MOSFET IRLZ44N", prefix: "q", legs: row("gate", "drain", "source"), turns: ANY },
  motor: { title: "DC motor", prefix: "motor", legs: pair("red lead", "black lead", 1), reach: 60 },
  servo: { title: "Servo SG90", prefix: "servo", legs: row("brown, ground", "red, 5 V", "orange, signal"), turns: ANY },
  piezo: { title: "Piezo buzzer", prefix: "piezo", legs: pair("plus leg", "minus leg", 3), turns: ANY, covers: { left: -2, right: 9.6, back: -4.6, front: 4.6 } },
  oled: { title: "Display SSD1306 (I2C)", prefix: "oled", legs: row("GND", "VCC", "SCL", "SDA"), turns: ANY, covers: { left: -9.8, right: 17.4, back: -1.4, front: 25.8 } },
  thermometer: { title: "Temperature sensor TMP102 (I2C)", prefix: "temp", legs: row("VCC", "GND", "SCL", "SDA"), turns: ANY, covers: { left: -2.7, right: 10.3, back: -1.4, front: 11.6 } },
  accelerometer: { title: "Accelerometer ADXL345 (SPI)", prefix: "accel", legs: row("GND", "VCC", "CS", "INT1", "INT2", "SDO", "SDA", "SCL"), turns: ANY, covers: { left: -1.3, right: 19.1, back: -1.4, front: 13.8 } },
  // Pins 1 to 5 are on the near side from the left, and 6 to 10 on the far side from the right.
  digit: {
    title: "Seven-segment display", prefix: "digit", turns: [0, 2], covers: { left: -1.3, right: 11.5, back: -17.1, front: 1.9 },
    legs: ["E", "D", "common 3", "C", "point", "B", "A", "common 8", "F", "G"].map((name, i) => (i < 5 ? { name, x: i, z: 0 } : { name, x: 9 - i, z: -6 })),
  },
};
export const KINDS = Object.keys(CATALOG) as Kind[];

/** The segments of the display, each with its leg. */
export const SEGMENTS = { a: 6, b: 5, c: 3, d: 1, e: 0, f: 8, g: 9, point: 4 };
/** The three chips in an RGB LED, each with its leg. */
export const CHIPS = { red: 0, green: 2, blue: 3 };

const scaled = (value: number, steps: [size: number, unit: string][]) => {
  const [size, unit] = steps.find(([size]) => value >= size * 0.9999) ?? steps[steps.length - 1];
  return `${Number((value / size).toPrecision(6))} ${unit}`;
};
export const formatOhms = (ohms: number) => scaled(ohms, [[1e6, "MΩ"], [1e3, "kΩ"], [1, "Ω"]]);
export const formatFarads = (farads: number) => scaled(farads, [[1e-6, "µF"], [1e-9, "nF"], [1e-12, "pF"]]);

/** The versions of a part that a learner can choose from, by name. The first is what they get without choosing. */
export function choices(kind: Kind): { label: string; spec: Spec }[] {
  switch (kind) {
    case "resistor": return E12.map((ohms) => ({ label: formatOhms(ohms), spec: { kind, ohms } }));
    case "led": return LED_COLORS.map((color) => ({ label: color[0].toUpperCase() + color.slice(1), spec: { kind, color } }));
    case "ceramic": return CERAMICS.map((farads) => ({ label: formatFarads(farads), spec: { kind, farads } }));
    case "electrolytic": return ELECTROLYTICS.map((farads) => ({ label: formatFarads(farads), spec: { kind, farads } }));
    case "diode": return DIODES.map((model) => ({ label: model, spec: { kind, model } }));
    case "pot": return [{ label: "10 kΩ", spec: { kind, set: 0.5 } }];
    case "accelerometer": return [{ label: "ADXL345", spec: { kind, tilt: [0, 0] } }];
    default: return [{ label: CATALOG[kind].title, spec: { kind } }];
  }
}

const within = (value: unknown, low: number, high: number): value is number => typeof value === "number" && value >= low && value <= high;

/** What a part is according to saved data, or null when this version has no such part. */
export function readSpec(raw: Record<string, unknown>): Spec | null {
  const kind = KINDS.find((known) => known === raw.kind);
  if (!kind || kind === "pico") return null;
  if (kind === "pot") return within(raw.set, 0, 1) ? { kind, set: raw.set } : null;
  if (kind === "accelerometer") {
    const [x, z] = Array.isArray(raw.tilt) ? (raw.tilt as unknown[]) : [];
    return within(x, -MAX_TILT, MAX_TILT) && within(z, -MAX_TILT, MAX_TILT) ? { kind, tilt: [x, z] } : null;
  }
  const [key] = Object.keys(choices(kind)[0].spec).filter((name) => name !== "kind");
  return choices(kind).map(({ spec }) => spec).find((spec) => key === undefined || (spec as Record<string, unknown>)[key] === raw[key]) ?? null;
}

/** A name for what a part is, without its id. */
export function nameOf(spec: Spec): string {
  switch (spec.kind) {
    case "pico": return "Pico";
    case "resistor": return `${formatOhms(spec.ohms)} resistor`;
    case "led": return `${spec.color} LED`;
    case "rgb": return "RGB LED";
    case "button": return "button";
    case "pot": return "potentiometer";
    case "ldr": return "light sensor";
    case "ntc": return "thermistor";
    case "ceramic": return `${formatFarads(spec.farads)} ceramic capacitor`;
    case "electrolytic": return `${formatFarads(spec.farads)} electrolytic capacitor`;
    case "diode": return `${spec.model} diode`;
    case "npn": return "2N3904 transistor";
    case "mosfet": return "MOSFET";
    case "motor": return "motor";
    case "servo": return "servo";
    case "piezo": return "buzzer";
    case "oled": return "display";
    case "thermometer": return "temperature sensor";
    case "accelerometer": return "accelerometer";
    case "digit": return "seven-segment display";
  }
}
