import { describe, expect, it } from "vitest";
import {
  formatSketchYaml,
  inferBoardFromUsbInfo,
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
});
