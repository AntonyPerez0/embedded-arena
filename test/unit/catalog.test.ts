import { describe, expect, test } from "vitest";
import { CATALOG, CERAMICS, CHIPS, E12, ELECTROLYTICS, KINDS, MAX_TILT, SEGMENTS, choices, formatFarads, formatOhms, nameOf, readSpec, type Kind } from "../../src/circuit/catalog.ts";

test("every part has the legs, sizes and names of its datasheet", () => {
  const table = KINDS.filter((kind) => kind !== "pico").map((kind) => {
    const { title, prefix, legs, reach, turns, covers } = CATALOG[kind];
    return [title, prefix, legs.map(({ name, x, z }) => `${name} ${x},${z}`).join("; "), reach ? `reach ${reach}` : `turns ${turns}`, covers ? Object.values(covers).join(" ") : ""].filter(Boolean).join(" | ");
  });
  expect(table).toEqual([
    "Resistor | r | first leg 0,0; second leg 4,0 | reach 40",
    "LED | led | long leg 0,0; short leg 1,0 | reach 10.2",
    "RGB LED | rgb | red 0,0; common cathode 1,0; green 2,0; blue 3,0 | turns 0,1,2,3",
    "Button | button | leg 1 0,0; leg 2 0,-3; leg 3 2,0; leg 4 2,-3 | turns 0,2",
    "Potentiometer 10 kΩ | pot | left end 0,0; wiper 1,0; right end 2,0 | turns 0,1,2,3 | -2.3 7.4 -12.5 -1.4",
    "Light sensor (LDR) | ldr | first leg 0,0; second leg 2,0 | reach 20",
    "Thermistor 10 kΩ (NTC) | ntc | first leg 0,0; second leg 2,0 | reach 20",
    "Ceramic capacitor | c | first leg 0,0; second leg 2,0 | reach 13",
    "Electrolytic capacitor | c | plus leg 0,0; minus leg 1,0 | reach 13",
    "Diode | d | anode 0,0; cathode 4,0 | reach 40",
    "Transistor 2N3904 | q | emitter 0,0; base 1,0; collector 2,0 | turns 0,1,2,3",
    "MOSFET IRLZ44N | q | gate 0,0; drain 1,0; source 2,0 | turns 0,1,2,3",
    "DC motor | motor | red lead 0,0; black lead 1,0 | reach 60",
    "Servo SG90 | servo | brown, ground 0,0; red, 5 V 1,0; orange, signal 2,0 | turns 0,1,2,3",
    "Piezo buzzer | piezo | plus leg 0,0; minus leg 3,0 | turns 0,1,2,3 | -2 9.6 -4.6 4.6",
    "Display SSD1306 (I2C) | oled | GND 0,0; VCC 1,0; SCL 2,0; SDA 3,0 | turns 0,1,2,3 | -9.8 17.4 -1.4 25.8",
    "Temperature sensor TMP102 (I2C) | temp | VCC 0,0; GND 1,0; SCL 2,0; SDA 3,0 | turns 0,1,2,3 | -2.7 10.3 -1.4 11.6",
    "Accelerometer ADXL345 (SPI) | accel | GND 0,0; VCC 1,0; CS 2,0; INT1 3,0; INT2 4,0; SDO 5,0; SDA 6,0; SCL 7,0 | turns 0,1,2,3 | -1.3 19.1 -1.4 13.8",
    "Seven-segment display | digit | E 0,0; D 1,0; common 3 2,0; C 3,0; point 4,0; B 4,-6; A 3,-6; common 8 2,-6; F 1,-6; G 0,-6 | turns 0,2 | -1.3 11.5 -17.1 1.9",
  ]);
  const { legs, turns, covers } = CATALOG.pico;
  expect([legs[0], legs[19], legs[20], legs[39]]).toEqual([{ name: "GP0", x: 0, z: 0 }, { name: "GP15", x: 19, z: 0 }, { name: "GP16", x: 19, z: -7 }, { name: "VBUS", x: 0, z: -7 }]);
  expect(turns).toEqual([0]);
  expect(Object.values(covers!).map((v) => Math.round(v * 100) / 100)).toEqual([-1, 49.26, -18.78, 1]);
  // A segment lights when its own leg gets current.
  expect(Object.entries(SEGMENTS).map(([name, i]) => `${name}:${CATALOG.digit.legs[i].name}`)).toEqual(["a:A", "b:B", "c:C", "d:D", "e:E", "f:F", "g:G", "point:point"]);
  expect(Object.entries(CHIPS).map(([name, i]) => CATALOG.rgb.legs[i].name === name)).toEqual([true, true, true]);
});

test("values have names that a learner knows, and there is a version of each part to start with", () => {
  expect([1, 999, 1000, 4700, 1e6].map(formatOhms)).toEqual(["1 Ω", "999 Ω", "1 kΩ", "4.7 kΩ", "1 MΩ"]);
  expect([1e-12, 1e-9, 1e-7, 1e-6, 4.7e-4].map(formatFarads)).toEqual(["1 pF", "1 nF", "100 nF", "1 µF", "470 µF"]);
  expect(CERAMICS.map(formatFarads)).toEqual(["1 nF", "10 nF", "100 nF", "1 µF"]);
  expect(ELECTROLYTICS.map(formatFarads)).toEqual(["10 µF", "47 µF", "100 µF", "470 µF"]);
  expect(E12.slice(0, 13)).toEqual([10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82, 100]);
  expect(E12.slice(-3)).toEqual([680000, 820000, 1e6]);
  const labels = (kind: Kind) => choices(kind).map(({ label }) => label);
  expect(labels("led")).toEqual(["Red", "Green", "Yellow", "Blue"]);
  expect(labels("diode")).toEqual(["1N4148", "1N4007"]);
  expect(labels("resistor")).toHaveLength(61);
  expect(labels("pot")).toEqual(["10 kΩ"]);
  expect(choices("pot")[0].spec).toEqual({ kind: "pot", set: 0.5 });
  expect(choices("accelerometer")).toEqual([{ label: "ADXL345", spec: { kind: "accelerometer", tilt: [0, 0] } }]);
  expect(choices("motor")).toEqual([{ label: "DC motor", spec: { kind: "motor" } }]);
  expect(KINDS.map((kind) => nameOf(choices(kind)[0].spec))).toEqual([
    "Pico", "10 Ω resistor", "red LED", "RGB LED", "button", "potentiometer", "light sensor", "thermistor", "1 nF ceramic capacitor", "10 µF electrolytic capacitor", "1N4148 diode",
    "2N3904 transistor", "MOSFET", "motor", "servo", "buzzer", "display", "temperature sensor", "accelerometer", "seven-segment display",
  ]);
});

describe("saved data", () => {
  test("gives back every version of every part", () => {
    for (const kind of KINDS.filter((kind) => kind !== "pico")) for (const { spec } of choices(kind)) expect(readSpec({ ...spec, id: "x", at: 5 })).toEqual(spec);
  });

  test("is refused when no such part exists", () => {
    expect([{ kind: "relay" }, { kind: "pico" }, { kind: "ceramic", farads: 2 }, { kind: "diode" }, { kind: "led", color: "pink" }, {}].map(readSpec)).toEqual([null, null, null, null, null, null]);
    expect([0, 1, -0.01, 1.01, "0", undefined].map((set) => readSpec({ kind: "pot", set }))).toEqual([{ kind: "pot", set: 0 }, { kind: "pot", set: 1 }, null, null, null, null]);
    expect(MAX_TILT).toBe(15);
    const tilt = (...tilt: unknown[]) => readSpec({ kind: "accelerometer", tilt });
    expect(tilt(15, -15)).toEqual({ kind: "accelerometer", tilt: [15, -15] });
    expect([tilt(16, 0), tilt(0, 16), tilt(-16, 0), tilt(0, -16), tilt(0), readSpec({ kind: "accelerometer", tilt: 3 })]).toEqual([null, null, null, null, null, null]);
  });
});
