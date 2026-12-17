import { describe, expect, it } from "vite-plus/test";
import {
  HC_SR04_MAX_DISTANCE_CM,
  HC_SR04_MIN_DISTANCE_CM,
  hcSr04EchoCycles,
  luxToVolts,
  PART_SPECS,
  SERVO_MAX_PULSE_US,
  SERVO_MIN_PULSE_US,
  servoAngle,
  sevenSegmentMask,
  sevenSegmentValues,
} from "./parts.ts";
import { pinsForClass } from "./pins.ts";

const CLOCK_HZ = 16_000_000;

describe("parts catalog", () => {
  it("offers only pins that can carry each signal kind", () => {
    expect(pinsForClass("pwm")).toEqual([3, 5, 6, 9, 10, 11]);
    expect(pinsForClass("analog")).toEqual([14, 15, 16, 17, 18, 19]);
    // D0/D1 belong to Serial.
    expect(pinsForClass("digital")).toEqual([
      2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
    ]);
    const rgb = PART_SPECS.find((s) => s.kind === "rgb-led")!;
    expect(rgb.signals.map((s) => s.pinClass)).toEqual(["pwm", "pwm", "pwm"]);
  });

  it("light sensor voltage reads back as lux with Wokwi's sketch formula", () => {
    const readLux = (volts: number) => {
      const analog = Math.round((volts / 5) * 1023);
      const v = (analog / 1024) * 5;
      const resistance = (2000 * v) / (1 - v / 5);
      return ((50 * 1e3 * 10 ** 0.7) / resistance) ** (1 / 0.7);
    };
    for (const lux of [10, 500, 5000]) expect(readLux(luxToVolts(lux)) / lux).toBeCloseTo(1, 1);
    expect(luxToVolts(10_000)).toBeLessThan(luxToVolts(1));
  });

  it("maps servo pulse widths to 0-180 degrees", () => {
    expect(servoAngle(SERVO_MIN_PULSE_US)).toBe(0);
    expect(servoAngle(SERVO_MAX_PULSE_US)).toBe(180);
    expect(servoAngle(1472)).toBeCloseTo(90, 5);
    expect(servoAngle(0)).toBe(0);
    expect(servoAngle(5000)).toBe(180);
    expect(servoAngle(Number.NaN)).toBe(0);
  });

  it("builds the 7-segment bitmask for common cathode and common anode", () => {
    // Digit 2: segments A, B, D, E, G lit, in A-G,DP order.
    const digit2 = [1, 1, 0, 1, 1, 0, 1, 0];
    expect(sevenSegmentMask(digit2, false)).toBe(0b0101_1011);
    expect(sevenSegmentValues(0b0101_1011)).toEqual(digit2);
    // Common anode inverts the drive; unwired pins stay off.
    expect(
      sevenSegmentMask(
        digit2.map((v) => 1 - v),
        true,
      ),
    ).toBe(0b0101_1011);
    expect(sevenSegmentMask([0, null, null, null, null, null, null, null], true)).toBe(0b0000_0001);
    expect(sevenSegmentMask([1, null, null, null, null, null, null, null], true)).toBe(0);
  });

  it("computes HC-SR04 echo time in CPU cycles and clamps distance", () => {
    expect(hcSr04EchoCycles(50, CLOCK_HZ)).toBe(50 * 58 * 16);
    expect(hcSr04EchoCycles(2, CLOCK_HZ)).toBe(2 * 58 * 16);
    expect(hcSr04EchoCycles(400, CLOCK_HZ)).toBe(400 * 58 * 16);
    expect(hcSr04EchoCycles(0, CLOCK_HZ)).toBe(HC_SR04_MIN_DISTANCE_CM * 58 * 16);
    expect(hcSr04EchoCycles(9999, CLOCK_HZ)).toBe(HC_SR04_MAX_DISTANCE_CM * 58 * 16);
  });
});
