import { GPIOPinState, LogLevel, Simulator, ConsoleLogger } from "rp2040js";
import { bootromB1 } from "./bootrom.ts";

const FLASH = 0x10000000;
const SYST_CVR = 0x18;

/** A Raspberry Pi Pico that runs a real firmware image one Cortex-M0+ instruction at a time, on its own simulated clock. */
export class Pico {
  private readonly sim = new Simulator();
  readonly mcu = this.sim.rp2040;
  /** Bytes the firmware sent on UART0, the board's serial console. */
  onSerial: (byte: number) => void = () => {};
  /** Calls once per change of a pin, with the simulated time it happened. */
  onPin: (pin: number, state: GPIOPinState, nanos: number) => void = () => {};

  constructor(image: Uint8Array) {
    const { mcu } = this;
    mcu.logger = new ConsoleLogger(LogLevel.Error);
    mcu.loadBootrom(bootromB1);
    mcu.flash.fill(0xff);
    mcu.flash.set(image);
    this.fixSysTick();
    mcu.uart[0].onByte = (byte) => this.onSerial(byte);
    mcu.gpio.forEach((pin, i) => pin.addListener((state) => this.onPin(i, state, this.nanos)));
    mcu.core.PC = FLASH;
  }

  /** Simulated time since power-on. */
  get nanos(): number {
    return this.sim.clock.nanos;
  }

  /** Type into the serial console. */
  send(text: string): void {
    for (const byte of new TextEncoder().encode(text)) this.mcu.uart[0].feedByte(byte);
  }

  /** Run until the simulated clock reaches `nanos`, or until `budgetMs` of real time has passed. */
  runUntil(nanos: number, budgetMs = Infinity): void {
    const { clock } = this.sim;
    const { core } = this.mcu;
    const deadline = performance.now() + budgetMs;
    for (let i = 1; clock.nanos < nanos; i++) {
      if (core.waiting) {
        // rp2040js 1.4.4 only lets NVIC interrupts wake a sleeping core. A real one also wakes for SysTick and PendSV.
        if ((core.pendingSystick || core.pendingPendSV) && core.checkForInterrupts()) core.waiting = false;
        else clock.tick(Math.min(clock.nanosToNextAlarm || Infinity, nanos - clock.nanos));
      } else {
        clock.tick((core.executeInstruction() * 1e9) / this.mcu.clkSys);
      }
      if (i % 4096 === 0 && performance.now() > deadline) return;
    }
  }

  /** Writing SYST_CVR must restart the count from the reload value. rp2040js 1.4.4 counts a full 24 bits first, 0.7 s here. */
  private fixSysTick(): void {
    const { ppb } = this.mcu;
    const write = ppb.writeUint32.bind(ppb);
    ppb.writeUint32 = (offset: number, value: number) => {
      const starts = offset === 0x10 && (value & 1) === 1 && !ppb.systickTimer.enable;
      if (starts && ppb.systickTimer.counter === 0) ppb.systickTimer.set(ppb.systickReload);
      write(offset, value);
      if (offset === SYST_CVR && ppb.systickTimer.enable) ppb.systickTimer.set(ppb.systickReload);
    };
  }
}
