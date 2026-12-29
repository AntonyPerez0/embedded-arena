// Works out who called whom from the stack and the machine code. The SDK's functions carry no debug information, so this follows
// what each function did to the stack pointer from its first instruction on.

/** Reads memory without disturbing anything, or gives null where there is none. */
export type Memory = { u16: (address: number) => number | null; u32: (address: number) => number | null };

type Shape = { depth: number; saved: Map<number, number>; r7: number | null };
const copy = ({ depth, saved, r7 }: Shape): Shape => ({ depth, saved: new Map(saved), r7 });

/** How far the stack pointer is below where it was when the function was called, and how far below that each saved register is. */
export function shapeAt(memory: Memory, start: number, pc: number): { depth: number; saved: ReadonlyMap<number, number> } {
  let now: Shape | null = { depth: 0, saved: new Map(), r7: null };
  let deepest = now;
  /** What the stack looks like where a branch goes to. */
  const later = new Map<number, Shape>();
  const constants = new Map<number, number>();
  for (let at = start; at < pc; at += 2) {
    // Code after a return or a jump is reached from an earlier branch. If none is known, it is the body of the function.
    now = later.get(at) ?? now ?? copy(deepest);
    const opcode = memory.u16(at);
    if (opcode === null) break;
    const branch = (offset: number) => {
      const target = at + 4 + offset;
      if (target > at && !later.has(target)) later.set(target, copy(now!));
    };
    if (opcode >> 11 >= 0b11101) at += 2; // The instructions of 32 bits do not move the stack pointer.
    else if (opcode >> 9 === 0b1011010) {
      const registers = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => opcode & (1 << i)).concat(opcode & 0x100 ? 14 : []);
      now.depth += 4 * registers.length;
      for (const [i, register] of registers.entries()) if (!now.saved.has(register)) now.saved.set(register, now.depth - 4 * i);
    } else if (opcode >> 7 === 0b101100001) now.depth += (opcode & 0x7f) * 4;
    else if (opcode >> 7 === 0b101100000) now.depth -= (opcode & 0x7f) * 4;
    else if (opcode >> 11 === 0b01001) constants.set((opcode >> 8) & 7, memory.u32(((at + 4) & ~3) + (opcode & 0xff) * 4) ?? 0);
    else if ((opcode & 0xff87) === 0x4485) now.depth -= (constants.get((opcode >> 3) & 15) ?? 0) | 0; // add sp, rX
    else if (opcode >> 8 === 0xaf) now.r7 = now.depth - (opcode & 0xff) * 4; // add r7, sp, #n
    else if (opcode === 0x46bd) now.depth = now.r7 ?? now.depth; // mov sp, r7
    else if (opcode >> 8 === 0xbc) now.depth -= 4 * [...(opcode & 0xff).toString(2)].filter((bit) => bit === "1").length;
    else if (opcode >> 8 === 0xbd || opcode >> 8 === 0x47) {
      if (opcode >> 8 === 0xbd || !(opcode & 0x80)) now = null; // pop {..., pc} and bx, but not blx
    } else if (opcode >> 12 === 0b1101 && ((opcode >> 8) & 15) < 14) branch(((opcode & 0xff) << 24) >> 23);
    else if (opcode >> 11 === 0b11100) {
      branch(((opcode & 0x7ff) << 21) >> 20);
      now = null;
    }
    if (now && now.depth > deepest.depth) deepest = copy(now);
  }
  return later.get(pc) ?? now ?? deepest;
}

/** The registers of one function on the call stack. Those that nobody saved are not known. */
export type Frame = {
  registers: (number | null)[];
  pc: number;
  sp: number;
  /** The stack pointer when the function was called. */
  top: number;
  /** The next instruction to run is at `pc`. In a caller it is the one after the call. */
  isExact: boolean;
  /** Set when an interrupt came in here: the number of its exception. */
  interruptedBy?: number;
};

const NOTHING: ReturnType<typeof shapeAt> = { depth: 0, saved: new Map() };
const LR = 14;
const MOST = 40;

/**
 * The call stack, from the function that runs now to the first that was called. `registers` are r0 to r15 now, `exception` is the number
 * of the one that is being handled or 0, and `process` is the process stack pointer. `entryOf` gives the start of the function around an address.
 */
export function unwind(memory: Memory, registers: number[], exception: number, process: number, entryOf: (pc: number) => number | undefined): Frame[] {
  const frames: Frame[] = [];
  let now: Pick<Frame, "registers" | "isExact" | "interruptedBy"> = { registers, isExact: true };
  while (frames.length < MOST) {
    const { registers: known, isExact }: typeof now = now;
    const [sp, pc] = [known[13]!, known[15]!];
    const start = entryOf(isExact ? pc : pc - 2);
    const shape = start === undefined ? NOTHING : shapeAt(memory, start, pc);
    const top = sp + shape.depth;
    frames.push({ ...now, pc, sp, top });
    const saved = (register: number) => {
      const below = shape.saved.get(register);
      return below === undefined ? undefined : memory.u32(top - below);
    };
    const back = saved(LR) ?? (isExact ? known[LR] : null);
    if (back == null) break;
    if (back >>> 4 === 0xfffffff) {
      // The function handles an exception, and the chip stacked the registers of what it interrupted.
      const at = (back & 15) === 13 ? process : top;
      const stacked = Array.from({ length: 8 }, (_, i) => memory.u32(at + 4 * i));
      const status = stacked[7];
      if (status === null) break;
      const [r0, r1, r2, r3, r12, lr, old] = stacked;
      const kept = [4, 5, 6, 7].map((register) => saved(register) ?? known[register]);
      now = { registers: [r0, r1, r2, r3, ...kept, ...known.slice(8, 12), r12, at + 32 + (status & 0x200 ? 4 : 0), lr, old], isExact: true, interruptedBy: exception };
      exception = status & 0x3f;
    } else {
      if (start === undefined || (frames.length > 1 && shape.depth === 0 && !isExact)) break;
      const kept = [4, 5, 6, 7].map((register) => saved(register) ?? known[register]);
      now = { registers: [null, null, null, null, ...kept, ...known.slice(8, 12), null, top, null, back & ~1], isExact: false };
    }
  }
  return frames;
}
