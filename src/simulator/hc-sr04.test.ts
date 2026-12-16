import { assemble } from "avr8js/dist/esm/utils/assembler.js";
import { describe, expect, it } from "vite-plus/test";
import { AvrRunner, CLOCK_HZ } from "./avr-runner.ts";
import { HcSr04 } from "./hc-sr04.ts";
import { HC_SR04_ECHO_DELAY_US, hcSr04EchoCycles } from "./parts.ts";

/** ATmega328P program: PB1 (D9) is TRIG, pulses high then low in a loop. */
function triggerProgram(highDelayIterations: number): Uint8Array {
  const { bytes, errors } = assemble(`
    ldi r16, 0x02
    out 0x04, r16
  loop:
    ldi r16, 0x02
    out 0x05, r16
    ldi r17, ${highDelayIterations}
  delay_high:
    dec r17
    brne delay_high
    ldi r16, 0
    out 0x05, r16
    ldi r17, 200
  delay_low:
    dec r17
    brne delay_low
    rjmp loop
  `);
  if (errors.length > 0) throw new Error(errors.join("\n"));
  return bytes;
}

/** Reads the ECHO pin (PB2 = D10) from the AVR PINB register (data address 0x23). */
function echoHigh(runner: AvrRunner): boolean {
  return (runner.cpu.data[0x23]! & 0x04) !== 0;
}

describe("HcSr04", () => {
  it(
    "raises ECHO for distance x 58 us in CPU cycles after a >= 10 us TRIG pulse",
    { timeout: 10_000 },
    () => {
      // 60 loop iterations is ~180 cycles (> 160 cycles = 10 us).
      const runner = new AvrRunner(triggerProgram(60));
      new HcSr04(runner, 9, 10, 50);
      const echoCycles = hcSr04EchoCycles(50, CLOCK_HZ);
      const delayCycles = HC_SR04_ECHO_DELAY_US * 16;
      const samples: Array<{ at: number; high: boolean }> = [];
      let sawRise = false;
      let triggerFall: number | null = null;
      runner.addPinListener((changed) => {
        if (!changed.includes(9)) return;
        const high = runner.pinHigh(9);
        if (high) sawRise = true;
        if (!sawRise || high || triggerFall !== null) return;
        triggerFall = runner.cycles;
        samples.push({ at: runner.cycles, high: echoHigh(runner) });
        runner.scheduleAt(runner.cycles + delayCycles - 16, () =>
          samples.push({ at: runner.cycles, high: echoHigh(runner) }),
        );
        runner.scheduleAt(runner.cycles + delayCycles + 16, () =>
          samples.push({ at: runner.cycles, high: echoHigh(runner) }),
        );
        runner.scheduleAt(runner.cycles + delayCycles + echoCycles - 16, () =>
          samples.push({ at: runner.cycles, high: echoHigh(runner) }),
        );
        runner.scheduleAt(runner.cycles + delayCycles + echoCycles + 16, () =>
          samples.push({ at: runner.cycles, high: echoHigh(runner) }),
        );
      });
      runner.runCycles(delayCycles + echoCycles + 20_000);
      expect(triggerFall).not.toBeNull();
      expect(samples.map((s) => s.high)).toEqual([false, false, true, true, false]);
      expect(samples[4]!.at - triggerFall!).toBeGreaterThanOrEqual(delayCycles + echoCycles);
    },
  );

  it(
    "ignores a TRIG pulse shorter than 10 us",
    { timeout: 10_000 },
    () => {
      // Two out instructions (2 cycles) is far below the 160-cycle minimum.
      const runner = new AvrRunner(triggerProgram(1));
      new HcSr04(runner, 9, 10, 100);
      let sawEcho = false;
      runner.addPinListener((changed) => {
        if (changed.includes(9) && !runner.pinHigh(9) && echoHigh(runner)) sawEcho = true;
      });
      runner.runCycles(0.01 * CLOCK_HZ);
      expect(sawEcho).toBe(false);
    },
  );

  it("updates the distance used by later measurements", () => {
    const runner = new AvrRunner(triggerProgram(60));
    const sensor = new HcSr04(runner, 9, 10, 10);
    sensor.setDistance(200);
    let difference = 0;
    let lastHighCycle = 0;
    let fallCycle = 0;
    runner.addPinListener((changed) => {
      if (!changed.includes(9)) return;
      const high = runner.pinHigh(9);
      if (high) {
        lastHighCycle = runner.cycles;
      } else if (lastHighCycle > 0 && fallCycle === 0) {
        fallCycle = runner.cycles;
        const expected = hcSr04EchoCycles(200, CLOCK_HZ);
        const delay = HC_SR04_ECHO_DELAY_US * 16;
        runner.scheduleAt(fallCycle + delay - 16, () => expect(echoHigh(runner)).toBe(false));
        runner.scheduleAt(fallCycle + delay + 16, () => expect(echoHigh(runner)).toBe(true));
        runner.scheduleAt(fallCycle + delay + expected - 16, () =>
          expect(echoHigh(runner)).toBe(true),
        );
        runner.scheduleAt(fallCycle + delay + expected + 16, () => {
          expect(echoHigh(runner)).toBe(false);
          difference = 1;
        });
      }
    });
    runner.runCycles(0.02 * CLOCK_HZ);
    expect(difference).toBe(1);
  });
});
