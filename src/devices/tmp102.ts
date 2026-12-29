import type { I2cDevice } from "./bus.ts";

/** A TMP102 temperature sensor at address 0x48, from its datasheet: four registers of 16 bits, and a new conversion four times a second. */
export class Tmp102 implements I2cDevice {
  readonly address = 0x48;
  /** The temperature of the chip. */
  celsius = 21;
  private pointer = 0;
  private sent = 0;
  private readonly registers = [0, 0x60a0, 0x4b00, 0x5000];

  /** A conversion: 12 bits of a sixteenth of a degree each, at the top of the register. Shut down, it makes none. */
  convert(): void {
    if (this.registers[1] & 0x0100) return;
    this.registers[0] = (Math.max(-2048, Math.min(2047, Math.round(this.celsius * 16))) << 4) & 0xffff;
  }

  start(): boolean {
    this.sent = 0;
    return true;
  }
  write(byte: number): boolean {
    if (this.sent === 0) this.pointer = byte & 3;
    else if (this.pointer !== 0 && this.sent <= 2) {
      const old = this.registers[this.pointer];
      this.registers[this.pointer] = this.sent === 1 ? (byte << 8) | (old & 0xff) : (old & 0xff00) | byte;
    }
    this.sent++;
    return true;
  }
  read(): number {
    const value = this.registers[this.pointer];
    return this.sent++ % 2 === 0 ? value >> 8 : value & 0xff;
  }
  stop(): void {}
}
