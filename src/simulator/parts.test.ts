import { describe, expect, it } from "vite-plus/test";
import { luxToVolts, PART_SPECS } from "./parts.ts";
import { pinsForClass } from "./pins.ts";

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
});
