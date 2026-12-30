// Every challenge of the course, proven: its solution, built with the shipped compiler and run on the emulated board, passes,
// and its starting point does not. The course is long, so four files prove a part of it each, and one the projects, at the same time.
import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import { parse } from "yaml";
import { layout } from "../../src/content/layout.ts";
import { readModule, readProject, type Challenge, type Module, type Project } from "../../src/content/schema.ts";
import { Simulation } from "../../src/emulator/simulation.ts";
import { findKernel } from "../../src/emulator/tasks.ts";
import { grade } from "../../src/grader/grade.ts";
import { buildFirmware, type Toolchain } from "../../src/toolchain/build.ts";
import { loadToolchain } from "../../src/toolchain/node.ts";

const files = (folder: string) => readdirSync(folder).filter((name) => name.endsWith(".yaml")).sort().map((name) => parse(readFileSync(`${folder}/${name}`, "utf8")) as unknown);

let tc: Toolchain;

function attempt({ language }: Module | Project, { check }: Challenge, lines: string[], code: string | undefined) {
  const board = layout(lines);
  const sim = new Simulation(board);
  if (code !== undefined) {
    const { ok, image, elf, messages } = buildFirmware(tc, { [`main.${language}`]: code });
    expect(ok, messages).toBe(true);
    sim.load(image, findKernel(elf));
  }
  return grade(check, board, sim);
}

function proveEach(files: (Module | Project)[]) {
  beforeAll(() => void (tc = loadToolchain()));
  describe.each(files)("$title", (file) => {
    for (const step of file.steps) {
      for (const challenge of step.challenges) {
        test(`${step.id}/${challenge.id}: the solution passes and the start does not`, () => {
          expect(attempt(file, challenge, challenge.solution.bench, challenge.solution.code)).toEqual({ passed: true, reason: "" });
          const start = attempt(file, challenge, challenge.bench, challenge.code);
          expect(start.passed).toBe(false);
        });
      }
    }
  });
}

/** Proves every fourth module. The parts are 0 to 3. */
export const prove = (part: number) => proveEach(files("content").map(readModule).filter((module) => module.number % 4 === part));
export const proveProjects = () => proveEach(files("content/projects").map(readProject));
