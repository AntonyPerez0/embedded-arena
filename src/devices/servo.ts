/** How far an SG90 turns, and how fast: 60 degrees in a tenth of a second at 4.8 V. */
const RANGE = 180;
const SPEED = 600;
const RATED_VOLTS = 4.8;
/** Below this its motor and electronics do not run. */
const LEAST_VOLTS = 3.6;
/** The widths of the pulse for both ends of its travel, and how long it goes on holding after the last one, in milliseconds. */
const PULSE = { least: 0.5, most: 2.4 };
const HOLDS = 60;

/** An SG90 servo: the width of the pulses on its signal wire says where its arm goes. Times are in milliseconds. */
export class Servo {
  angle = 90;
  private target = 90;
  private rose = -1;
  private last = -Infinity;
  private high = false;

  /** The signal wire is at `volts` from this time on. */
  signal(volts: number, now: number): void {
    const high = volts > (this.high ? 1 : 2);
    if (high === this.high) return;
    this.high = high;
    if (high) this.rose = now;
    else {
      const width = now - this.rose;
      if (width < 0.3 || width > 3) return;
      this.last = now;
      this.target = Math.max(0, Math.min(1, (width - PULSE.least) / (PULSE.most - PULSE.least))) * RANGE;
    }
  }

  /** True while its motor runs. */
  moving(volts: number, now: number): boolean {
    return volts >= LEAST_VOLTS && now - this.last < HOLDS && Math.abs(this.target - this.angle) > 0.5;
  }

  advance(volts: number, now: number, passed: number): void {
    if (!this.moving(volts, now)) return;
    const most = SPEED * Math.min(1.25, volts / RATED_VOLTS) * (passed / 1000);
    this.angle += Math.max(-most, Math.min(most, this.target - this.angle));
  }
}
