import type { PinClass } from "./pins.ts";

/** Default LED count for a NeoPixel ring when diagram.json doesn't set `pixels`. */
export const NEOPIXEL_DEFAULT_PIXELS = 8;

/** Built-in parts the simulator can drive. Each maps to one @wokwi/elements web component. */
export type PartKind =
  | "led"
  | "rgb-led"
  | "neopixel"
  | "pushbutton"
  | "slide-switch"
  | "potentiometer"
  | "photoresistor"
  | "buzzer"
  | "lcd1602"
  | "ssd1306";

/** A part pin that gets wired to an Arduino I/O pin. */
export interface SignalPin {
  /** Pin name on the element ("A", "SIG", "R"). */
  pin: string;
  /** Short name shown next to the pin picker; empty for single-pin parts. */
  label: string;
  pinClass: PinClass;
  /** Wire color written to diagram.json. */
  color: string;
}

export interface PartSpec {
  kind: PartKind;
  /** Element tag and diagram.json "type". */
  type: string;
  label: string;
  /** Prefix for generated part ids ("led" -> "led1"). */
  idPrefix: string;
  signals: readonly SignalPin[];
  /** Element pins wired to GND / 5V when the part is added. */
  gnd: readonly string[];
  vcc: readonly string[];
  /** Part pins wired to fixed board pins (the Uno I2C bus) when the part is added. */
  fixed?: readonly { pin: string; boardPin: string; color: string }[];
  attrs: Readonly<Record<string, string>>;
  /** Rendered size in diagram px, used for auto-placement. */
  size: readonly [width: number, height: number];
  /** Placed near the digital header (top of the Uno) or the analog/power header (bottom). */
  side: "top" | "bottom";
  /** One line on what the part does in the simulator. */
  hint: string;
}

export const PART_SPECS: readonly PartSpec[] = [
  {
    kind: "led",
    type: "wokwi-led",
    label: "LED",
    idPrefix: "led",
    signals: [{ pin: "A", label: "", pinClass: "digital", color: "green" }],
    gnd: ["C"],
    vcc: [],
    attrs: { color: "red" },
    size: [40, 50],
    side: "top",
    hint: "digitalWrite turns it on; analogWrite on a PWM pin (~) dims it.",
  },
  {
    kind: "rgb-led",
    type: "wokwi-rgb-led",
    label: "RGB LED",
    idPrefix: "rgb",
    signals: [
      { pin: "R", label: "R", pinClass: "pwm", color: "red" },
      { pin: "G", label: "G", pinClass: "pwm", color: "green" },
      { pin: "B", label: "B", pinClass: "pwm", color: "blue" },
    ],
    gnd: ["COM"],
    vcc: [],
    attrs: {},
    size: [42, 73],
    side: "top",
    hint: "Common cathode. analogWrite each channel to mix colors.",
  },
  {
    kind: "neopixel",
    type: "wokwi-led-ring",
    label: "NeoPixel ring",
    idPrefix: "np",
    signals: [{ pin: "DIN", label: "", pinClass: "digital", color: "green" }],
    gnd: ["GND"],
    vcc: ["VCC"],
    attrs: { pixels: String(NEOPIXEL_DEFAULT_PIXELS) },
    size: [94, 105],
    side: "top",
    hint: "WS2812B ring: send GRB pixel data on DIN (use Adafruit_NeoPixel).",
  },
  {
    kind: "pushbutton",
    type: "wokwi-pushbutton",
    label: "Pushbutton",
    idPrefix: "btn",
    signals: [{ pin: "1.l", label: "", pinClass: "digital", color: "orange" }],
    gnd: ["2.l"],
    vcc: [],
    attrs: { color: "green" },
    size: [67, 45],
    side: "top",
    hint: "Use INPUT_PULLUP: reads LOW while pressed.",
  },
  {
    kind: "slide-switch",
    type: "wokwi-slide-switch",
    label: "Slide switch",
    idPrefix: "sw",
    signals: [{ pin: "2", label: "", pinClass: "digital", color: "violet" }],
    gnd: ["1"],
    vcc: [],
    attrs: {},
    size: [32, 35],
    side: "top",
    hint: "Use INPUT_PULLUP: LOW when slid left, HIGH when slid right.",
  },
  {
    kind: "potentiometer",
    type: "wokwi-potentiometer",
    label: "Potentiometer",
    idPrefix: "pot",
    signals: [{ pin: "SIG", label: "", pinClass: "analog", color: "blue" }],
    gnd: ["GND"],
    vcc: ["VCC"],
    attrs: { value: "512" },
    size: [76, 76],
    side: "bottom",
    hint: "Drag the knob; analogRead gives 0-1023.",
  },
  {
    kind: "photoresistor",
    type: "wokwi-photoresistor-sensor",
    label: "Light sensor",
    idPrefix: "ldr",
    signals: [{ pin: "AO", label: "", pinClass: "analog", color: "orange" }],
    gnd: ["GND"],
    vcc: ["VCC"],
    attrs: { lux: "500" },
    size: [174, 62],
    side: "bottom",
    hint: "Photoresistor module (same curve as Wokwi). More light, lower analogRead.",
  },
  {
    kind: "buzzer",
    type: "wokwi-buzzer",
    label: "Buzzer",
    idPrefix: "bz",
    signals: [{ pin: "2", label: "", pinClass: "digital", color: "gold" }],
    gnd: ["1"],
    vcc: [],
    attrs: {},
    size: [64, 76],
    side: "top",
    hint: "Passive piezo: tone(pin, hz) plays a note.",
  },
  {
    kind: "lcd1602",
    type: "wokwi-lcd1602",
    label: "LCD 16x2 (I2C)",
    idPrefix: "lcd",
    signals: [],
    gnd: ["GND"],
    vcc: ["VCC"],
    fixed: [
      { pin: "SDA", boardPin: "A4", color: "blue" },
      { pin: "SCL", boardPin: "A5", color: "yellow" },
    ],
    attrs: { pins: "i2c", address: "0x27" },
    size: [302, 136],
    side: "top",
    hint: "PCF8574 backpack at 0x27: LiquidCrystal_I2C draws text and cursor.",
  },
  {
    kind: "ssd1306",
    type: "wokwi-ssd1306",
    label: "OLED 128x64 (I2C)",
    idPrefix: "oled",
    signals: [],
    gnd: ["GND"],
    vcc: ["VIN"],
    fixed: [
      { pin: "DATA", boardPin: "A4", color: "blue" },
      { pin: "CLK", boardPin: "A5", color: "yellow" },
    ],
    attrs: { address: "0x3c" },
    size: [150, 116],
    side: "top",
    hint: "SSD1306 at 0x3C: Adafruit_SSD1306 framebuffer and commands.",
  },
];

/** Catalog entry for a diagram part type, or undefined for unsupported types and the board. */
export function partSpec(type: string): PartSpec | undefined {
  return PART_SPECS.find((spec) => spec.type === type);
}

const LDR_GAMMA = 0.7;
/** Photoresistor resistance at 10 lux, in ohms. */
const LDR_RL10 = 50_000;

/**
 * Voltage on the light sensor's AO pin for an illuminance. Matches Wokwi's module, so the usual
 * sketch formula `lux = pow(RL10 * 1e3 * pow(10, GAMMA) / R, 1 / GAMMA)` with
 * `R = 2000 * V / (1 - V / 5)` reads the lux back.
 */
export function luxToVolts(lux: number): number {
  const resistance = (LDR_RL10 * 10 ** LDR_GAMMA) / Math.max(0.01, lux) ** LDR_GAMMA;
  return (5 * resistance) / (resistance + 10_000);
}
