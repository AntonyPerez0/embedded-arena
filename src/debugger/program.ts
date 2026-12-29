// A built program as the debugger sees it: which function and line each instruction belongs to, and where a line can be stopped at.
import { runTool, type Toolchain } from "../toolchain/build.ts";
import { readDebugInfo, type DebugInfo, type SourceFunction } from "./dwarf.ts";

export type Instruction = { address: number; text: string; /** The line of the learner's file that it was made from. */ line: number | null };
export type Symbol = { name: string; address: number; end: number };
/** A place to stop at: the first instruction of a line. */
export type Stop = { line: number; address: number };

/** What `llvm-nm -n -S` says about functions. Of several names for one address the one with a size counts. */
export function readSymbols(text: string): Symbol[] {
  const found: (Symbol & { sized: boolean })[] = [];
  for (const line of text.split("\n")) {
    const [, address, size, name] = /^([0-9a-f]{8}) (?:([0-9a-f]{8}) )?[TtWw] (.+)$/.exec(line) ?? [];
    if (!name) continue;
    const at = parseInt(address, 16) & ~1;
    const length = parseInt(size ?? "0", 16);
    const last = found[found.length - 1];
    const next = { name: name.replace(/^__wrap_/, ""), address: at, end: at + length, sized: length > 0 };
    if (last?.address !== at) found.push(next);
    else if (!last.sized && next.sized) found[found.length - 1] = next;
  }
  // Functions in assembly have no size, and reach to the next one.
  return found.map(({ name, address, end, sized }, i) => ({ name, address, end: sized ? end : (found[i + 1]?.address ?? address + 2) }));
}

/** What `llvm-objdump -d -l` prints, with the lines of one source file. */
export function readDisassembly(text: string, file: string): Instruction[] {
  const found: Instruction[] = [];
  let line: number | null = null;
  for (const row of text.split("\n")) {
    if (/^[0-9a-f]+ <.*>:$/.test(row)) line = null;
    const [, source, number] = /^; (\S+):(\d+)$/.exec(row) ?? [];
    if (source) line = source.replace(/^\//, "") === file ? Number(number) : null;
    const [, address, code] = /^([0-9a-f]+):\s+(\S.*)$/.exec(row) ?? [];
    if (code) found.push({ address: parseInt(address, 16), text: code.replace(/\s*@ imm = .*$/, "").replace(/\s+/g, " "), line });
  }
  return found;
}

/** What a function does before its first line: save registers, make room, and put its parameters there. */
const PROLOGUE = /^(push|sub sp|mov r\d, sp|add r\d, sp|str r[0-3], \[(sp|r7)|movs r0, #0x0$)/;

/** Where the lines of one function can be stopped at. The way in is skipped, so that the parameters can be read at the first stop. */
export function stopsIn(code: Instruction[]): Stop[] {
  const starts = code.flatMap(({ line, address }, i) => (line !== null && line !== code[i - 1]?.line ? [{ line, address }] : []));
  const [first] = starts;
  if (!first) return [];
  if (first.address !== code[0].address) return starts;
  // All of a short function can be on one line.
  if (starts.some(({ line }) => line !== first.line)) return starts.slice(1);
  const body = code.find(({ text }) => !PROLOGUE.test(text));
  return body ? [{ line: first.line, address: body.address }] : [];
}

export class Program {
  readonly debug: DebugInfo;
  readonly symbols: Symbol[];
  readonly stops: Stop[];
  /** The line that starts at an address. */
  readonly lineAt: ReadonlyMap<number, number>;
  /** Where FreeRTOS keeps the task that runs, when the program has it. */
  readonly current: number | undefined;
  private readonly tc: Toolchain;
  private readonly elf: Map<string, Uint8Array>;
  private readonly file: string;
  /** The instructions of each function, by its address. */
  private readonly code = new Map<number, Instruction[]>();

  constructor(tc: Toolchain, elf: Uint8Array, file: string) {
    this.tc = tc;
    this.file = file;
    this.elf = new Map([["firmware.elf", elf]]);
    this.debug = readDebugInfo(elf);
    this.symbols = readSymbols(this.tool("llvm-nm", "-n", "-S", "-C"));
    const known = this.debug.functions.map(({ low, high }) => ({ low, high }));
    const raw = [...this.tool("llvm-nm").matchAll(/^([0-9a-f]{8}) (\w) (.+)$/gm)].map(([, address, kind, name]) => ({ address: parseInt(address, 16), kind, name }));
    this.current = raw.find(({ name }) => /^pxCurrentTCBs?$/.test(name))?.address;
    const names = new Map(raw.filter(({ kind }) => /[TtWw]/.test(kind)).map(({ address, name }) => [address & ~1, name]));
    const wanted = known.map(({ low }) => names.get(low)).filter((name) => name !== undefined);
    const all = wanted.length === 0 ? [] : readDisassembly(this.tool("llvm-objdump", "-d", "-l", "--no-show-raw-insn", `--disassemble-symbols=${wanted.join()}`), file);
    for (const { low, high } of known) this.code.set(low, all.filter(({ address }) => address >= low && address < high));
    this.stops = [...this.code.values()].flatMap(stopsIn);
    this.lineAt = new Map(this.stops.map(({ line, address }) => [address, line]));
  }

  private tool(name: string, ...args: string[]): string {
    return runTool(this.tc, [name, ...args, "firmware.elf"], this.elf).stdout;
  }

  /** The function that holds an address, as the linker names it. */
  symbolAt(address: number): Symbol | undefined {
    let [low, high] = [0, this.symbols.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.symbols[middle].address <= address) low = middle + 1;
      else high = middle;
    }
    const symbol = this.symbols[low - 1];
    return symbol && address < symbol.end ? symbol : undefined;
  }

  functionAt(address: number): SourceFunction | undefined {
    return this.debug.functions.find(({ low, high }) => address >= low && address < high);
  }

  /** The instructions of the function around an address. */
  codeAt(address: number): Instruction[] {
    const symbol = this.symbolAt(address);
    if (!symbol) return [];
    let code = this.code.get(symbol.address);
    if (!code) {
      const range = [`--start-address=${symbol.address}`, `--stop-address=${symbol.end}`];
      code = readDisassembly(this.tool("llvm-objdump", "-d", "-l", "--no-show-raw-insn", ...range), this.file);
      this.code.set(symbol.address, code);
    }
    return code;
  }

  /** The learner's line that an instruction belongs to. One without a line belongs to the line before it. */
  lineOf(address: number): number | null {
    if (!this.functionAt(address)) return null;
    let line: number | null = null;
    for (const instruction of this.codeAt(address)) {
      if (instruction.address > address) break;
      line = instruction.line ?? line;
    }
    return line;
  }

  /** Where to stop for a breakpoint on a line, and the line that this is: a line without code stands for the next one that has some. */
  bind(line: number): { line: number; addresses: number[] } | null {
    const at = this.stops.reduce((best, stop) => (stop.line >= line && stop.line < best ? stop.line : best), Infinity);
    if (at === Infinity) return null;
    // A loop comes back to its line. The breakpoint is where the line begins, once for each function that has it.
    const first = new Map<number, number>();
    for (const stop of this.stops) {
      if (stop.line !== at) continue;
      const { low } = this.functionAt(stop.address)!;
      first.set(low, Math.min(first.get(low) ?? Infinity, stop.address));
    }
    return { line: at, addresses: [...first.values()] };
  }
}
