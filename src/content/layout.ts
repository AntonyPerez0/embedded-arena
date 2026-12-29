// A bench as a course file writes it: one line for each thing, added to a bench that has only the Pico.
//   resistor 330 e25 e29       a resistor in ohms, and the holes of its legs
//   led red d29 d30            long leg, short leg
//   button e40                 the hole of the first leg
//   wire yellow GP15 a25       a colour and two holes, or Pico pins by name
//   meter volts e25 e29        where the meter's dial stands, and where the red and the black probe touch
import { BoardError, METER_MODES, WIRE_COLORS, addPart, addWire, emptyBoard, findHole, findPoint, holesAt, moveLead, readSpec, type Board, type MeterMode, type WireColor } from "../circuit/board.ts";

/** The key that holds each kind's value. */
const VALUE: Record<string, "ohms" | "color" | undefined> = { resistor: "ohms", led: "color" };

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
  const key = VALUE[kind];
  const value = key === undefined ? undefined : words.shift();
  const spec = readSpec({ kind, ...(key && { [key]: key === "ohms" ? Number(value) : value }) });
  if (!spec) throw wrong();
  if (spec.kind === "button") {
    const holes = holesAt(spec, words[0]);
    if (words.length !== 1 || !holes) throw wrong();
    return addPart(board, spec, holes);
  }
  if (words.length !== 2) throw wrong();
  return addPart(board, spec, words);
}

export const layout = (lines: string[]): Board => lines.reduce(add, emptyBoard());
