// An SSD1306 display controller with 128 x 64 pixels, from its datasheet: a command decoder and the memory that the glass shows.
import type { I2cDevice } from "./bus.ts";

const WIDTH = 128;
const PAGES = 8;
/** How many bytes follow a command, for those that have any. */
const ARGUMENTS: Record<number, number> = {
  0x20: 1, 0x21: 2, 0x22: 2, 0x26: 6, 0x27: 6, 0x29: 5, 0x2a: 5, 0x81: 1, 0x8d: 1, 0xa3: 2, 0xa8: 1, 0xd3: 1, 0xd5: 1, 0xd9: 1, 0xda: 1, 0xdb: 1,
};

export class Ssd1306 implements I2cDevice {
  readonly address = 0x3c;
  /** One byte for each column of eight pixels, page by page. The lowest bit is the top pixel. */
  readonly memory = new Uint8Array(WIDTH * PAGES);
  /** Goes up whenever the glass shows something else. */
  version = 0;
  private on = false;
  private inverted = false;
  private allOn = false;
  private pump = false;
  private mode = 2;
  private startLine = 0;
  private flippedColumns = false;
  private flippedRows = false;
  private columns = [0, WIDTH - 1];
  private pages = [0, PAGES - 1];
  private column = 0;
  private page = 0;
  private control = -1;
  private command: number[] = [];

  start(): boolean {
    this.control = -1;
    return true;
  }

  /** The first byte after the address says what follows: bit 6 for data, bit 7 when only one byte follows it. */
  write(byte: number): boolean {
    if (this.control < 0) this.control = byte;
    else {
      if (this.control & 0x40) this.store(byte);
      else this.order(byte);
      if (this.control & 0x80) this.control = -1;
    }
    return true;
  }

  read(): number {
    return this.on ? 0 : 0x40;
  }

  stop(): void {}

  /** What the glass shows, or null when it is dark: it is off, or its charge pump makes no voltage for it. */
  picture(): Uint8Array | null {
    if (!this.on || !this.pump) return null;
    const shown = new Uint8Array(this.memory.length);
    for (let y = 0; y < PAGES * 8; y++) {
      for (let x = 0; x < WIDTH; x++) {
        // As sold, the glass is mounted so that both directions have to be flipped for an upright picture.
        const column = this.flippedColumns ? x : WIDTH - 1 - x;
        const row = ((this.flippedRows ? y : PAGES * 8 - 1 - y) + this.startLine) % (PAGES * 8);
        const lit = this.allOn || ((this.memory[(row >> 3) * WIDTH + column] >> (row & 7)) & 1) !== Number(this.inverted);
        if (lit) shown[(y >> 3) * WIDTH + x] |= 1 << (y & 7);
      }
    }
    return shown;
  }

  private store(byte: number): void {
    this.memory[this.page * WIDTH + this.column] = byte;
    this.version++;
    const nextPage = () => (this.page = this.page === this.pages[1] ? this.pages[0] : (this.page + 1) % PAGES);
    const nextColumn = ([first, last] = this.columns) => {
      const isLast = this.column === last;
      this.column = isLast ? first : (this.column + 1) % WIDTH;
      return isLast;
    };
    if (this.mode === 0) {
      if (nextColumn()) nextPage();
    } else if (this.mode === 1) {
      const isLast = this.page === this.pages[1];
      nextPage();
      if (isLast) nextColumn();
    } else nextColumn([0, WIDTH - 1]);
  }

  private order(byte: number): void {
    this.command.push(byte);
    const [code, a, b] = this.command;
    if (this.command.length <= (ARGUMENTS[code] ?? 0)) return;
    this.command = [];
    this.version++;
    if (code === 0x20) this.mode = a & 3;
    else if (code === 0x21) {
      this.columns = [a & 127, b & 127];
      this.column = a & 127;
    } else if (code === 0x22) {
      this.pages = [a & 7, b & 7];
      this.page = a & 7;
    } else if (code === 0x8d) this.pump = (a & 4) !== 0;
    else if (code === 0xa0 || code === 0xa1) this.flippedColumns = code === 0xa1;
    else if (code === 0xa4 || code === 0xa5) this.allOn = code === 0xa5;
    else if (code === 0xa6 || code === 0xa7) this.inverted = code === 0xa7;
    else if (code === 0xae || code === 0xaf) this.on = code === 0xaf;
    else if (code === 0xc0 || code === 0xc8) this.flippedRows = code === 0xc8;
    else if (code >= 0x40 && code < 0x80) this.startLine = code & 63;
    else if (code >= 0xb0 && code < 0xb8) this.page = code & 7;
    else if (code < 0x10) this.column = (this.column & 0xf0) | code;
    else if (code < 0x20) this.column = (this.column & 0x0f) | ((code & 7) << 4);
  }
}
