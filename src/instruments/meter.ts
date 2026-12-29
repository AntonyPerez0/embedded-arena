// A handheld multimeter: what its display says for what it measures.
import type { MeterMode } from "../circuit/board.ts";

export type MeterReading = { text: string; unit: string; beeps: boolean };
const COUNTS = 6000;
/** Below this resistance the continuity test beeps, in ohms. */
const JOINED = 40;

/** A number as a meter with 6000 counts shows it: four digits, with the point where the range puts it. */
function show(value: number, unit: string, scales: [prefix: string, size: number][]): Omit<MeterReading, "beeps"> {
  for (const [prefix, size] of scales) {
    for (const decimals of [3, 2, 1]) {
      if (Math.round((Math.abs(value) / size) * 10 ** decimals) < COUNTS) return { text: (Math.round((value / size) * 10 ** decimals) / 10 ** decimals + 0).toFixed(decimals), unit: prefix + unit };
    }
  }
  return { text: "OL", unit: scales[scales.length - 1][0] + unit };
}

const OHMS: [string, number][] = [["", 100], ["k", 1e3], ["M", 1e6]];

/** `volts` between the probes and `amps` through the meter, as averages. `swing` is the effective value of what goes up and down around the average. */
export function readMeter(mode: MeterMode, volts: number, amps: number, swing: number): MeterReading {
  const still = (reading: Omit<MeterReading, "beeps">): MeterReading => ({ ...reading, beeps: false });
  switch (mode) {
    case "off": return { text: "", unit: "", beeps: false };
    case "volts": return still(Math.abs(volts) < 0.6 ? show(volts, "V", [["m", 1e-3], ["", 1]]) : show(volts, "V", [["", 1]]));
    case "ac volts": return still(show(swing, "V", [["", 1]]));
    case "amps": return still(Math.abs(amps) < 0.6 ? show(amps, "A", [["m", 1e-3]]) : show(amps, "A", [["", 1]]));
    case "diode": return volts > 2.6 ? { text: "OL", unit: "V", beeps: false } : still(show(volts, "V", [["", 1]]));
    default: {
      const ohms = amps > 1e-8 ? Math.max(0, volts / amps) : Infinity;
      if (mode === "continuity") return ohms < 600 ? { text: ohms.toFixed(1), unit: "Ω", beeps: ohms < JOINED } : { text: "OL", unit: "Ω", beeps: false };
      if (ohms < 600) return still({ text: ohms.toFixed(1), unit: "Ω" });
      return still(ohms > 6e7 ? { text: "OL", unit: "MΩ" } : show(ohms, "Ω", OHMS.slice(1)));
    }
  }
}
