// The Pico's I2C, SPI and UART at the level of bits. The emulator hands over whole bytes. This sends them along the wires that the learner
// connected, at the speed that the firmware chose: which chips hear them, whether the lines rise in time, and what an instrument sees of it.
import type { Circuit, Line } from "../circuit/circuit.ts";
import type { I2cDevice, SpiDevice } from "../devices/bus.ts";
import type { Pico } from "./pico.ts";

/** A chip on the bench with the nodes that its bus pins are on. A node is undefined when the leg is not connected. */
export type I2cChip = { device: I2cDevice; data?: number; clock?: number; powered: boolean };
export type SpiChip = { device: SpiDevice; clock?: number; in?: number; out?: number; selected: boolean };
export type Host = {
  circuit: () => Circuit;
  /** Simulated time, in nanoseconds. */
  now: () => number;
  i2c: () => I2cChip[];
  spi: () => SpiChip[];
  /** An instrument looks at this node. */
  watched: (node: number) => boolean;
  /** The voltage of a node from a moment on: it jumps to it, or it got there evenly since the last moment. */
  draw: (node: number, time: number, volts: number, jump: boolean) => void;
  /** Something keeps a bus from working, in words. */
  problem: (text: string) => void;
};

const FUNCTION = { spi: 1, uart: 2, i2c: 3 };
const TX_EMPTY = 1 << 4;
/** Thresholds of a 3.3 V chip on an I2C bus: 0.7 and 0.3 of its supply. */
const HIGH = 2.31;
const LOW = 0.99;
/** A driven line changes within this time constant, in ns. */
const EDGE = 4;
/** The pins that each UART can send on. */
const UART_TX = [[0, 12, 16, 28], [4, 8, 20, 24]];

/** One wire of a bus as its voltage goes up and down along exponential curves. */
class Wave {
  private volts: number;
  private target: number;
  private rise = EDGE;
  private at = -Infinity;
  private readonly show: ((time: number, volts: number, jump: boolean) => void) | null;

  constructor(volts: number, show: Wave["show"]) {
    this.volts = this.target = volts;
    this.show = show;
  }

  value(time: number): number {
    return this.target + (this.volts - this.target) * Math.exp(-(time - this.at) / this.rise);
  }

  /** From now on the voltage goes towards `target`, with a time constant in ns. */
  go(time: number, target: number, rise: number): void {
    const volts = this.at === -Infinity ? this.volts : this.value(time);
    if (this.show) {
      const isFirst = this.at === -Infinity;
      // Enough points for the curve to look like one. A steep edge is a straight line.
      if (this.rise > EDGE && Math.abs(this.volts - this.target) > 0.02) {
        for (const part of [0.25, 0.5, 1, 1.5, 2, 3, 5]) if (this.at + part * this.rise < time) this.show(this.at + part * this.rise, this.value(this.at + part * this.rise), false);
      }
      this.show(time, volts, isFirst);
      if (rise <= EDGE) this.show(time, target, false);
    }
    [this.volts, this.target, this.rise, this.at] = [volts, target, rise, time];
  }
}

/** How long a line takes to rise to a level that a chip takes for high, in ns. */
const riseTime = ({ high, rise }: Line) => (high > HIGH ? -rise * 1e9 * Math.log(1 - HIGH / high) : Infinity);

export class Buses {
  private readonly pico: Pico;
  private readonly host: Host;

  constructor(pico: Pico, host: Host) {
    this.pico = pico;
    this.host = host;
    pico.mcu.i2c.forEach((_, i) => this.attachI2c(i));
    pico.mcu.spi.forEach((_, i) => this.attachSpi(i));
    pico.mcu.uart.forEach((_, i) => this.attachUart(i));
  }

  /** What a pin does while its bus is at rest, or null when it belongs to none that drives it. */
  static rest(pico: Pico, pin: number): "high" | "low" | null {
    const { functionSelect } = pico.mcu.gpio[pin];
    if (functionSelect === FUNCTION.uart) return pin % 4 === 0 ? "high" : null;
    if (functionSelect !== FUNCTION.spi) return null;
    const role = pin % 4;
    if (role === 0) return null;
    if (role === 3) return "low";
    return role === 1 || pico.mcu.spi[(pin >> 3) & 1].spiMode >= 2 ? "high" : "low";
  }

  private readonly later = (nanos: number, act: () => void): void => {
    const alarm = this.pico.mcu.clock.createAlarm(act);
    alarm.schedule(nanos);
  };

  private pinsWith(select: number, role: (pin: number) => boolean): number[] {
    return this.pico.mcu.gpio.flatMap((gpio, pin) => (pin < 30 && gpio.functionSelect === select && role(pin) ? [pin] : []));
  }

  private wave(pin: number | undefined, volts: number): Wave {
    const node = pin === undefined ? -1 : this.host.circuit().nodeOfPin(pin);
    return new Wave(volts, node >= 0 && this.host.watched(node) ? (time, v, jump) => this.host.draw(node, time, v, jump) : null);
  }

  private attachI2c(index: number): void {
    const { mcu } = this.pico;
    const i2c = mcu.i2c[index];
    let data = new Wave(0, null);
    let clock = new Wave(0, null);
    let lines: { data: Line; clock: Line } = { data: { high: 0, low: 0, rise: 1 }, clock: { high: 0, low: 0, rise: 1 } };
    let nodes: number[] = [];
    /** The chips that answered to their address. */
    let talking: I2cDevice[] = [];
    let isOpen = false;
    const period = () => ((i2c.sclLowPeriod + i2c.sclHighPeriod) * 1e9) / mcu.clkSys;
    const release = (wave: Wave, line: Line, time: number) => wave.go(time, line.high, Math.max(EDGE, line.rise * 1e9));
    const pull = (wave: Wave, line: Line, time: number) => wave.go(time, line.low, EDGE);

    /** Look up the wires at the start of each transfer: a learner may have moved them. */
    const open = () => {
      const circuit = this.host.circuit();
      const [dataPin] = this.pinsWith(FUNCTION.i2c, (pin) => pin % 4 === 2 * index);
      const [clockPin] = this.pinsWith(FUNCTION.i2c, (pin) => pin % 4 === 2 * index + 1);
      isOpen = dataPin !== undefined && clockPin !== undefined;
      if (!isOpen) return;
      lines = { data: circuit.line(dataPin), clock: circuit.line(clockPin) };
      nodes = [circuit.nodeOfPin(dataPin), circuit.nodeOfPin(clockPin)];
      data = this.wave(dataPin, lines.data.high);
      clock = this.wave(clockPin, lines.clock.high);
      for (const [pin, line] of [[dataPin, lines.data], [clockPin, lines.clock]] as const) {
        if (circuit.nodeOfPin(pin) >= 0) this.explain(pin, line, period());
      }
    };
    /** Clock some bits out on the data line. Returns what arrives at the other end, or null when the clock never gets high. */
    const send = (bits: boolean[]): boolean[] | null => {
      const start = this.host.now();
      const step = period();
      const climb = riseTime(lines.clock);
      const arrives = climb < 0.45 * step && lines.clock.low < LOW;
      const seen = bits.map((bit, i) => {
        const at = start + i * step;
        if (bit) release(data, lines.data, at + 0.1 * step);
        else pull(data, lines.data, at + 0.1 * step);
        release(clock, lines.clock, at + 0.5 * step);
        const volts = data.value(at + 0.5 * step + Math.min(climb, 0.45 * step));
        pull(clock, lines.clock, at + step);
        return volts > (bit ? HIGH : LOW);
      });
      return arrives ? seen : null;
    };
    /** A real chip empties its queue when nobody answers, and says so. rp2040js 1.4.4 only empties it, and the SDK would wait for ever. */
    const flushed = () => (i2c as unknown as { setInterrupts: (mask: number) => void }).setInterrupts(TX_EMPTY);
    const bitsOf = (byte: number) => Array.from({ length: 8 }, (_, i) => ((byte >> (7 - i)) & 1) === 1);
    const byteOf = (bits: boolean[]) => bits.slice(0, 8).reduce((sum, bit) => sum * 2 + Number(bit), 0);

    i2c.onStart = (again) => {
      const now = this.host.now();
      const step = period();
      if (!again) open();
      else {
        release(data, lines.data, now + 0.1 * step);
        release(clock, lines.clock, now + 0.4 * step);
      }
      pull(data, lines.data, now + step);
      pull(clock, lines.clock, now + 1.4 * step);
      this.later(1.5 * step, () => i2c.completeStart());
    };
    i2c.onConnect = (address, mode) => {
      const sent = isOpen ? send([...bitsOf((address << 1) | mode), true]) : null;
      const heard = sent && byteOf(sent);
      const chips = this.host.i2c().filter((chip) => chip.powered && chip.data === nodes[0] && chip.clock === nodes[1]);
      talking = heard === null ? [] : chips.map(({ device }) => device).filter((device) => device.address === heard >> 1);
      const answers = talking.filter((device) => device.start((heard! & 1) === 1)).length > 0;
      if (answers) this.answer(data, lines.data, period());
      this.later(9 * period(), () => {
        i2c.completeConnect(answers);
        if (!answers) flushed();
      });
    };
    i2c.onWriteByte = (byte) => {
      const sent = send([...bitsOf(byte), true]);
      const answers = sent !== null && talking.filter((device) => device.write(byteOf(sent))).length > 0;
      if (answers) this.answer(data, lines.data, period());
      this.later(9 * period(), () => {
        i2c.completeWrite(answers);
        if (!answers) flushed();
      });
    };
    i2c.onReadByte = (more) => {
      // Chips that send at the same time all pull the line down.
      const byte = talking.reduce((sum, device) => sum & device.read(), 0xff);
      const seen = send([...bitsOf(byte), !more]);
      this.later(9 * period(), () => i2c.completeRead(seen ? byteOf(seen) : 0xff));
    };
    i2c.onStop = () => {
      const now = this.host.now();
      const step = period();
      pull(data, lines.data, now + 0.1 * step);
      release(clock, lines.clock, now + 0.5 * step);
      release(data, lines.data, now + step);
      // Draw both lines until they have risen.
      data.go(now + 1.4 * step, lines.data.high, EDGE);
      clock.go(now + 1.4 * step, lines.clock.high, EDGE);
      for (const device of talking) device.stop();
      talking = [];
      this.later(1.5 * step, () => i2c.completeStop());
    };
  }

  /** A chip pulls the data line down during the ninth clock pulse of the byte that is on its way now. */
  private answer(data: Wave, line: Line, step: number): void {
    const now = this.host.now();
    data.go(now + 8.1 * step, line.low, EDGE);
    data.go(now + 9 * step, line.low, EDGE);
  }

  private explain(pin: number, line: Line, period: number): void {
    const climb = riseTime(line);
    const hertz = Math.round(1e6 / period);
    if (climb === Infinity) {
      this.host.problem(`Nothing pulls the I2C line on GP${pin} up to 3.3 V. The chips on a bus only pull it down. Connect a resistor of about 4.7 kΩ from this line to 3V3, or switch on the pin's own pull-up.`);
    } else if (climb >= 0.45 * period) {
      this.host.problem(`The I2C line on GP${pin} needs ${(climb / 1000).toFixed(1)} µs to rise, which is too slow for ${hertz} kHz. Long wires have to be charged. Connect a resistor of about 4.7 kΩ from this line to 3V3, use shorter wires, or lower the bus speed.`);
    } else if (line.low >= LOW) {
      this.host.problem(`The pull-up on the I2C line on GP${pin} is too strong: the line only falls to ${line.low.toFixed(1)} V. Use about 4.7 kΩ.`);
    }
  }

  private attachSpi(index: number): void {
    const { mcu } = this.pico;
    const spi = mcu.spi[index];
    const roles = ["in", "select", "clock", "out"] as const;
    const pinOf = (role: (typeof roles)[number]) => this.pinsWith(FUNCTION.spi, (pin) => pin % 4 === roles.indexOf(role) && ((pin >> 3) & 1) === index)[0];
    let last = 0;
    spi.onTransmit = (value) => {
      const circuit = this.host.circuit();
      const control = spi.readUint32(0);
      const polarity = (control >> 6) & 1;
      const phase = (control >> 7) & 1;
      const mode = 2 * polarity + phase;
      const { dataBits } = spi;
      const step = 1e9 / spi.clockFrequency;
      const [clockPin, outPin, inPin] = [pinOf("clock"), pinOf("out"), pinOf("in")];
      const nodeOf = (pin: number | undefined) => (pin === undefined ? -1 : circuit.nodeOfPin(pin));
      const chips = this.host.spi().filter((chip) => chip.selected && nodeOf(clockPin) >= 0 && chip.clock === nodeOf(clockPin));
      let received = inPin !== undefined && circuit.pinVolts(inPin) > HIGH ? 2 ** dataBits - 1 : 0;
      for (const { device, in: hears, out: speaks } of chips) {
        const isRight = device.mode === mode;
        let answer = 0;
        for (let bit = dataBits - 8; bit > -8; bit -= 8) {
          const sent = hears === nodeOf(outPin) ? (bit >= 0 ? value >> bit : value << -bit) & 0xff : 0;
          // In the wrong mode the chip looks at each bit half a clock too late or too early, so everything moves by one bit.
          answer = (answer << 8) | device.transfer(isRight ? sent : ((last & 1) << 7) | (sent >> 1));
          last = sent;
        }
        if (inPin !== undefined && speaks === nodeOf(inPin)) received = (isRight ? answer : answer >> 1) & (2 ** dataBits - 1);
      }
      const start = this.host.now();
      const [clock, out, back] = [this.wave(clockPin, polarity * 3.3), this.wave(outPin, 0), this.wave(inPin, 0)];
      for (let i = 0; i < dataBits; i++) {
        const at = start + i * step;
        const bit = dataBits - 1 - i;
        out.go(at, ((value >> bit) & 1) * 3.3, EDGE);
        if (chips.length > 0) back.go(at, ((received >> bit) & 1) * 3.3, EDGE);
        clock.go(at + (phase ? 0 : step / 2), (1 - polarity) * 3.3, EDGE);
        clock.go(at + (phase ? step / 2 : step) * 0.999, polarity * 3.3, EDGE);
      }
      this.later(dataBits * step, () => spi.completeTransmit(received));
    };
  }

  private attachUart(index: number): void {
    const { mcu } = this.pico;
    const uart = mcu.uart[index];
    const receive = uart.onByte;
    let free = 0;
    uart.onByte = (byte) => {
      receive?.(byte);
      const pins = this.pinsWith(FUNCTION.uart, (pin) => UART_TX[index].includes(pin));
      const step = 1e9 / uart.baudRate;
      // The emulator sends at once. The wire takes its time, so bytes queue up behind each other.
      const start = Math.max(this.host.now(), free);
      free = start + 10 * step;
      for (const pin of pins) {
        const wave = this.wave(pin, 3.3);
        [false, ...Array.from({ length: 8 }, (_, i) => ((byte >> i) & 1) === 1), true, true].forEach((high, i) => wave.go(start + i * step, high ? 3.3 : 0, EDGE));
      }
    };
  }
}
