import { RP2040_ZERO_BOARD } from "../toolchain/rp2040-rust.ts";
import { createNewProjectFiles } from "./new-project.ts";
import type { WorkspaceSessionHint } from "./workspace-persistence.ts";

/** Something the start screen can open: a file in the built-in examples, or a new in-browser project. */
export type StartOption = {
  id: string;
  title: string;
  detail: string;
  /** Lowercase words matched against "What are you building?". */
  keywords: readonly string[];
} & (
  | { kind: "example"; path: string }
  | { kind: "template"; name: string; files: () => Map<string, string> }
);

export const START_OPTIONS: readonly StartOption[] = [
  {
    id: "blink-avr",
    kind: "example",
    path: "/blink-avr/blink-avr.ino",
    title: "Blink",
    detail: "Arduino Uno or Nano. Blinks the built-in LED and prints to Serial.",
    keywords: ["blink", "led", "light", "arduino", "uno", "nano", "avr", "atmega", "serial"],
  },
  {
    id: "blink-esp32",
    kind: "example",
    path: "/blink-esp32/blink-esp32.ino",
    title: "Blink on ESP32",
    detail: "ESP32 Dev Module, S3 or C3. Blinks the LED on GPIO 2.",
    keywords: ["blink", "led", "light", "esp32", "espressif", "s3", "c3", "serial"],
  },
  {
    id: "simulator-demo",
    kind: "example",
    path: "/simulator-demo/simulator-demo.ino",
    title: "Simulator demo",
    detail:
      "Arduino Uno with LEDs, a button, a knob, a light sensor and a buzzer. Runs without a board.",
    keywords: [
      "simulator",
      "simulate",
      "simulation",
      "wokwi",
      "button",
      "pushbutton",
      "switch",
      "knob",
      "potentiometer",
      "rgb",
      "led",
      "buzzer",
      "sound",
      "beep",
      "light",
      "sensor",
      "photoresistor",
      "ldr",
      "pwm",
      "arduino",
      "uno",
    ],
  },
  {
    id: "traffic-light",
    kind: "example",
    path: "/traffic-light/traffic-light.ino",
    title: "Traffic light",
    detail: "Arduino Uno cycling red, yellow and green LEDs. Runs in the simulator.",
    keywords: ["traffic", "light", "led", "leds", "delay", "simulator", "arduino", "uno"],
  },
  {
    id: "button-debounce",
    kind: "example",
    path: "/button-debounce/button-debounce.ino",
    title: "Button debounce",
    detail: "A button that toggles an LED, debounced without delay(). Runs in the simulator.",
    keywords: [
      "button",
      "pushbutton",
      "switch",
      "debounce",
      "toggle",
      "led",
      "millis",
      "simulator",
      "arduino",
      "uno",
    ],
  },
  {
    id: "potentiometer-dimmer",
    kind: "example",
    path: "/potentiometer-dimmer/potentiometer-dimmer.ino",
    title: "Potentiometer dimmer",
    detail: "A knob on A0 sets an LED's brightness with PWM. Runs in the simulator.",
    keywords: [
      "potentiometer",
      "knob",
      "dimmer",
      "analog",
      "analogread",
      "pwm",
      "led",
      "brightness",
      "simulator",
      "arduino",
      "uno",
    ],
  },
  {
    id: "buzzer-melody",
    kind: "example",
    path: "/buzzer-melody/buzzer-melody.ino",
    title: "Buzzer melody",
    detail: "Plays a tune on a passive buzzer with tone(). Runs in the simulator.",
    keywords: [
      "buzzer",
      "melody",
      "tone",
      "sound",
      "music",
      "song",
      "beep",
      "piezo",
      "simulator",
      "arduino",
      "uno",
    ],
  },
  {
    id: "night-light",
    kind: "example",
    path: "/night-light/night-light.ino",
    title: "Night light",
    detail: "A light sensor turns on an RGB LED when it gets dark. Runs in the simulator.",
    keywords: [
      "night",
      "light",
      "sensor",
      "photoresistor",
      "ldr",
      "dark",
      "rgb",
      "led",
      "simulator",
      "arduino",
      "uno",
    ],
  },
  {
    id: "neopixel-rainbow",
    kind: "example",
    path: "/neopixel-rainbow/neopixel-rainbow.ino",
    title: "NeoPixel rainbow",
    detail: "An 8-pixel WS2812 ring showing a rainbow. Runs in the simulator.",
    keywords: [
      "neopixel",
      "ws2812",
      "ws2812b",
      "rgb",
      "led",
      "strip",
      "ring",
      "rainbow",
      "adafruit",
      "simulator",
      "arduino",
      "uno",
    ],
  },
  {
    id: "lcd-hello",
    kind: "example",
    path: "/lcd-hello/lcd-hello.ino",
    title: "I2C LCD",
    detail: "Hello World on a 16x2 LCD with an I2C backpack. Runs in the simulator.",
    keywords: [
      "lcd",
      "1602",
      "16x2",
      "display",
      "screen",
      "i2c",
      "liquidcrystal",
      "text",
      "simulator",
      "arduino",
      "uno",
    ],
  },
  {
    id: "oled-hello",
    kind: "example",
    path: "/oled-hello/oled-hello.ino",
    title: "I2C OLED",
    detail: "Text and shapes on a 128x64 SSD1306 OLED. Runs in the simulator.",
    keywords: [
      "oled",
      "ssd1306",
      "128x64",
      "display",
      "screen",
      "i2c",
      "graphics",
      "adafruit",
      "simulator",
      "arduino",
      "uno",
    ],
  },
  {
    id: "servo-sweep",
    kind: "example",
    path: "/servo-sweep/servo-sweep.ino",
    title: "Servo sweep",
    detail: "A servo on D9 sweeping from 0 to 180 degrees. Runs in the simulator.",
    keywords: ["servo", "motor", "sweep", "angle", "pwm", "arm", "simulator", "arduino", "uno"],
  },
  {
    id: "seven-segment-counter",
    kind: "example",
    path: "/seven-segment-counter/seven-segment-counter.ino",
    title: "7-segment counter",
    detail: "A single-digit 7-segment display counting 0 to 9. Runs in the simulator.",
    keywords: [
      "7",
      "seven",
      "segment",
      "7segment",
      "digit",
      "counter",
      "count",
      "display",
      "number",
      "simulator",
      "arduino",
      "uno",
    ],
  },
  {
    id: "ultrasonic-distance",
    kind: "example",
    path: "/ultrasonic-distance/ultrasonic-distance.ino",
    title: "Ultrasonic distance",
    detail: "An HC-SR04 sensor measuring distance, printed to Serial. Runs in the simulator.",
    keywords: [
      "ultrasonic",
      "hcsr04",
      "hc",
      "sr04",
      "sonar",
      "distance",
      "range",
      "sensor",
      "serial",
      "simulator",
      "arduino",
      "uno",
    ],
  },
  {
    id: "platformio-esp32",
    kind: "template",
    name: "esp32-platformio",
    files: () =>
      createNewProjectFiles({ name: "esp32", fqbn: "esp32:esp32:esp32", kind: "platformio" }),
    title: "PlatformIO on ESP32",
    detail: "A platformio.ini and src/main.cpp for the ESP32 Dev Module.",
    keywords: ["platformio", "pio", "esp32", "espressif", "cpp"],
  },
  {
    id: "rust-rp2040",
    kind: "template",
    name: "rp2040-zero-blink",
    files: () =>
      createNewProjectFiles({ name: "rp2040", fqbn: RP2040_ZERO_BOARD.fqbn, kind: "rust" }),
    title: "Rust on RP2040-Zero",
    detail: "A Cargo project that drives the RP2040-Zero's WS2812 LED.",
    keywords: [
      "rust",
      "cargo",
      "rp2040",
      "pico",
      "raspberry",
      "ws2812",
      "neopixel",
      "led",
      "blink",
    ],
  },
];

/** Files for "Blank sketch": an empty Arduino Uno sketch. */
export function createBlankSketchFiles(): Map<string, string> {
  const files = createNewProjectFiles({ name: "sketch", fqbn: "arduino:avr:uno", kind: "arduino" });
  files.set("sketch/sketch.ino", "void setup() {\n}\n\nvoid loop() {\n}\n");
  return files;
}

function wordMatches(word: string, keyword: string): boolean {
  if (keyword === word) return true;
  // Prefix matches ("simul" -> "simulator") only for words long enough to mean something.
  if (word.length >= 3 && keyword.startsWith(word)) return true;
  // Plurals: "leds", "buttons".
  return word.length > 3 && word.endsWith("s") && keyword === word.slice(0, -1);
}

/**
 * Ranks start options by how many words of `query` match their keywords.
 * Returns only options with at least one match; ties keep catalog order.
 */
export function matchStartOptions(
  query: string,
  options: readonly StartOption[] = START_OPTIONS,
): StartOption[] {
  const words = query.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  if (words.length === 0) return [];
  return options
    .map((option) => ({
      option,
      score: words.filter((word) => option.keywords.some((kw) => wordMatches(word, kw))).length,
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.option);
}

/**
 * Whether the app opens on the start screen. Returning users with a folder or an
 * imported project go straight to the workbench; everyone else, including people who
 * were only browsing the built-in examples (nothing of theirs is saved), sees the start screen.
 */
export function shouldShowStartScreen(hint: WorkspaceSessionHint | null): boolean {
  return hint === null || hint.kind === "starter";
}
