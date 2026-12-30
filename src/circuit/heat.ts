// How hot parts get, and what heat does to them. The numbers come from datasheets where they have them, and are typical where they do not.
import type { Kind } from "./catalog.ts";

/** `perWatt`: how many degrees above the room one watt brings it to. `seconds`: how long it takes to get most of the way. `limit`: the rise that destroys it. */
export type Thermal = { perWatt: number; seconds: number; limit: number };

const JUNCTION = 135;
export const THERMAL: Partial<Record<Kind | "pin", Thermal>> = {
  // A single 5 mm package has little to lose heat through: about 500 degrees for a watt, so a red one straight across 3.3 V burns out.
  led: { perWatt: 500, seconds: 0.9, limit: JUNCTION },
  rgb: { perWatt: 500, seconds: 0.9, limit: JUNCTION },
  digit: { perWatt: 500, seconds: 0.9, limit: JUNCTION },
  // A quarter-watt resistor may get 85 degrees warmer at its rating. Its lacquer burns at some four times that.
  resistor: { perWatt: 340, seconds: 6, limit: 340 },
  diode: { perWatt: 300, seconds: 2, limit: 155 },
  npn: { perWatt: 200, seconds: 2, limit: JUNCTION },
  mosfet: { perWatt: 62, seconds: 15, limit: 155 },
  // Its electrolyte breaks down when it is connected the wrong way round, or above its rated voltage, and the gas opens the vent.
  electrolytic: { perWatt: 60, seconds: 1.5, limit: 90 },
  // The small protective diodes inside a pin carry a current that comes in from too high a voltage.
  pin: { perWatt: 1000, seconds: 0.02, limit: 100 },
};

/** The temperature after some time at a steady power, both as degrees above the room. */
export function warm(rise: number, watts: number, { perWatt, seconds }: Thermal, passed: number): number {
  const end = watts * perWatt;
  return end + (rise - end) * Math.exp(-passed / seconds);
}
