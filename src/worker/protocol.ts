import type { Board } from "../circuit/board.ts";
import type { Readings } from "../emulator/simulation.ts";
import type { Diagnostic } from "../toolchain/messages.ts";

export type Language = "c" | "cpp";

/** From the page to the worker that compiles and runs. */
export type Request =
  | { type: "board"; board: Board }
  | { type: "press"; id: string; down: boolean }
  | { type: "run"; code: string; language: Language }
  | { type: "stop" }
  | { type: "reset" }
  | { type: "serial"; text: string };

/** What the worker is doing with a program. */
export type Phase = "stopped" | "downloading" | "compiling" | "running";

/** From the worker to the page. */
export type Event =
  /** The size of the compiler's download, and whether this browser has it already. */
  | { type: "compiler"; bytes: number; cached: boolean }
  | { type: "progress"; loaded: number; total: number }
  | { type: "phase"; phase: Phase }
  | { type: "built"; diagnostics: Diagnostic[] }
  /** `text` says what went wrong, for the learner. */
  | { type: "failed"; text: string }
  | { type: "serial"; text: string }
  /** Simulated time over real time, lately. */
  | { type: "speed"; speed: number }
  | { type: "readings"; readings: Readings };
