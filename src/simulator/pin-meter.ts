/** Slower toggling is shown as on/off (blink) rather than as a blended brightness or a tone. */
export const MIN_OSCILLATION_HZ = 30;

/**
 * Measures what each output pin is doing between UI frames: how bright it looks (duty cycle,
 * for analogWrite PWM) and how fast it toggles (frequency, for tone()). Timestamps are CPU cycles.
 *
 * A pin that keeps toggling uses its last full period, so PWM duty and tone pitch are exact.
 * A pin that changes rarely (blink, digitalWrite) uses the fraction of the window it spent high.
 */
export class PinMeter {
  private readonly high: Uint8Array;
  /** Cycles spent high since the window started. */
  private readonly highCycles: Float64Array;
  private readonly lastChange: Float64Array;
  private readonly lastRise: Float64Array;
  private readonly lastFall: Float64Array;
  /** Last full period (rise to rise) and the high time inside it; 0 when unknown. */
  private readonly period: Float64Array;
  private readonly periodHigh: Float64Array;
  private windowStart: number;

  constructor(
    count: number,
    startCycle: number,
    private readonly clockHz: number,
  ) {
    this.high = new Uint8Array(count);
    this.highCycles = new Float64Array(count);
    this.lastChange = new Float64Array(count).fill(startCycle);
    this.lastRise = new Float64Array(count).fill(-Infinity);
    this.lastFall = new Float64Array(count).fill(-Infinity);
    this.period = new Float64Array(count);
    this.periodHigh = new Float64Array(count);
    this.windowStart = startCycle;
  }

  /** Records the pin's level at `cycle`. Repeated levels are ignored. */
  set(pin: number, high: boolean, cycle: number): void {
    if ((this.high[pin] === 1) === high) return;
    if (this.high[pin])
      this.highCycles[pin]! += cycle - Math.max(this.lastChange[pin]!, this.windowStart);
    this.high[pin] = high ? 1 : 0;
    this.lastChange[pin] = cycle;
    if (high) {
      const rise = this.lastRise[pin]!;
      const fall = this.lastFall[pin]!;
      if (rise > -Infinity && fall > rise) {
        this.period[pin] = cycle - rise;
        this.periodHigh[pin] = fall - rise;
      }
      this.lastRise[pin] = cycle;
    } else {
      this.lastFall[pin] = cycle;
    }
  }

  /**
   * Ends the window at `cycle` and returns per-pin duty (0-1), frequency (Hz, 0 when the pin
   * is not oscillating), and last pulse width (microseconds, 0 when not oscillating).
   */
  sample(cycle: number): { duty: Float32Array; freq: Float32Array; pulseUs: Float32Array } {
    const count = this.high.length;
    const duty = new Float32Array(count);
    const freq = new Float32Array(count);
    const pulseUs = new Float32Array(count);
    const window = cycle - this.windowStart;
    for (let pin = 0; pin < count; pin++) {
      const period = this.period[pin]!;
      // Oscillating faster than the eye (or ear) can follow, and still going.
      const periodic =
        period > 0 &&
        period <= this.clockHz / MIN_OSCILLATION_HZ &&
        cycle - this.lastRise[pin]! <= period * 2;
      if (periodic) {
        duty[pin] = this.periodHigh[pin]! / period;
        freq[pin] = this.clockHz / period;
        pulseUs[pin] = (this.periodHigh[pin]! / this.clockHz) * 1_000_000;
      } else {
        this.period[pin] = 0;
        let high = this.highCycles[pin]!;
        if (this.high[pin]) high += cycle - Math.max(this.lastChange[pin]!, this.windowStart);
        duty[pin] = window > 0 ? high / window : this.high[pin]!;
      }
      this.highCycles[pin] = 0;
    }
    this.windowStart = cycle;
    return { duty, freq, pulseUs };
  }
}
