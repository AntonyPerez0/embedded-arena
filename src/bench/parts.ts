// Builds the model of any part. Each stands with its first leg at the origin; y = 0 is the surface of the breadboard.
// A motor and a servo lie on the mat instead, with the middle of their underside at the origin.
import { Vector2 } from "three";
import { type Spec } from "../circuit/catalog.ts";
import type { PartModel } from "./parts/common.ts";
import { buildDigit, buildLed, buildRgb } from "./parts/leds.ts";
import { buildAccelerometer, buildMotor, buildOled, buildPiezo, buildServo, buildThermometer } from "./parts/modules.ts";
import { buildButton, buildCeramic, buildDiode, buildElectrolytic, buildLdr, buildMosfet, buildNpn, buildNtc, buildPot, buildResistor } from "./parts/passives.ts";
import { group } from "./shapes.ts";

export { LEG, type Lamp, type PartModel } from "./parts/common.ts";

type Placed = Exclude<Spec, { kind: "pico" }>;

function build(spec: Placed, span: number, to: Vector2, seed: number): PartModel {
  switch (spec.kind) {
    case "resistor": return buildResistor(spec.ohms, span, seed);
    case "led": return buildLed(spec.color, to, seed);
    case "rgb": return buildRgb(seed);
    case "button": return buildButton();
    case "pot": return buildPot();
    case "ldr": return buildLdr(span, seed);
    case "ntc": return buildNtc(span, seed);
    case "ceramic": return buildCeramic(spec.farads, span, seed);
    case "electrolytic": return buildElectrolytic(spec.farads, span, seed);
    case "diode": return buildDiode(spec.model, span, seed);
    case "npn": return buildNpn(seed);
    case "mosfet": return buildMosfet(seed);
    case "motor": return buildMotor();
    case "servo": return buildServo();
    case "piezo": return buildPiezo();
    case "oled": return buildOled();
    case "thermometer": return buildThermometer();
    case "accelerometer": return buildAccelerometer();
    case "digit": return buildDigit();
  }
}

/** Build a part whose other legs are at these places, in mm from the first one. */
export function buildPart(spec: Placed, legs: { x: number; z: number }[], seed: number): PartModel {
  // The leg that lies along x in the part's own drawing tells how it is turned.
  const guide = legs[spec.kind === "button" ? 2 : spec.kind === "digit" ? 4 : 1];
  const to = new Vector2(guide.x, guide.z);
  const model = build(spec, to.length(), to, seed);
  if (spec.kind !== "motor" && spec.kind !== "servo") model.root.rotation.y = -Math.atan2(to.y, to.x);
  return { ...model, root: group(model.root) };
}
