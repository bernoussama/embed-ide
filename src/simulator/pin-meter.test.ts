import { describe, expect, it } from "vite-plus/test";
import { PinMeter } from "./pin-meter.ts";

const CLOCK = 16_000_000;
const FRAME = CLOCK / 60;

/** Drives `pin` as a square wave with the given period and high time (cycles) from `start` to `end`. */
function square(
  meter: PinMeter,
  pin: number,
  period: number,
  high: number,
  start: number,
  end: number,
) {
  for (let t = start; t + period <= end; t += period) {
    meter.set(pin, true, t);
    meter.set(pin, false, t + high);
  }
}

describe("PinMeter", () => {
  it("measures analogWrite PWM duty exactly (490 Hz, 25%)", () => {
    const meter = new PinMeter(20, 0, CLOCK);
    const period = CLOCK / 490;
    square(meter, 9, period, period / 4, 0, FRAME);
    const { duty, freq } = meter.sample(FRAME);
    expect(duty[9]).toBeCloseTo(0.25, 5);
    expect(freq[9]).toBeCloseTo(490, 1);
    expect(duty[10]).toBe(0);
  });

  it("reports tone() frequency and goes silent after the tone stops", () => {
    const meter = new PinMeter(20, 0, CLOCK);
    const period = CLOCK / 440;
    square(meter, 8, period, period / 2, 0, FRAME);
    expect(meter.sample(FRAME).freq[8]).toBeCloseTo(440, 1);
    const idle = meter.sample(FRAME * 2);
    expect(idle.freq[8]).toBe(0);
    expect(idle.duty[8]).toBe(0);
  });

  it("measures a 50 Hz servo pulse width in microseconds", () => {
    const meter = new PinMeter(20, 0, CLOCK);
    const period = CLOCK / 50;
    const high = (CLOCK * 1500) / 1_000_000;
    const end = period * 3;
    square(meter, 9, period, high, 0, end);
    const { pulseUs, freq } = meter.sample(end);
    expect(pulseUs[9]).toBeCloseTo(1500, 0);
    expect(freq[9]).toBeCloseTo(50, 1);
  });

  it("treats slow toggling as on/off time within the frame, not a blended level", () => {
    const meter = new PinMeter(20, 0, CLOCK);
    meter.set(13, true, FRAME * 0.75);
    expect(meter.sample(FRAME).duty[13]).toBeCloseTo(0.25, 5);
    // Steady high for a whole frame (digitalWrite HIGH or a 1 Hz blink) is fully on.
    expect(meter.sample(FRAME * 2).duty[13]).toBe(1);
    meter.set(13, false, FRAME * 2.5);
    meter.sample(FRAME * 40);
    meter.set(13, true, FRAME * 40);
    const later = meter.sample(FRAME * 41);
    expect(later.duty[13]).toBe(1);
    expect(later.freq[13]).toBe(0);
  });
});
