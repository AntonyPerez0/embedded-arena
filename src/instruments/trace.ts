/** Room for this many points in a recording. The oldest make way for new ones. */
const CAPACITY = 1 << 17;

/** A recorded voltage: points in time with straight lines between them. Times are in nanoseconds. */
export class Trace {
  private readonly times = new Float64Array(CAPACITY);
  private readonly values = new Float32Array(CAPACITY);
  /** How many points were ever recorded. */
  private count = 0;

  /** The oldest time that is still known. */
  get from(): number {
    return this.count === 0 ? Infinity : this.times[Math.max(0, this.count - CAPACITY) % CAPACITY];
  }
  get last(): number {
    return this.count === 0 ? -Infinity : this.times[(this.count - 1) % CAPACITY];
  }

  /** From the last point to this one the voltage changed evenly. Points that come out of order are left out. */
  line(time: number, volts: number): void {
    if (time < this.last) return;
    const { count, times, values } = this;
    const [a, b] = [(count - 1) % CAPACITY, (count - 2) % CAPACITY];
    // A line that stays level needs only its two ends.
    if (count > 1 && values[a] === Math.fround(volts) && values[b] === values[a]) {
      times[a] = time;
      return;
    }
    times[count % CAPACITY] = time;
    values[count % CAPACITY] = volts;
    this.count++;
  }

  /** The voltage was the same since the last point, and jumps now. */
  jump(time: number, volts: number): void {
    if (time < this.last) return;
    if (this.count > 0) this.line(time, this.values[(this.count - 1) % CAPACITY]);
    this.line(time, volts);
  }

  /** The index of the last point at or before a time, or of the oldest one. */
  private find(time: number): number {
    let low = Math.max(0, this.count - CAPACITY);
    let high = this.count;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (this.times[middle % CAPACITY] <= time) low = middle;
      else high = middle;
    }
    return low;
  }

  at(time: number): number {
    if (this.count === 0) return 0;
    const i = this.find(time);
    const [t0, v0] = [this.times[i % CAPACITY], this.values[i % CAPACITY]];
    if (i + 1 >= this.count || time <= t0) return v0;
    const [t1, v1] = [this.times[(i + 1) % CAPACITY], this.values[(i + 1) % CAPACITY]];
    return v0 + ((time - t0) / (t1 - t0)) * (v1 - v0);
  }

  /** Calls `visit` with each point after `from` and up to `to`, and with both ends. */
  walk(from: number, to: number, visit: (time: number, volts: number) => void): void {
    if (this.count === 0) return;
    visit(from, this.at(from));
    for (let i = this.find(from); i < this.count && this.times[i % CAPACITY] <= to; i++) if (this.times[i % CAPACITY] > from) visit(this.times[i % CAPACITY], this.values[i % CAPACITY]);
    visit(to, this.at(to));
  }

  /** The times at which the voltage passes `level` upwards or downwards. It has to come back by `margin` first, so that noise does not count. */
  crossings(level: number, rising: boolean, from: number, to: number, margin = 0.05): number[] {
    const found: number[] = [];
    const sign = rising ? 1 : -1;
    let armed = false;
    let [t0, v0] = [from, 0];
    this.walk(from, to, (time, volts) => {
      const v = sign * (volts - level);
      if (armed && v >= 0) {
        found.push(v0 === v ? time : t0 + ((time - t0) * -v0) / (v - v0));
        armed = false;
      }
      if (v < -margin) armed = true;
      [t0, v0] = [time, v];
    });
    return found;
  }

  /** The lowest and highest voltage in each of `count` equal parts of a span of time: what a screen draws. */
  columns(from: number, to: number, count: number): Float32Array<ArrayBuffer> {
    const out = new Float32Array(2 * count);
    for (let i = 0; i < count; i++) [out[2 * i], out[2 * i + 1]] = [Infinity, -Infinity];
    const width = (to - from) / count;
    const mark = (i: number, volts: number) => {
      const k = Math.max(0, Math.min(count - 1, i));
      out[2 * k] = Math.min(out[2 * k], volts);
      out[2 * k + 1] = Math.max(out[2 * k + 1], volts);
    };
    let [t0, v0] = [from, this.at(from)];
    this.walk(from, to, (time, volts) => {
      const first = Math.floor((t0 - from) / width);
      const last = Math.min(count - 1, Math.floor((time - from) / width));
      mark(first, v0);
      // A line that runs through several columns touches each at its two borders.
      for (let i = first + 1; i <= last; i++) {
        const border = v0 + ((from + i * width - t0) / (time - t0)) * (volts - v0);
        mark(i - 1, border);
        mark(i, border);
      }
      mark(last, volts);
      [t0, v0] = [time, volts];
    });
    return out;
  }
}
