import type { SpiDevice } from "./bus.ts";

const DEVICE_ID = 0x00;
const POWER_CTL = 0x2d;
const DATA_FORMAT = 0x31;
const DATA_X0 = 0x32;

/** An ADXL345 accelerometer on SPI, from its datasheet. The first byte holds the register, bit 7 to read and bit 6 to go on to the next one after each byte. */
export class Adxl345 implements SpiDevice {
  readonly mode = 3;
  /** The acceleration that it feels along its own axes, in g. At rest that is 1 g upwards. */
  g: [number, number, number] = [0, 0, 1];
  private readonly registers = new Uint8Array(64);
  private command = -1;
  private at = 0;

  constructor() {
    this.registers[DEVICE_ID] = 0xe5;
    this.registers[0x2c] = 0x0a;
    this.registers[0x30] = 0x02;
  }

  select(): void {
    this.command = -1;
  }

  transfer(byte: number): number {
    if (this.command < 0) {
      this.command = byte;
      this.at = byte & 0x3f;
      if (byte & 0x80) this.sample();
      return 0;
    }
    const register = this.at;
    if (this.command & 0x40) this.at = (this.at + 1) & 0x3f;
    if (this.command & 0x80) return this.registers[register];
    const isWritable = register >= 0x1d && !(register >= DATA_X0 && register < 0x38) && register !== 0x2b && register !== 0x30 && register !== 0x39;
    if (isWritable) this.registers[register] = byte;
    return 0;
  }

  /** Put the acceleration in the data registers. In standby they keep what they had. */
  private sample(): void {
    if (!(this.registers[POWER_CTL] & 8)) return;
    const format = this.registers[DATA_FORMAT];
    const range = 2 << (format & 3);
    const full = format & 8;
    // 10 bits over the whole range, or always 256 steps for each g.
    const steps = full ? 256 : 512 / range;
    const limit = full ? range * 256 : 512;
    this.g.forEach((g, i) => {
      let value = Math.max(-limit, Math.min(limit - 1, Math.round(g * steps)));
      if (format & 4) value <<= full ? 6 - (format & 3) : 6;
      this.registers[DATA_X0 + 2 * i] = value & 0xff;
      this.registers[DATA_X0 + 2 * i + 1] = (value >> 8) & 0xff;
    });
  }
}
