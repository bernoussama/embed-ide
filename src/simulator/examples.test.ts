import { describe, expect, it } from "vite-plus/test";
import { AvrRunner, CLOCK_HZ } from "./avr-runner.ts";
import { SIMULATOR_EXAMPLES } from "./examples.ts";
import { parseIntelHex } from "./intel-hex.ts";

describe("SIMULATOR_EXAMPLES", () => {
  it("bundles valid Intel HEX and non-empty source code for every example", () => {
    expect(SIMULATOR_EXAMPLES.length).toBeGreaterThanOrEqual(3);
    for (const example of SIMULATOR_EXAMPLES) {
      expect(example.source.trim().length).toBeGreaterThan(0);
      expect(example.sourceFileName).toMatch(/\.ino$/);
      expect(example.description.trim().length).toBeGreaterThan(0);
      expect(parseIntelHex(example.hex).length).toBeGreaterThan(0);
      expect(example.diagram.parts.length).toBeGreaterThan(0);
    }
  });

  it("produces serial output and echoes input in the Serial example", () => {
    const serial = SIMULATOR_EXAMPLES.find((item) => item.id === "serial");
    expect(serial).toBeDefined();

    let output = "";
    const runner = new AvrRunner(parseIntelHex(serial!.hex));
    runner.onSerialTx = (byte) => {
      output += String.fromCharCode(byte);
    };

    runner.runCycles(0.1 * CLOCK_HZ);
    expect(output).toContain("hello from avr");

    runner.serialRx(new TextEncoder().encode("A"));
    runner.runCycles(0.05 * CLOCK_HZ);
    expect(output).toContain("rx:A");
  });
});
