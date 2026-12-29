// Halts the program on the bench and says where it is and what it holds. It only looks: nothing here changes what the program does.
import type { Simulation } from "../emulator/simulation.ts";
import type { Pico } from "../emulator/pico.ts";
import type { Toolchain } from "../toolchain/build.ts";
import type { Scope, Variable } from "./dwarf.ts";
import type { Instruction, Program } from "./program.ts";
import { MEMORY_SHOWN, PERIPHERALS } from "./chip.ts";
import { readPeripheral, type RegisterValue } from "./registers.ts";
import { shapeAt, unwind, type Frame } from "./unwind.ts";
import { hex, show, type Value } from "./values.ts";

/** How to go on: to the next breakpoint, by one line into, over or out of functions, or by one machine instruction. */
export type Go = "on" | "into" | "over" | "out" | "instruction";
/** What the debugger's window looks at. `frame` is an entry of the call stack, or null for the first one with source. */
export type View = { frame: number | null; memory: number; peripheral: string | null };
/** A variable to stop at when it changes. */
export type Watch = { name: string; address: number; size: number };
export type Halt = {
  /** Why the program stands still, in words. */
  said: string;
  /** False after a fault or at the end of the program: only a reset helps. */
  canGoOn: boolean;
  canStepOut: boolean;
  frames: { name: string; line: number | null; /** What came in between this function and the one above it in the list. */ interruptedBy: string }[];
  frame: number;
  variables: Value[];
  globals: Value[];
  registers: { name: string; value: number | null; note: string }[];
  code: Instruction[];
  pc: number;
  memory: { address: number; bytes: (number | null)[] };
  peripheral: { name: string; registers: RegisterValue[] } | null;
  /** A hard fault, with what the chip put on the stack when it happened. */
  fault: { why: string; line: number | null; pc: number; stacked: { name: string; address: number; value: number }[] } | null;
};

const RAM = 0x20000000;
const FLASH = 0x10000000;
const STACKED = ["r0", "r1", "r2", "r3", "r12", "lr", "pc", "xPSR"];
const HARD_FAULT = 3;
const EXCEPTIONS: Record<number, string> = { 2: "the NMI", 3: "a hard fault", 11: "a supervisor call", 14: "PendSV", 15: "the SysTick timer" };
const INTERRUPTS = [
  "TIMER_IRQ_0", "TIMER_IRQ_1", "TIMER_IRQ_2", "TIMER_IRQ_3", "PWM_IRQ_WRAP", "USBCTRL_IRQ", "XIP_IRQ", "PIO0_IRQ_0", "PIO0_IRQ_1", "PIO1_IRQ_0", "PIO1_IRQ_1", "DMA_IRQ_0", "DMA_IRQ_1",
  "IO_IRQ_BANK0", "IO_IRQ_QSPI", "SIO_IRQ_PROC0", "SIO_IRQ_PROC1", "CLOCKS_IRQ", "SPI0_IRQ", "SPI1_IRQ", "UART0_IRQ", "UART1_IRQ", "ADC_IRQ_FIFO", "I2C0_IRQ", "I2C1_IRQ", "RTC_IRQ",
];
const exceptionName = (number: number) => EXCEPTIONS[number] ?? `interrupt ${number - 16}${INTERRUPTS[number - 16] ? `, ${INTERRUPTS[number - 16]}` : ""}`;

type Goal =
  | { kind: "line"; over: boolean; line: number | null; top: number; exception: number; task: number }
  | { kind: "place"; pc: number; sp: number }
  | { kind: "instruction"; exception: number };

export class Debugger {
  private readonly tc: Toolchain;
  private readonly program: Program;
  private readonly pico: Pico;
  /** Breakpoints by address. */
  private breaks = new Map<number, number>();
  private watch: (Watch & { last: number }) | null = null;
  /** The start-up code gives variables their first values. A watch counts from `main` on. */
  private hasBegun = false;
  private readonly main: number | undefined;
  private goal: Goal | null = null;
  private why = "";
  /** Where the program went on from. An interrupt that was waiting comes in first, and coming back from it is not another arrival. */
  private left: { pc: number; exception: number; wasAway: boolean } | null = null;
  /** The instruction before the one that comes next. */
  private before = 0;

  /** `attach` is for a program that was started to be debugged. Without it this only looks at what a fault left behind. */
  constructor(tc: Toolchain, program: Program, sim: Simulation, attach: boolean) {
    this.tc = tc;
    this.program = program;
    this.pico = sim.pico!;
    this.main = program.symbols.find(({ name }) => name === "main")?.address;
    if (attach) this.pico.monitor = () => this.look();
  }

  /** Stop at these lines of the source from now on. Gives the lines where the breakpoints really are, without those after the last code. */
  setBreakpoints(lines: number[]): number[] {
    const bound = lines.map((line) => this.program.bind(line)).filter((found) => found !== null);
    this.breaks = new Map(bound.flatMap(({ line, addresses }) => addresses.map((address) => [address, line])));
    return [...new Set(bound.map(({ line }) => line))].sort((a, b) => a - b);
  }

  setWatch(watch: Watch | null): void {
    this.watch = watch && { ...watch, last: this.peek(watch.address, watch.size) };
  }

  pause(): void {
    if (this.pico.halted) return;
    this.why = "Paused.";
    this.goal = null;
    this.pico.halted = true;
  }

  go(how: Go): void {
    const { pico } = this;
    if (!pico.halted || pico.fault) return;
    const { core } = pico.mcu;
    const frames = this.frames();
    this.why = "";
    this.goal = null;
    this.left = { pc: core.PC, exception: core.IPSR, wasAway: false };
    if (how === "instruction") this.goal = { kind: "instruction", exception: core.IPSR };
    if (how === "into" || how === "over") this.goal = { kind: "line", over: how === "over", line: this.lineOf(frames[0]), top: frames[0].top, exception: core.IPSR, task: this.task() };
    if (how === "out") {
      const caller = frames.slice(1).find((frame) => this.lineOf(frame) !== null);
      if (caller) this.goal = { kind: "place", pc: caller.pc, sp: caller.sp };
    }
    pico.resume();
  }

  /** Asked after each instruction. True halts the program. */
  private look(): boolean {
    const { core } = this.pico.mcu;
    const pc = core.registers[15];
    const { left, watch, goal } = this;
    const from = this.before;
    this.before = pc;
    if (left) {
      if (core.IPSR !== left.exception) left.wasAway = true;
      else {
        this.left = null;
        if (left.wasAway && left.pc === pc) return false;
      }
    }
    if (!this.hasBegun && pc === this.main) {
      this.hasBegun = true;
      if (watch) watch.last = this.peek(watch.address, watch.size);
    }
    if (watch && this.hasBegun) {
      const now = this.peek(watch.address, watch.size);
      if (now !== watch.last) {
        const line = this.program.lineOf(from);
        this.stop(`${watch.name} changed from ${watch.last} to ${now}${line === null ? "" : `, on line ${line}`}.`);
        watch.last = now;
        return true;
      }
    }
    const line = this.breaks.get(pc);
    if (line !== undefined) return this.stop(`Breakpoint on line ${line}.`);
    return goal !== null && this.isThere(goal, pc) && this.stop(goal.kind === "instruction" ? "One instruction further." : `On line ${this.program.lineOf(pc)}.`);
  }

  private stop(why: string): true {
    this.why = why;
    this.goal = null;
    return true;
  }

  private isThere(goal: Goal, pc: number): boolean {
    const { core } = this.pico.mcu;
    if (goal.kind === "place") return pc === goal.pc && core.SP === goal.sp;
    // What an interrupt does on the way is not part of the step.
    if (core.IPSR !== goal.exception && core.IPSR !== 0) return false;
    if (goal.kind === "instruction") return true;
    const line = this.program.lineAt.get(pc);
    if (line === undefined || this.task() !== goal.task) return false;
    const top = core.SP + shapeAt(this.memory, this.program.symbolAt(pc)!.address, pc).depth;
    if (goal.over && top < goal.top) return false;
    return top !== goal.top || line !== goal.line;
  }

  /** The FreeRTOS task that runs, or 0 in a program without. A step stays in its task. */
  private task(): number {
    const symbol = this.program.current;
    return symbol === undefined ? 0 : (this.memory.u32(symbol) ?? 0);
  }

  /** Memory that can be read without changing anything: RAM, flash and ROM. */
  private readonly read = (address: number, size: number): Uint8Array | null => {
    const { sram, flash, bootrom } = this.pico.mcu;
    for (const [base, bytes] of [[RAM, sram], [FLASH, flash], [0, bootrom]] as const) {
      const at = address - base;
      if (at >= 0 && at + size <= bytes.byteLength) return new Uint8Array(bytes.buffer, bytes.byteOffset + at, size);
    }
    return null;
  };
  private readonly memory = {
    u16: (address: number) => (this.read(address, 2) ? this.peek(address, 2) : null),
    u32: (address: number) => (this.read(address, 4) ? this.peek(address, 4) : null),
  };
  private peek(address: number, size: number): number {
    return [...(this.read(address, size) ?? [])].reduceRight((sum, byte) => sum * 256 + byte, 0);
  }

  private frames(): Frame[] {
    const { mcu, fault } = this.pico;
    const { core } = mcu;
    const entry = (pc: number) => this.program.symbolAt(pc)?.address;
    const frames = unwind(this.memory, [...core.registers], core.IPSR, core.SPprocess, entry);
    // After a fault, what counts is the program that made it, not the handler.
    if (fault) frames.splice(0, Math.max(0, frames.findIndex(({ interruptedBy }) => interruptedBy === HARD_FAULT)));
    const last = frames.findIndex(({ pc, isExact }) => this.program.symbolAt(isExact ? pc : pc - 2)?.name === "main");
    return last < 0 ? frames : frames.slice(0, last + 1);
  }

  /** A caller's own line is the one of the call, and its `pc` is behind that. */
  private lineOf({ pc, isExact }: Frame): number | null {
    return this.program.lineOf(isExact ? pc : pc - 2);
  }

  private variablesOf(frame: Frame): Value[] {
    const at = frame.isExact ? frame.pc : frame.pc - 2;
    const inScope = ({ low, high, variables, inner }: Scope): Variable[] => (at >= low && at < high ? [...inner.flatMap(inScope), ...variables] : []);
    const scope = this.program.functionAt(at);
    const line = this.lineOf(frame);
    if (!scope || line === null) return [];
    // A variable that is declared further down does not exist yet.
    return inScope(scope).filter((variable) => variable.line <= line).map((variable) => this.valueOf(variable, frame));
  }

  private valueOf({ name, type, place }: Variable, frame: Frame | null): Value {
    const unknown = (text: string): Value => ({ name, type: type.name, text, address: null, size: type.size, inside: [] });
    if (!place) return unknown("not kept in this build");
    if ("register" in place) {
      const value = frame?.registers[place.register];
      if (value == null) return unknown("not known");
      const bytes = new Uint8Array(new Uint32Array([value]).buffer);
      return { ...show(name, type, 0, (address, size) => (address === 0 && size <= 4 ? bytes.subarray(0, size) : this.read(address, size))), address: null };
    }
    const base = place.base === undefined ? 0 : frame?.registers[place.base];
    return base == null ? unknown("not known") : show(name, type, base + place.address, this.read);
  }

  /** What there is to see while the program stands still. */
  halt(view: View): Halt {
    const { fault, mcu } = this.pico;
    const { core } = mcu;
    const frames = this.frames();
    const lines = frames.map((frame) => this.lineOf(frame));
    const index = Math.min(frames.length - 1, view.frame ?? Math.max(0, lines.findIndex((line) => line !== null)));
    const frame = frames[index];
    const nameAt = ({ pc, isExact }: Frame) => {
      const at = isExact ? pc : pc - 2;
      return this.program.functionAt(at)?.name || this.program.symbolAt(at)?.name || hex(at);
    };
    const isEnd = this.why === "" && !fault;
    const flags = [["N", core.N], ["Z", core.Z], ["C", core.C], ["V", core.V]].filter(([, isSet]) => isSet).map(([name]) => name).join(" ");
    const registers = frame.registers.map((value, i) => ({ name: i < 13 ? `r${i}` : ["sp", "lr", "pc"][i - 13], value: value === null ? null : value >>> 0, note: "" }));
    if (index === 0 && !fault) registers.push({ name: "xPSR", value: core.xPSR >>> 0, note: `${flags || "no flags"}${core.IPSR ? `, in ${exceptionName(core.IPSR)}` : ""}` });
    const start = Math.max(0, Math.min(0xffffffff - MEMORY_SHOWN, view.memory)) & ~15;
    return {
      said: fault ? "Hard fault." : isEnd ? (nameAt(frames[0]) === "_exit" ? "The program has ended. main returned, or the SDK stopped it." : "Stopped at a breakpoint instruction.") : this.why,
      canGoOn: !fault && !(isEnd && nameAt(frames[0]) === "_exit"),
      canStepOut: !fault && lines.slice(1).some((line) => line !== null),
      frames: frames.map((one, i) => ({ name: nameAt(one), line: lines[i], interruptedBy: one.interruptedBy === undefined ? "" : exceptionName(one.interruptedBy) })),
      frame: index,
      variables: this.variablesOf(frame),
      globals: this.program.debug.globals.map((variable) => this.valueOf(variable, null)),
      registers,
      code: this.program.codeAt(frame.isExact ? frame.pc : frame.pc - 2),
      pc: frame.pc >>> 0,
      memory: { address: start >>> 0, bytes: Array.from({ length: MEMORY_SHOWN }, (_, i) => this.read((start >>> 0) + i, 1)?.[0] ?? null) },
      peripheral: view.peripheral !== null && view.peripheral in PERIPHERALS ? { name: view.peripheral, registers: readPeripheral(this.tc, mcu, view.peripheral) } : null,
      fault: fault && {
        why: fault.why,
        line: this.program.lineOf(fault.pc),
        pc: fault.pc >>> 0,
        stacked: fault.stacked === null ? [] : STACKED.map((name, i) => ({ name, address: fault.stacked! + 4 * i, value: this.peek(fault.stacked! + 4 * i, 4) })),
      },
    };
  }
}
