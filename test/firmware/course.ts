// Every challenge of the course, proven: its solution, built with the shipped compiler and run on the emulated board, passes,
// and its starting point does not. The course is long, so four files prove a part of it each, at the same time.
import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import { parse } from "yaml";
import { layout } from "../../src/content/layout.ts";
import { readModule, type Challenge } from "../../src/content/schema.ts";
import { Simulation } from "../../src/emulator/simulation.ts";
import { grade } from "../../src/grader/grade.ts";
import { buildFirmware, type Toolchain } from "../../src/toolchain/build.ts";
import { loadToolchain } from "../../src/toolchain/node.ts";

const modules = readdirSync("content").sort().map((file) => readModule(parse(readFileSync(`content/${file}`, "utf8"))));

let tc: Toolchain;

function attempt({ check }: Challenge, lines: string[], code: string | undefined) {
  const board = layout(lines);
  const sim = new Simulation(board);
  if (code !== undefined) {
    const { ok, image, messages } = buildFirmware(tc, { "main.c": code });
    expect(ok, messages).toBe(true);
    sim.load(image);
  }
  return grade(check, board, sim);
}

/** Proves every fourth module. The parts are 0 to 3. */
export function prove(part: number) {
  beforeAll(() => void (tc = loadToolchain()));
  describe.each(modules.filter((module) => module.number % 4 === part))("module $number", ({ steps }) => {
    for (const step of steps) {
      for (const challenge of step.challenges) {
        test(`${step.id}/${challenge.id}: the solution passes and the start does not`, () => {
          expect(attempt(challenge, challenge.solution.bench, challenge.solution.code)).toEqual({ passed: true, reason: "" });
          const start = attempt(challenge, challenge.bench, challenge.code);
          expect(start.passed).toBe(false);
        });
      }
    }
  });
}
