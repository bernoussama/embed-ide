import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { AvrRunner, CLOCK_HZ } from "./avr-runner.ts";
import { parseIntelHex } from "./intel-hex.ts";
import { PinMeter } from "./pin-meter.ts";
import { PinLevel } from "./pins.ts";

const fixture = (name: string) =>
  parseIntelHex(readFileSync(new URL(`./fixtures/${name}.hex`, import.meta.url), "utf8"));

function runBlink(simSeconds: number) {
  const runner = new AvrRunner(fixture("blink"));
  const toggles: Array<{ cycle: number; high: boolean }> = [];
  runner.onPinsChanged = () =>
    toggles.push({ cycle: runner.cycles, high: runner.pinLevels[13] === PinLevel.High });
  runner.runCycles(simSeconds * CLOCK_HZ);
  return toggles;
}

describe("AvrRunner", () => {
  it(
    "toggles pin 13 every 500 ms of simulated time running Arduino Blink",
    { timeout: 60_000 },
    () => {
      const toggles = runBlink(3.2).filter((t, i, all) => i === 0 || t.high !== all[i - 1]?.high);
      // Output enabled (low) at ~0, then high at ~0, low at 0.5, high at 1.0, ...
      const highs = toggles.filter((t) => t.high).map((t) => t.cycle / CLOCK_HZ);
      const lows = toggles.filter((t) => !t.high).map((t) => t.cycle / CLOCK_HZ);
      expect(highs.length).toBeGreaterThanOrEqual(3);
      expect(lows.length).toBeGreaterThanOrEqual(3);
      for (let i = 1; i < highs.length; i++) expect(highs[i]! - highs[i - 1]!).toBeCloseTo(1, 1);
      expect(lows[1]! - highs[0]!).toBeCloseTo(0.5, 1);
    },
  );

  it(
    "prints to Serial and answers serial input, button and analog input",
    { timeout: 60_000 },
    () => {
      const runner = new AvrRunner(fixture("serial"));
      let out = "";
      runner.onSerialTx = (b) => (out += String.fromCharCode(b));
      runner.setPin(2, true); // button released (pull-up)
      runner.setAnalog(14, 2.5);
      runner.runCycles(2.5 * CLOCK_HZ);
      expect(out).toContain("hello from avr\r\n");
      expect(out).toContain("tick 0 A0=512\r\n");
      expect(out).toContain("tick 1 A0=512\r\n");

      out = "";
      runner.serialRx(new TextEncoder().encode("xyz"));
      runner.runCycles(0.1 * CLOCK_HZ);
      expect(out).toBe("rx:x\r\nrx:y\r\nrx:z\r\n");

      expect(runner.pinLevels[13]).toBe(PinLevel.Low);
      runner.setPin(2, false); // button pressed
      runner.runCycles(0.01 * CLOCK_HZ);
      expect(runner.pinLevels[13]).toBe(PinLevel.High);
    },
  );

  it("measures analogWrite brightness and tone() pitch from the simulator demo sketch", () => {
    // fixtures/demo.ino is the starter simulator-demo sketch: knob (A1) -> PWM LED on D5,
    // red RGB channel on D10, button (D2) beeps an 880 Hz tone on D12 when the switch (D4) is on.
    const runner = new AvrRunner(fixture("demo"));
    const meter = new PinMeter(20, 0, CLOCK_HZ);
    runner.onPinsChanged = () => {
      for (const pin of [5, 10, 12])
        meter.set(pin, runner.pinLevels[pin] === PinLevel.High, runner.cycles);
    };
    runner.setPin(2, true);
    runner.setPin(4, true);
    runner.setAnalog(15, 2.5);
    runner.runCycles(0.3 * CLOCK_HZ);
    meter.sample(runner.cycles);
    runner.runCycles(0.02 * CLOCK_HZ);
    const { duty } = meter.sample(runner.cycles);
    expect(duty[5]).toBeCloseTo(127 / 256, 3);
    expect(duty[10]).toBe(1); // analogWrite(255) is a plain HIGH

    runner.setPin(2, false); // press: next color and a beep
    runner.runCycles(0.03 * CLOCK_HZ);
    expect(meter.sample(runner.cycles).freq[12]).toBeCloseTo(880, 0);
  });

  it("rejects programs larger than flash", () => {
    expect(() => new AvrRunner(new Uint8Array(0x8001))).toThrow(/flash/);
  });
});
