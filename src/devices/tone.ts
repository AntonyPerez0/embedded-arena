/** Slower than this a buzzer only clicks, and faster than this nobody hears it. */
const LOWEST = 20;
const HIGHEST = 20_000;

/** What a buzzer sounds like: the frequency at which the voltage on it goes up and down. Times are in milliseconds. */
export class Tone {
  private high = false;
  private readonly rises: number[] = [];

  signal(volts: number, now: number): void {
    const high = volts > (this.high ? 0.6 : 1.2);
    if (high && !this.high) {
      this.rises.push(now);
      if (this.rises.length > 9) this.rises.shift();
    }
    this.high = high;
  }

  /** The pitch in hertz, or 0 when it is silent. */
  hertz(now: number): number {
    const count = this.rises.length - 1;
    if (count < 1) return 0;
    const period = (this.rises[count] - this.rises[0]) / count;
    const pitch = 1000 / period;
    return now - this.rises[count] > Math.max(2 * period, 2) || pitch < LOWEST || pitch > HIGHEST ? 0 : pitch;
  }
}
