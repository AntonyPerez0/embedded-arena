// Sees which FreeRTOS task has the core, from what the kernel itself writes to memory. The program needs no code for it.
import { findVariable } from "../toolchain/elf.ts";
import type { Pico } from "./pico.ts";

/** Where the kernel keeps the task that runs, and the lists of those that are ready to. */
export type Kernel = { current: number; ready: { from: number; to: number } };
/** A task got the core at a time, in nanoseconds, and had it until the next slice began. `resumed`: it had not finished, and goes on. */
export type Slice = { task: string; from: number; resumed: boolean };

/** In a task's control block: the list that it is in, and its name. The vendored kernel is built with these offsets. */
const LIST = 20;
const NAME = 52;
const NAME_LENGTH = 16;

/** The kernel in a program, or null when it does not use FreeRTOS. */
export function findKernel(elf: Uint8Array): Kernel | null {
  const current = findVariable(elf, "pxCurrentTCB");
  const ready = findVariable(elf, "pxReadyTasksLists");
  return current && ready ? { current: current.address, ready: { from: ready.address, to: ready.address + ready.size } } : null;
}

/** Calls `onSwitch` each time that another task gets the core. */
export function watchTasks(pico: Pico, kernel: Kernel, onSwitch: (task: string, resumed: boolean) => void): void {
  const { mcu } = pico;
  const { core } = mcu;
  /** Tasks that lost the core while they still wanted it. */
  const cut = new Set<number>();
  const write = core.writeUint32;
  core.writeUint32 = (at, value) => {
    if (at >>> 0 === kernel.current) {
      const [old, next] = [mcu.readUint32(kernel.current), value >>> 0];
      if (old !== next) {
        const list = old === 0 ? 0 : mcu.readUint32(old + LIST);
        if (list >= kernel.ready.from && list < kernel.ready.to) cut.add(old);
        const bytes = Array.from({ length: NAME_LENGTH }, (_, i) => mcu.readUint8(next + NAME + i));
        onSwitch(String.fromCharCode(...bytes.slice(0, bytes.indexOf(0))), cut.delete(next));
      }
    }
    write(at, value);
  };
}
