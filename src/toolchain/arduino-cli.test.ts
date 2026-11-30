import { describe, expect, it } from "vitest";
import {
  buildCompileScript,
  buildPathForProject,
  buildUploadScript,
  formatSketchYaml,
  inferBoardFromUsbInfo,
  parseArduinoMemoryUsage,
  parseCompilerProblems,
  parseSketchYamlFqbn,
  resolveBoardFqbn,
} from "./arduino-cli.ts";

describe("ArduinoCliAdapter board resolution", () => {
  it("parses and formats sketch.yaml default_fqbn", () => {
    const yaml = formatSketchYaml("esp32:esp32:esp32s3");
    expect(parseSketchYamlFqbn(yaml)).toBe("esp32:esp32:esp32s3");

    expect(
      parseSketchYamlFqbn(`
        # comment
        default_fqbn: "arduino:avr:nano" # inline comment
      `),
    ).toBe("arduino:avr:nano");

    expect(parseSketchYamlFqbn("default_profile: only_profile")).toBeNull();
  });

  it("infers board presets from USB VID/PID hints", () => {
    expect(inferBoardFromUsbInfo({ usbVendorId: 0x2341, usbProductId: 0x0043 })).toBe("arduino:avr:uno");
    expect(inferBoardFromUsbInfo({ usbVendorId: 0x10c4, usbProductId: 0xea60 })).toBe("esp32:esp32:esp32");
    expect(inferBoardFromUsbInfo({ usbVendorId: 0x303a, usbProductId: 0x1001 })).toBe("esp32:esp32:esp32s3");
    expect(inferBoardFromUsbInfo({ usbVendorId: 0x303a, usbProductId: 0x9999 })).toBe("esp32:esp32:esp32c3");
    expect(inferBoardFromUsbInfo({ usbVendorId: 0xdead })).toBeNull();
  });

  it("follows precedence: sketch.yaml > saved preference > USB hint > default", () => {
    expect(
      resolveBoardFqbn({
        sketchYamlText: "default_fqbn: esp32:esp32:esp32c3\n",
        savedFqbn: "arduino:avr:nano",
        usbInfo: { usbVendorId: 0x2341, usbProductId: 0x0043 },
        defaultFqbn: "arduino:avr:uno",
      }),
    ).toEqual({ fqbn: "esp32:esp32:esp32c3", source: "sketch.yaml" });

    expect(
      resolveBoardFqbn({
        sketchYamlText: null,
        savedFqbn: "arduino:avr:nano",
        usbInfo: { usbVendorId: 0x10c4, usbProductId: 0xea60 },
        defaultFqbn: "arduino:avr:uno",
      }),
    ).toEqual({ fqbn: "arduino:avr:nano", source: "saved-preference" });

    expect(
      resolveBoardFqbn({
        sketchYamlText: null,
        savedFqbn: null,
        usbInfo: { usbVendorId: 0x10c4, usbProductId: 0xea60 },
        defaultFqbn: "arduino:avr:uno",
      }),
    ).toEqual({ fqbn: "esp32:esp32:esp32", source: "usb-hint" });

    expect(
      resolveBoardFqbn({
        sketchYamlText: null,
        savedFqbn: null,
        usbInfo: null,
        defaultFqbn: "esp32:esp32:esp32s3",
      }),
    ).toEqual({ fqbn: "esp32:esp32:esp32s3", source: "default" });
  });

  it("generates offline compile and upload scripts with /tmp/arduino-data shim", () => {
    const buildPath = buildPathForProject("starter", "arduino:avr:uno");
    const compileScript = buildCompileScript(
      {
        projectKey: "starter",
        sketchPath: "/blink-avr",
        fqbn: "arduino:avr:uno",
        cpus: 4,
      },
      buildPath,
    );
    expect(compileScript).toContain("ARDUINO_DIRECTORIES_DATA=/tmp/arduino-data");
    expect(compileScript).toContain("ARDUINO_UPDATER_ENABLE_NOTIFICATION=false");
    expect(compileScript).toContain("ARDUINO_METRICS_ENABLED=false");
    expect(compileScript).toContain("/tmp/arduino-data/library_index.json");
    expect(compileScript).toContain("arduino-cli compile -j 4 --fqbn 'arduino:avr:uno'");

    const uploadScript = buildUploadScript(
      {
        projectKey: "starter",
        sketchPath: "/blink-avr",
        fqbn: "arduino:avr:uno",
        port: "/dev/ttyACM0",
      },
      buildPath,
    );
    expect(uploadScript).toContain("ARDUINO_DIRECTORIES_DATA=/tmp/arduino-data");
    expect(uploadScript).toContain("ARDUINO_UPDATER_ENABLE_NOTIFICATION=false");
    expect(uploadScript).toContain("ARDUINO_METRICS_ENABLED=false");
    expect(uploadScript).toContain("/tmp/arduino-data/library_index.json");
    expect(uploadScript).toContain("arduino-cli upload --fqbn 'arduino:avr:uno' -p '/dev/ttyACM0'");
  });

  it("parses AVR and ESP32 memory usage summaries from arduino-cli output", () => {
    const avrLog = [
      "Sketch uses 1916 bytes (5%) of program storage space. Maximum is 32256 bytes.",
      "Global variables use 184 bytes (8%) of dynamic memory, leaving 1864 bytes for local variables. Maximum is 2048 bytes.",
    ].join("\n");

    expect(parseArduinoMemoryUsage(avrLog)).toEqual({
      flashUsedBytes: 1916,
      flashMaxBytes: 32256,
      flashPercent: 5,
      ramUsedBytes: 184,
      ramMaxBytes: 2048,
      ramPercent: 8,
    });

    const espLog = `${avrLog}\nSketch uses 291021 bytes (22%) of program storage space. Maximum is 1310720 bytes.\nGlobal variables use 23208 bytes (7%) of dynamic memory, leaving 304472 bytes for local variables. Maximum is 327680 bytes.`;

    expect(parseArduinoMemoryUsage(espLog)).toEqual({
      flashUsedBytes: 291021,
      flashMaxBytes: 1310720,
      flashPercent: 22,
      ramUsedBytes: 23208,
      ramMaxBytes: 327680,
      ramPercent: 7,
    });

    expect(parseArduinoMemoryUsage("Compiling sketch...")).toBeNull();
  });

  it("parses GCC compiler errors and warnings with workspace-relative paths", () => {
    const log = [
      "/workspace/blink-avr/blink-avr.ino:10:3: error: 'LED_PIN' was not declared in this scope",
      "/workspace/blink-avr/helper.h:4: warning: unused variable 'tmp' [-Wunused-variable]",
      "/workspace/blink-avr/blink-avr.ino:10:3: error: 'LED_PIN' was not declared in this scope",
    ].join("\n");

    expect(parseCompilerProblems(log)).toEqual([
      {
        file: "/blink-avr/blink-avr.ino",
        line: 10,
        column: 3,
        severity: "error",
        message: "'LED_PIN' was not declared in this scope",
      },
      {
        file: "/blink-avr/helper.h",
        line: 4,
        column: undefined,
        severity: "warning",
        message: "unused variable 'tmp' [-Wunused-variable]",
      },
    ]);
  });
});
