// Says what destroyed a part, what that does, and how to keep the next one alive.
import { describe, type Part } from "../circuit/board.ts";
import type { Solution } from "../circuit/circuit.ts";

export const deadPin = (pin: number) =>
  `Pin GP${pin} of the Pico got more than 3.3 V. The current went in through the small diodes that protect the pin, and burnt them. This pin no longer works, and the rest of the chip still does. Use a divider or a level shifter between 5 V parts and the Pico.`;

export function whatHappened(part: Part, solution: Solution, pin?: number): string {
  if (pin !== undefined) return deadPin(pin);
  const amps = Math.abs(solution.amps.get(part.id) ?? 0);
  const current = amps < 1 ? `${Math.round(amps * 1000)} mA` : `${amps.toFixed(1)} A`;
  const name = `The ${describe(part)}`;
  switch (part.kind) {
    case "led":
      return `${name} carried ${current}, and it is made for 20 mA. Its chip got hotter than 150 °C, flashed, and burnt out. No current flows through it any more. A resistor in series limits the current: 330 Ω for 3.3 V.`;
    case "rgb":
    case "digit":
      return `${name} got too much current. Its chips are made for 20 mA each. They overheated and burnt out. Give each its own resistor, such as 330 Ω for 3.3 V.`;
    case "resistor":
      return `${name} had to turn far more than its 0.25 W into heat. It charred, and its film burnt through, so it is open now. Use a larger resistance or a lower voltage.`;
    case "electrolytic":
      return `${name} got a voltage the wrong way round, or more than its 16 V. The liquid inside boiled, and the vent on top opened. The stripe marks the leg that goes to the lower voltage.`;
    case "diode":
      return `${name} carried ${current} and overheated. It is open now. Something has to limit the current through a diode.`;
    case "npn":
      return `${name} got too hot. It carried ${current}, and it is made for 200 mA. Use a MOSFET for larger loads, and a resistor of about 1 kΩ at the base.`;
    case "mosfet":
      return `${name} got too hot. It was only partly switched on, or took the voltage spikes of a motor. Drive its gate fully, and put a diode across a motor.`;
    default:
      return `${name} got too hot and burnt out.`;
  }
}
