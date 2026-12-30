import { GPIOPinState, LogLevel, Simulator, ConsoleLogger } from "rp2040js";
import { FLASH } from "../toolchain/build.ts";
import { bootromB1 } from "./bootrom.ts";
import { clockPio } from "./pio.ts";

const UART_RX_FULL = 1 << 6;
const HARD_FAULT = 3;
const WATCHDOG = 0x40058;
/** What rp2040js has of the watchdog and does not name in its types. */
type Watchdog = { onWatchdogTrigger: () => void; timer: { enable: boolean }; reason: number; scratchData: Uint32Array };
const isBreakpoint = (opcode: number) => opcode >> 8 === 0xbe;

/** What made the core take a hard fault. */
export type Fault = {
  /** What the program did, in words that follow "The program". */
  why: string;
  /** The address of the instruction that did it. */
  pc: number;
  /** Where the chip stacked r0 to r3, r12, lr, pc and xPSR, or null when the stack pointer was no good either. */
  stacked: number | null;
  /** A breakpoint instruction that no debugger was there for: how the SDK stops a program that has ended or panicked. */
  isEnd: boolean;
};

/** Thrown in the middle of an instruction that the real chip refuses. */
class Trap {
  readonly why: string;
  readonly isEnd: boolean;
  constructor(why: string, isEnd = false) {
    this.why = why;
    this.isEnd = isEnd;
  }
}

/** rp2040js logs what it does not know. An unknown instruction is a fault on the real chip. */
class Log extends ConsoleLogger {
  override warn(name: string, message: string): void {
    if (message.includes("is not implemented yet")) throw new Trap("came to an instruction that does not exist");
    super.warn(name, message);
  }
}

const hex = (value: number) => `0x${(value >>> 0).toString(16).padStart(8, "0")}`;

/** The ranges of addresses that something on the chip answers to, from the address map in its datasheet. */
const MAPPED: [from: number, to: number][] = [
  [0x00000000, 0x00004000], [0x10000000, 0x14004000], [0x15000000, 0x15004000], [0x18000000, 0x18004000], [0x20000000, 0x20042000], [0x21000000, 0x21040000],
  [0x40000000, 0x40070000], [0x50000000, 0x50004000], [0x50100000, 0x50114000], [0x50200000, 0x50204000], [0x50300000, 0x50304000], [0x50400000, 0x50404000],
  [0xd0000000, 0xd0000200], [0xe0000000, 0xe0100000],
];
const RAM = 0x20000000;
const RAM_END = 0x20042000;
const FLASH_END = 0x14000000;

/** Throws when the real chip would refuse to read or write there. */
function guard(address: number, size: number, doing: "read" | "write"): void {
  const did = doing === "read" ? "read from" : "wrote to";
  if (address % size !== 0) throw new Trap(`${did} address ${hex(address)} as ${size} bytes at once, and that address is not a multiple of ${size}`);
  if (!MAPPED.some(([from, to]) => address >= from && address < to)) throw new Trap(`${did} address ${hex(address)}, where there is nothing`);
  // ERR_BADWRITE in the flash controller is on after a reset.
  if (doing === "write" && address >= 0x11000000 && address < FLASH_END) throw new Trap(`wrote to address ${hex(address)}, which is flash`);
}

/** A Raspberry Pi Pico that runs a real firmware image one Cortex-M0+ instruction at a time, on its own simulated clock. */
export class Pico {
  private readonly sim = new Simulator();
  readonly mcu = this.sim.rp2040;
  /** Bytes the firmware sent on UART0, the board's serial console. */
  onSerial: (byte: number) => void = () => {};
  /** Calls once per change of a pin, with the simulated time it happened. */
  onPin: (pin: number, state: GPIOPinState, nanos: number) => void = () => {};

  /** The first hard fault since power-on. */
  fault: Fault | null = null;
  onFault: (fault: Fault) => void = () => {};
  /** The core stands still between two instructions, and the clock with it, until `resume`. */
  halted = false;
  /** A debugger: it is asked after each instruction whether to halt. With one, a fault or a breakpoint instruction halts too. */
  monitor: (() => boolean) | null = null;
  /** A fault inside the fault handler locks the core up for good. Everything around it goes on. */
  private isLocked = false;

  /** The watchdog ran out, or the program asked it for a reset. Nothing goes on until a new `Pico` takes over from this one. */
  hasExpired = false;

  /** `before` is the chip that its watchdog has reset: RAM and the watchdog's notes survive that. */
  constructor(image: Uint8Array, before?: Pico) {
    const { mcu } = this;
    mcu.logger = new Log(LogLevel.Error);
    mcu.loadBootrom(bootromB1);
    mcu.flash.fill(0xff);
    mcu.flash.set(image);
    mcu.uart[0].onByte = (byte) => this.onSerial(byte);
    mcu.gpio.forEach((pin, i) => pin.addListener((state) => this.onPin(i, state, this.nanos)));
    mcu.core.PC = FLASH;
    this.protect();
    clockPio(mcu);
    this.watchdog.onWatchdogTrigger = () => {
      this.hasExpired = true;
      // rp2040js 1.4.4 would set the same alarm again for this very moment, for ever.
      this.watchdog.timer.enable = false;
    };
    if (!before) return;
    mcu.sram.set(before.mcu.sram);
    this.watchdog.reason = before.watchdog.reason;
    this.watchdog.scratchData.set(before.watchdog.scratchData);
  }

  private get watchdog(): Watchdog {
    return this.mcu.peripherals[WATCHDOG] as unknown as Watchdog;
  }

  /** Make the core refuse what a real one refuses. rp2040js lets every access through. */
  private protect(): void {
    const { mcu } = this;
    const { core } = mcu;
    // Almost every access is to flash or RAM, and every instruction makes one, so those two go straight to the bytes.
    const flash = new DataView(mcu.flash.buffer);
    const ram = mcu.sramView;
    const { sram } = mcu;
    core.readUint32 = (at) => {
      const address = at >>> 0;
      if ((address & 3) === 0) {
        if (address >= RAM && address < RAM_END) return ram.getUint32(address - RAM, true);
        if (address >= FLASH && address < FLASH + mcu.flash.length) return flash.getUint32(address - FLASH, true);
      }
      guard(address, 4, "read");
      return mcu.readUint32(address);
    };
    core.readUint16 = (at) => {
      const address = at >>> 0;
      if ((address & 1) === 0) {
        if (address >= FLASH && address < FLASH + mcu.flash.length) return flash.getUint16(address - FLASH, true);
        if (address >= RAM && address < RAM_END) return ram.getUint16(address - RAM, true);
      }
      guard(address, 2, "read");
      return mcu.readUint16(address);
    };
    core.readUint8 = (at) => {
      const address = at >>> 0;
      if (address >= RAM && address < RAM_END) return sram[address - RAM];
      guard(address, 1, "read");
      return mcu.readUint8(address);
    };
    // The ROM and the flash cannot be written like this. rp2040js would.
    core.writeUint32 = (at, value) => {
      const address = at >>> 0;
      if ((address & 3) === 0 && address >= RAM && address < RAM_END) return ram.setUint32(address - RAM, value, true);
      guard(address, 4, "write");
      if (address >= FLASH_END) mcu.writeUint32(address, value);
    };
    core.writeUint16 = (at, value) => {
      const address = at >>> 0;
      guard(address, 2, "write");
      if (address >= FLASH_END) mcu.writeUint16(address, value);
    };
    core.writeUint8 = (at, value) => {
      const address = at >>> 0;
      if (address >= RAM && address < RAM_END) sram[address - RAM] = value;
      else {
        guard(address, 1, "write");
        if (address >= FLASH_END) mcu.writeUint8(address, value);
      }
    };
    const jump = core.BXWritePC.bind(core);
    const toArm = (address: number) => new Trap(`jumped to ${hex(address)}, which is not the address of a function: those are odd on this chip`);
    core.BXWritePC = (address) => {
      if (!(address & 1)) throw toArm(address);
      jump(address);
    };
    core.blTaken = (_, blx) => {
      const register = blx ? (mcu.readUint16(core.LR - 3) >> 3) & 15 : 14;
      if (register !== 14 && !(core.registers[register] & 1)) throw toArm(core.registers[register]);
    };
    mcu.onBreak = () => {
      const opcode = mcu.readUint16(core.PC - 2);
      throw isBreakpoint(opcode) ? new Trap("stopped at a breakpoint instruction", true) : new Trap("came to an instruction that does not exist");
    };
  }

  private trap({ why, isEnd }: Trap, pc: number): void {
    const { core } = this.mcu;
    core.PC = pc;
    if (isEnd && this.monitor) {
      this.halted = true;
      return;
    }
    if (core.IPSR === HARD_FAULT) {
      this.isLocked = true;
      return;
    }
    let stacked: number | null = null;
    try {
      core.exceptionEntry(HARD_FAULT);
      stacked = core.SP;
    } catch {
      this.isLocked = true;
    }
    this.fault ??= { why, pc, stacked, isEnd };
    this.halted = this.monitor !== null;
    this.onFault(this.fault);
  }

  /** Go on after a halt. */
  resume(): void {
    const { core } = this.mcu;
    if (isBreakpoint(this.mcu.readUint16(core.PC)) && core.IPSR !== HARD_FAULT) core.PC += 2;
    this.halted = false;
  }

  /** Simulated time since power-on. */
  get nanos(): number {
    return this.sim.clock.nanos;
  }

  /** Send a byte to the serial console. False means that the chip's buffer is full and the byte did not go in. */
  receive(byte: number): boolean {
    const uart = this.mcu.uart[0];
    if (uart.flags & UART_RX_FULL) return false;
    uart.feedByte(byte);
    return true;
  }

  /** Run until the simulated clock reaches `nanos`, until the core halts, or until `budgetMs` of real time has passed. */
  runUntil(nanos: number, budgetMs = Infinity): void {
    const { clock } = this.sim;
    const { core } = this.mcu;
    const deadline = performance.now() + budgetMs;
    for (let i = 1; clock.nanos < nanos && !this.halted && !this.hasExpired; i++) {
      if (core.waiting || this.isLocked) {
        // rp2040js 1.4.4 only lets NVIC interrupts wake a sleeping core. A real one also wakes for SysTick and PendSV.
        if (!this.isLocked && (core.pendingSystick || core.pendingPendSV) && core.checkForInterrupts()) core.waiting = false;
        else clock.tick(Math.min(clock.nanosToNextAlarm || Infinity, nanos - clock.nanos));
      } else {
        const pc = core.PC;
        try {
          clock.tick((core.executeInstruction() * 1e9) / this.mcu.clkSys);
          if (this.monitor?.()) this.halted = true;
        } catch (error) {
          if (!(error instanceof Trap)) throw error;
          this.trap(error, pc);
        }
      }
      if (i % 4096 === 0 && performance.now() > deadline) return;
    }
  }
}
