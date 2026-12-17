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
  | "servo"
  | "seven-segment"
  | "hc-sr04"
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
    kind: "servo",
    type: "wokwi-servo",
    label: "Servo",
    idPrefix: "servo",
    signals: [{ pin: "PWM", label: "", pinClass: "pwm", color: "orange" }],
    gnd: ["GND"],
    vcc: ["V+"],
    attrs: {},
    size: [170, 120],
    side: "top",
    hint: "Servo.h PWM (Timer1): 544-2400 us maps to 0-180 degrees.",
  },
  {
    kind: "seven-segment",
    type: "wokwi-7segment",
    label: "7-segment",
    idPrefix: "seg",
    signals: [
      { pin: "A", label: "A", pinClass: "digital", color: "red" },
      { pin: "B", label: "B", pinClass: "digital", color: "orange" },
      { pin: "C", label: "C", pinClass: "digital", color: "yellow" },
      { pin: "D", label: "D", pinClass: "digital", color: "green" },
      { pin: "E", label: "E", pinClass: "digital", color: "blue" },
      { pin: "F", label: "F", pinClass: "digital", color: "violet" },
      { pin: "G", label: "G", pinClass: "digital", color: "grey" },
      { pin: "DP", label: "DP", pinClass: "digital", color: "white" },
    ],
    gnd: ["COM.1", "COM.2"],
    vcc: [],
    attrs: { digits: "1" },
    size: [48, 84],
    side: "top",
    hint: "Single digit, common cathode. Set attrs.commonAnode=true for common anode.",
  },
  {
    kind: "hc-sr04",
    type: "wokwi-hc-sr04",
    label: "HC-SR04",
    idPrefix: "us",
    signals: [
      { pin: "TRIG", label: "TRIG", pinClass: "digital", color: "yellow" },
      { pin: "ECHO", label: "ECHO", pinClass: "digital", color: "blue" },
    ],
    gnd: ["GND"],
    vcc: ["VCC"],
    attrs: { distance: "50" },
    size: [170, 95],
    side: "top",
    hint: "Ultrasonic distance sensor. Trigger >= 10 us; echo = cm x 58 us.",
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

export const SERVO_MIN_PULSE_US = 544;
export const SERVO_MAX_PULSE_US = 2400;

/** Maps a servo PWM pulse width (microseconds) to the horn angle in degrees. */
export function servoAngle(pulseUs: number): number {
  if (!Number.isFinite(pulseUs)) return 0;
  const t = (pulseUs - SERVO_MIN_PULSE_US) / (SERVO_MAX_PULSE_US - SERVO_MIN_PULSE_US);
  return Math.min(180, Math.max(0, t * 180));
}

/** Seven-segment element pin order; bit i of a segment bitmask belongs to pin i. */
export const SEGMENT_PINS = ["A", "B", "C", "D", "E", "F", "G", "DP"] as const;

/**
 * Bitmask of lit segments from per-segment drive levels (0-1, or null when unwired).
 * A common-cathode segment lights on HIGH; a common-anode segment lights on LOW.
 */
export function sevenSegmentMask(levels: readonly (number | null)[], commonAnode: boolean): number {
  let mask = 0;
  for (let i = 0; i < SEGMENT_PINS.length; i++) {
    const level = levels[i];
    if (level === null || level === undefined) continue;
    if (commonAnode ? level < 0.5 : level >= 0.5) mask |= 1 << i;
  }
  return mask;
}

/** Converts a `sevenSegmentMask` bitmask to the `values` array of `wokwi-7segment`. */
export function sevenSegmentValues(mask: number): number[] {
  return Array.from({ length: SEGMENT_PINS.length }, (_, i) => (mask >> i) & 1);
}

export const HC_SR04_MIN_DISTANCE_CM = 2;
export const HC_SR04_MAX_DISTANCE_CM = 400;
export const HC_SR04_US_PER_CM = 58;
export const HC_SR04_MIN_TRIGGER_US = 10;
/** Simulated module delay from the end of TRIG to ECHO rising (lets pulseIn() see a fresh pulse). */
export const HC_SR04_ECHO_DELAY_US = 200;

export function clampHcSr04Distance(distanceCm: number): number {
  if (!Number.isFinite(distanceCm)) return HC_SR04_MIN_DISTANCE_CM;
  return Math.min(HC_SR04_MAX_DISTANCE_CM, Math.max(HC_SR04_MIN_DISTANCE_CM, distanceCm));
}

/** Echo pulse high time in CPU cycles for a distance in centimetres. */
export function hcSr04EchoCycles(distanceCm: number, clockHz: number): number {
  const cm = clampHcSr04Distance(distanceCm);
  return Math.round((cm * HC_SR04_US_PER_CM * clockHz) / 1_000_000);
}
