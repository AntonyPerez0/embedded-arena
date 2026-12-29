// A bench as a course file writes it: one line for each thing, added to a bench that has only the Pico.
//   resistor 330 e25 e29       a resistor in ohms, and the holes of its legs
//   led red d29 d30            long leg, short leg
//   diode 1N4007 e25 e29       anode, cathode. "electrolytic 1e-4 e25 e26" is a value in farads, then plus and minus
//   button e40                 the hole of the first leg
//   npn e40 2                  the same for each part with stiff legs. A number after it is how many quarter turns it is turned
//   wire yellow GP15 a25       a colour and two holes, or Pico pins by name
//   meter volts e25 e29        where the meter's dial stands, and where the red and the black probe touch
//   probe logic.0 GP4          a lead of an instrument, and what it touches
//   supply 5 0.5 a25 a30       the bench supply, switched on: volts, the limit in amps, and where its red and black lead go
import { BoardError, CATALOG, KINDS, LEADS, METER_MODES, SUPPLY_MAX, WIRE_COLORS, addPart, addWire, choices, emptyBoard, findHole, findPoint, holesAt, moveLead, readSpec, type Board, type Kind, type Lead, type MeterMode, type WireColor } from "../circuit/board.ts";

/** The key that holds each kind's value. */
const VALUE: Partial<Record<Kind, string>> = { resistor: "ohms", led: "color", diode: "model", ceramic: "farads", electrolytic: "farads" };

function add(board: Board, line: string): Board {
  const [kind, ...words] = line.trim().split(/\s+/);
  const wrong = () => new BoardError(`"${line}" is not a line of a bench.`);
  if (kind === "wire") {
    const [color, from, to] = words;
    if (words.length !== 3 || !WIRE_COLORS.includes(color as WireColor)) throw wrong();
    return addWire(board, color as WireColor, [findHole(board, from), findHole(board, to)]);
  }
  if (kind === "meter") {
    const mode = words[0] as MeterMode;
    if (words.length !== 3 || !METER_MODES.includes(mode)) throw wrong();
    const red = moveLead(board, "meter.red", findPoint(board, words[1]));
    return { ...moveLead(red, "meter.black", findPoint(red, words[2])), meter: mode };
  }
  if (kind === "probe") {
    const lead = words[0] as Lead;
    if (words.length !== 2 || !LEADS.includes(lead)) throw wrong();
    return moveLead(board, lead, findPoint(board, words[1]));
  }
  if (kind === "supply") {
    const [volts, amps] = words.map(Number);
    if (words.length !== 4 || !(volts >= 0 && volts <= SUPPLY_MAX.volts && amps >= 0 && amps <= SUPPLY_MAX.amps)) throw wrong();
    const plus = moveLead(board, "supply.plus", findPoint(board, words[2]));
    return { ...moveLead(plus, "supply.minus", findPoint(plus, words[3])), supply: { volts, amps, on: true } };
  }
  const known = KINDS.find((name) => name === kind);
  if (!known) throw wrong();
  const key = VALUE[known];
  const value = key === undefined ? undefined : words.shift();
  const spec = readSpec({ ...choices(known)[0].spec, ...(key && { [key]: key === "ohms" || key === "farads" ? Number(value) : value }) });
  if (!spec) throw wrong();
  if (CATALOG[spec.kind].turns) {
    const turn = Number(words[1] ?? 0);
    const holes = words.length > 2 || !CATALOG[spec.kind].turns!.includes(turn) ? null : holesAt(spec, words[0], turn);
    if (!holes) throw wrong();
    return addPart(board, spec, holes);
  }
  if (words.length !== 2) throw wrong();
  return addPart(board, spec, words);
}

export const layout = (lines: string[]): Board => lines.reduce(add, emptyBoard());
