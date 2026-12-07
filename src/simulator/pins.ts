/** Arduino Uno/Nano pin numbering: D0-D13 are 0-13, A0-A5 are 14-19. */
export const PIN_COUNT = 20;
export const ANALOG_PIN_BASE = 14;

/** Pin level as reported to the UI. Matches avr8js PinState: 0 low, 1 high, 2 input, 3 input with pull-up. */
export const PinLevel = { Low: 0, High: 1, Input: 2, InputPullUp: 3 } as const;

/** True when the pin is currently driving or pulled to a logic high. */
export function isHigh(level: number): boolean {
  return level === PinLevel.High || level === PinLevel.InputPullUp;
}

/** "13" -> 13, "A0" -> 14, "A4.2" (Uno duplicate header) -> 18. Returns null for non-GPIO names. */
export function parsePinLabel(label: string): number | null {
  const analog = /^A([0-5])(?:\.\d+)?$/.exec(label);
  if (analog) return ANALOG_PIN_BASE + Number(analog[1]);
  const digital = /^(\d{1,2})$/.exec(label);
  if (digital) {
    const pin = Number(digital[1]);
    return pin <= 13 ? pin : null;
  }
  return null;
}

/** Board header pin name for an Arduino pin: 13 -> "13", 14 -> "A0". Inverse of parsePinLabel. */
export function pinLabel(pin: number): string {
  return pin >= ANALOG_PIN_BASE ? `A${pin - ANALOG_PIN_BASE}` : String(pin);
}

/** Name shown in the UI: 13 -> "D13", 14 -> "A0". */
export function pinDisplayName(pin: number): string {
  return pin >= ANALOG_PIN_BASE ? pinLabel(pin) : `D${pin}`;
}

/** Which Arduino pins a part pin may be wired to. */
export type PinClass = "digital" | "pwm" | "analog";

/** Uno pins with hardware PWM (analogWrite). */
const PWM_PINS = [3, 5, 6, 9, 10, 11];

/**
 * Arduino pins valid for a pin class, in header order. D0/D1 are left out of "digital" because
 * the simulator's Serial uses them.
 */
export function pinsForClass(pinClass: PinClass): number[] {
  if (pinClass === "pwm") return PWM_PINS;
  const analog = Array.from({ length: PIN_COUNT - ANALOG_PIN_BASE }, (_, i) => ANALOG_PIN_BASE + i);
  if (pinClass === "analog") return analog;
  return [...Array.from({ length: ANALOG_PIN_BASE - 2 }, (_, i) => i + 2), ...analog];
}
