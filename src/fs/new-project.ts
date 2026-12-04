import { BOARD_PRESETS, formatSketchYaml } from "../toolchain/arduino-cli.ts";
import { STARTER_BLINK_AVR, STARTER_BLINK_ESP32 } from "./starter-files.ts";

const PIO_BOARDS: Record<string, { platform: string; board: string }> = {
  "arduino:avr:uno": { platform: "atmelavr", board: "uno" },
  "arduino:avr:nano": { platform: "atmelavr", board: "nanoatmega328new" },
  "esp32:esp32:esp32": { platform: "espressif32", board: "esp32dev" },
  "esp32:esp32:esp32s3": { platform: "espressif32", board: "esp32-s3-devkitc-1" },
  "esp32:esp32:esp32c3": { platform: "espressif32", board: "esp32-c3-devkitm-1" },
};

export const PLATFORMIO_PROJECT_PRESETS = BOARD_PRESETS.filter((preset) => PIO_BOARDS[preset.fqbn]);

export function createNewProjectFiles(options: {
  name: string;
  fqbn: string;
  kind: "arduino" | "platformio";
}): Map<string, string> {
  const name = options.name.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,62}$/.test(name)) {
    throw new Error("Use up to 63 letters, numbers, spaces, underscores, or hyphens. Start with a letter or number.");
  }
  const preset = BOARD_PRESETS.find((board) => board.fqbn === options.fqbn);
  if (!preset) throw new Error(`Unsupported board: ${options.fqbn}`);
  const sketch = preset.family === "esp32" ? STARTER_BLINK_ESP32 : STARTER_BLINK_AVR;
  const identifier = name.replace(/ +/g, "_");
  if (options.kind === "arduino") {
    return new Map([
      [`${identifier}/${identifier}.ino`, sketch],
      [`${identifier}/sketch.yaml`, formatSketchYaml(preset.fqbn)],
    ]);
  }
  const pio = PIO_BOARDS[options.fqbn];
  if (!pio) throw new Error(`Unsupported PlatformIO board: ${options.fqbn}`);
  return new Map([
    ["platformio.ini", `[env:${identifier}]\nplatform = ${pio.platform}\nboard = ${pio.board}\nframework = arduino\n`],
    ["src/main.cpp", sketch],
  ]);
}
