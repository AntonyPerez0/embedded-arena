import type { Board } from "../circuit/board.ts";
import type { Check, Language } from "../content/schema.ts";
import type { Go, Halt, View, Watch } from "../debugger/debugger.ts";
import type { Damage, Readings } from "../emulator/simulation.ts";
import type { Result } from "../grader/grade.ts";
import type { LogicFrame, LogicSettings } from "../instruments/logic.ts";
import type { ScopeFrame, ScopeSettings } from "../instruments/scope.ts";
import type { Diagnostic } from "../toolchain/messages.ts";

export type { Language };

/** From the page to the worker that compiles and runs. */
export type Request =
  /** `fresh` is another bench, not a change to this one: nothing on it was destroyed before. */
  | { type: "board"; board: Board; fresh?: boolean }
  /** Judge a challenge on a bench of its own. A challenge without a program has no code. `id` comes back with the answer. */
  | { type: "check"; id: string; board: Board; code?: string; language: Language; checks: Check[] }
  | { type: "press"; id: string; down: boolean }
  /** Put a new part in the place of one that was destroyed. */
  | { type: "replace"; id: string }
  /** What the scope or the analyzer is set to, or null while nobody looks at it. */
  | { type: "scope"; settings: ScopeSettings | null }
  | { type: "logic"; settings: LogicSettings | null }
  /** Wait for the next single shot. */
  | { type: "arm" }
  /** With `debug` the program is built without optimization, and halts at the breakpoints. */
  | { type: "run"; code: string; language: Language; debug?: boolean; breakpoints?: number[] }
  /** Build a program into a file for a real Pico. */
  | { type: "export"; code: string; language: Language }
  /** The lines to halt at from now on. */
  | { type: "breakpoints"; lines: number[] }
  | { type: "watch"; watch: Watch | null }
  | { type: "pause" }
  | { type: "go"; how: Go }
  /** What the debugger's window looks at while the program is halted. */
  | { type: "view"; view: View }
  | { type: "stop" }
  | { type: "reset" }
  | { type: "serial"; text: string };

/** What the worker is doing with a program. */
export type Phase = "stopped" | "downloading" | "compiling" | "running" | "halted" | "checking";

/** From the worker to the page. */
export type Event =
  /** The size of the compiler's download, and whether this browser has it already. */
  | { type: "compiler"; bytes: number; cached: boolean }
  | { type: "progress"; loaded: number; total: number }
  | { type: "phase"; phase: Phase }
  | { type: "built"; diagnostics: Diagnostic[] }
  | { type: "graded"; id: string; result: Result }
  /** The program as a UF2 file. */
  | { type: "exported"; uf2: Uint8Array<ArrayBuffer> }
  /** `text` says what went wrong, for the learner. */
  | { type: "failed"; text: string }
  /** The lines at which the breakpoints really are: one on a line without code moves to the next that has some. */
  | { type: "breakpoints"; lines: number[] }
  /** The program stands still, or a hard fault ended it. `stop` counts the times, and stays the same when only the view changes. */
  | { type: "halted"; halt: Halt; stop: number }
  | { type: "serial"; text: string }
  /** Simulated time over real time, lately. */
  | { type: "speed"; speed: number }
  | { type: "readings"; readings: Readings }
  | { type: "damage"; damage: Damage }
  /** A display shows something else: one byte for each column of eight pixels, or null when it is dark. */
  | { type: "screen"; id: string; pixels: Uint8Array | null }
  | { type: "scope"; frame: ScopeFrame }
  | { type: "logic"; frame: LogicFrame };
