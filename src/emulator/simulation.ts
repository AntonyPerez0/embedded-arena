// The bench as it runs: the board's circuit and the Pico's firmware advance together on one simulated clock.
// The same inputs at the same simulated times always give the same results, however fast this machine is.
import { GPIOPinState } from "rp2040js";
import { Circuit, type Drive } from "../circuit/circuit.ts";
import type { Board } from "../circuit/board.ts";
import { Pico } from "./pico.ts";

const MS = 1e6;
/** The firmware runs in steps of this much simulated time. What a learner does takes effect between two of them. */
const STEP = 1 * MS;
/** The eye adds light up over about this long, so fast PWM looks steady. */
const EYE = 25 * MS;
/** How long a fault stays reported after it was last there, so that one on a blinking pin can be read. */
const HOLD = 1500 * MS;
/** The console runs at 115200 baud: this many bytes arrive in one step. */
const BYTES_PER_STEP = 11;
/** The input's Schmitt trigger: above the first it reads high, below the second low, and in between what it read before. */
const HIGH_VOLTS = 2.0;
const LOW_VOLTS = 0.8;
const MILLIAMPS = [2, 4, 8, 12] as const;

export type Readings = {
  /** By LED id: the current in amps as the eye sees it, averaged over a few hundredths of a second. "pico" is the LED on the Pico. */
  leds: Record<string, number>;
  faults: string[];
};

export class Simulation {
  onSerial: (byte: number) => void = () => {};
  /** Simulated time since the bench was opened. */
  nanos = 0;
  private circuit: Circuit;
  private pico: Pico | null = null;
  private image: Uint8Array | null = null;
  /** When the running firmware was started. */
  private started = 0;
  private readonly levels = new Array<boolean>(30).fill(false);
  private input: number[] = [];
  /** Button contacts that will open or close, in order of time. */
  private contacts: { nanos: number; id: string; closed: boolean }[] = [];
  private readonly pressed = new Set<string>();
  private presses = 0;
  private eye: Float64Array;
  private eyeNanos = 0;
  private readonly faults = new Map<string, number>();

  constructor(board: Board) {
    this.circuit = new Circuit(board);
    this.eye = new Float64Array(this.circuit.leds.length);
  }

  /** Rewire the bench. What runs keeps running, as it does on a real one. */
  setBoard(board: Board): void {
    this.look(this.nanos);
    const seen = new Map(this.circuit.leds.map((id, i) => [id, this.eye[i]]));
    this.circuit = new Circuit(board);
    this.eye = Float64Array.from(this.circuit.leds, (id) => seen.get(id) ?? 0);
    this.faults.clear();
    for (const id of this.pressed) {
      if (board.parts.some((part) => part.id === id)) this.circuit.contact(id, true);
      else this.pressed.delete(id);
    }
    this.readPins();
  }

  /** Put a firmware image in the Pico and start it, or null to hold the Pico in reset. */
  load(image: Uint8Array | null): void {
    this.look(this.nanos);
    this.image = image;
    this.input = [];
    this.levels.fill(false);
    this.started = this.nanos;
    this.pico = image && new Pico(image);
    if (this.pico) {
      this.pico.onSerial = (byte) => this.onSerial(byte);
      this.pico.onPin = (pin, _, nanos) => {
        this.look(this.started + nanos);
        this.circuit.drive(pin, this.driveOf(pin));
        this.applyVolts();
      };
    }
    this.readPins();
  }

  reset(): void {
    this.load(this.image);
  }

  get running(): boolean {
    return this.pico !== null;
  }

  /** Type into the serial console. */
  send(text: string): void {
    if (this.pico) this.input.push(...new TextEncoder().encode(text));
  }

  /** Press or release a button. Its contacts bounce for a few milliseconds, a little differently each time. */
  press(id: string, down: boolean): void {
    if (this.pressed.has(id) === down) return;
    if (down) this.pressed.add(id);
    else this.pressed.delete(id);
    this.contacts = this.contacts.filter((contact) => contact.id !== id);
    let at = this.nanos;
    let noise = ++this.presses;
    const random = () => (noise = (noise * 48271) % 2147483647) / 2147483647;
    random();
    const bounces = 2 + Math.floor(random() * 4);
    for (let i = 0; i <= 2 * bounces; i++) {
      this.contacts.push({ nanos: at, id, closed: down === (i % 2 === 0) });
      at += (0.05 + 0.45 * random()) * MS;
    }
    this.contacts.sort((a, b) => a.nanos - b.nanos);
  }

  /** Advance the bench by one step of simulated time. */
  step(): void {
    const end = this.nanos + STEP;
    for (let i = 0; i < BYTES_PER_STEP && this.input.length > 0 && this.pico!.receive(this.input[0]); i++) this.input.shift();
    while (this.contacts.length > 0 && this.contacts[0].nanos <= end) {
      const { nanos, id, closed } = this.contacts.shift()!;
      this.runTo(nanos);
      this.look(this.nanos);
      this.circuit.contact(id, closed);
      this.applyVolts();
    }
    this.runTo(end);
    // The pads also change in ways that the emulator does not report, such as a new drive strength.
    this.readPins();
    this.look(this.nanos);
    for (const [fault, seen] of this.faults) if (this.nanos - seen > HOLD) this.faults.delete(fault);
  }

  /** True when nothing on the bench will change until someone touches it. */
  get settled(): boolean {
    const { leds, faults } = this.circuit.solution;
    return !this.pico && this.contacts.length === 0 && this.eye.every((amps, i) => amps === leds[i]) && this.faults.size === faults.length;
  }

  readings(): Readings {
    return { leds: Object.fromEntries(this.circuit.leds.map((id, i) => [id, this.eye[i]])), faults: [...this.faults.keys()] };
  }

  /** The voltage at one of the Pico's GPIO pins. */
  pinVolts(pin: number): number {
    return this.circuit.pinVolts(pin);
  }

  private runTo(nanos: number): void {
    if (this.pico) {
      this.pico.runUntil(nanos - this.started);
      this.nanos = this.started + this.pico.nanos;
    } else this.nanos = Math.max(this.nanos, nanos);
  }

  /** Let the eye take in the light since it last looked, during which the currents did not change. */
  private look(nanos: number): void {
    const { leds, faults } = this.circuit.solution;
    const passed = nanos - this.eyeNanos;
    if (passed <= 0) return;
    const fades = Math.exp(-passed / EYE);
    for (let i = 0; i < leds.length; i++) {
      const apart = (this.eye[i] - leds[i]) * fades;
      this.eye[i] = Math.abs(apart) < 1e-8 ? leds[i] : leds[i] + apart;
    }
    this.eyeNanos = nanos;
    for (const fault of faults) this.faults.set(fault, nanos);
  }

  private driveOf(pin: number): Drive {
    // A chip in reset pulls its pins down weakly.
    if (!this.pico) return "down";
    const gpio = this.pico.mcu.gpio[pin];
    switch (gpio.value) {
      case GPIOPinState.High: return `high ${MILLIAMPS[gpio.driveStrength]}`;
      case GPIOPinState.Low: return `low ${MILLIAMPS[gpio.driveStrength]}`;
      case GPIOPinState.InputPullUp: return "up";
      case GPIOPinState.InputPullDown: return "down";
      default: return "none";
    }
  }

  private readPins(): void {
    for (let pin = 0; pin < 30; pin++) this.circuit.drive(pin, this.driveOf(pin));
    this.applyVolts();
  }

  /** Show the firmware the voltages at its pins, as levels and through the converter. */
  private applyVolts(): void {
    if (!this.pico) return;
    const { gpio, adc } = this.pico.mcu;
    for (let pin = 0; pin < 30; pin++) {
      const volts = this.circuit.pinVolts(pin);
      const level = volts > HIGH_VOLTS || (volts >= LOW_VOLTS && this.levels[pin]);
      if (pin >= 26) adc.channelValues[pin - 26] = Math.max(0, Math.min(4095, Math.round((volts / 3.3) * 4096)));
      if (level === this.levels[pin]) continue;
      this.levels[pin] = level;
      gpio[pin].setInputValue(level);
    }
  }
}
