import { expect } from "vitest";
import { addPart, addWire, emptyBoard, findHole, moveLead, findPoint, type Board, type Hole, type Lead, type Spec } from "../../src/circuit/board.ts";
import { Simulation } from "../../src/emulator/simulation.ts";
import { buildFirmware, type Toolchain } from "../../src/toolchain/build.ts";
import { loadToolchain } from "../../src/toolchain/node.ts";

let toolchain: Toolchain | undefined;
const built = new Map<string, Uint8Array>();
export function build(code: string): Uint8Array {
  const known = built.get(code);
  if (known) return known;
  toolchain ??= loadToolchain();
  const { ok, image, messages } = buildFirmware(toolchain, { "main.c": code });
  expect(ok, messages).toBe(true);
  built.set(code, image);
  return image;
}

/** A bench with parts, wires between named holes or pins, and instrument leads. */
export function bench(parts: [Spec, Hole[]][], wires: [string, string][] = [], leads: Partial<Record<Lead, string>> = {}): Board {
  let board = parts.reduce((made, [spec, holes]) => addPart(made, spec, holes), emptyBoard());
  for (const [from, to] of wires) board = addWire(board, "red", [findHole(board, from), findHole(board, to)]);
  for (const [lead, point] of Object.entries(leads)) board = moveLead(board, lead as Lead, findPoint(board, point));
  return board;
}

export function runFor(sim: Simulation, ms: number, each: () => void = () => {}): void {
  for (let i = 0; i < ms; i++) {
    sim.step();
    each();
  }
}

/** Runs a program on a bench and returns what it printed. */
export function print(sim: Simulation, code: string, ms: number): string {
  let serial = "";
  sim.onSerial = (byte) => void (serial += String.fromCharCode(byte));
  sim.load(build(code));
  runFor(sim, ms);
  return serial.replaceAll("\r\n", "\n");
}
