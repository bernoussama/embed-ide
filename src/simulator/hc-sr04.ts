import { AvrRunner, CLOCK_HZ } from "./avr-runner.ts";
import {
  clampHcSr04Distance,
  HC_SR04_ECHO_DELAY_US,
  HC_SR04_MIN_TRIGGER_US,
  hcSr04EchoCycles,
} from "./parts.ts";

const CYCLES_PER_US = CLOCK_HZ / 1_000_000;

/**
 * HC-SR04 ultrasonic sensor attached to an AvrRunner. A TRIG pulse of at least 10 us ends with
 * ECHO raised after a short module delay for `distanceCm * 58 us`, scheduled on the CPU clock so
 * pulseIn() measures it.
 */
export class HcSr04 {
  private trigHigh = false;
  private trigStartedAt: number | null = null;
  /** True while an echo pulse is pending or being emitted. */
  private measuring = false;
  private disposed = false;
  private readonly removeListener: () => void;

  constructor(
    private readonly runner: AvrRunner,
    readonly trig: number,
    readonly echo: number,
    private distanceCm: number,
  ) {
    runner.setPin(echo, false);
    this.trigHigh = runner.pinHigh(trig);
    this.removeListener = runner.addPinListener((changed) => {
      if (!changed.includes(trig)) return;
      const high = runner.pinHigh(trig);
      if (high !== this.trigHigh) this.onTrigEdge(high, runner.cycles);
    });
  }

  setDistance(distanceCm: number): void {
    this.distanceCm = clampHcSr04Distance(distanceCm);
  }

  dispose(): void {
    this.disposed = true;
    this.removeListener();
    if (this.measuring) this.runner.setPin(this.echo, false);
    this.measuring = false;
  }

  private onTrigEdge(high: boolean, cycle: number): void {
    this.trigHigh = high;
    if (high) {
      this.trigStartedAt = cycle;
      return;
    }
    const started = this.trigStartedAt;
    this.trigStartedAt = null;
    if (started === null || this.measuring) return;
    if (cycle - started < HC_SR04_MIN_TRIGGER_US * CYCLES_PER_US) return;
    this.startEcho();
  }

  private startEcho(): void {
    const echoCycles = hcSr04EchoCycles(this.distanceCm, CLOCK_HZ);
    const delayCycles = HC_SR04_ECHO_DELAY_US * CYCLES_PER_US;
    this.measuring = true;
    this.runner.scheduleAt(this.runner.cycles + delayCycles, () => {
      if (this.disposed) return;
      this.runner.setPin(this.echo, true);
      this.runner.scheduleAt(this.runner.cycles + echoCycles, () => {
        if (this.disposed) return;
        this.measuring = false;
        this.runner.setPin(this.echo, false);
      });
    });
  }
}
