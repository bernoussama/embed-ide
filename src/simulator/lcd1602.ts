import type { Lcd1602State } from "./display-state.ts";
import type { I2CDevice } from "./i2c.ts";

const COLS = 16;
const ROWS = 2;

// PCF8574 backpack wiring used by LiquidCrystal_I2C:
// P0=RS, P1=RW, P2=EN, P3=backlight, P4-P7=D4-D7.
const RS = 0x01;
const RW = 0x02;
const EN = 0x04;
const BACKLIGHT = 0x08;

interface CursorPos {
  x: number;
  y: number;
}

/** Visible 16x2 character cell for an HD44780 DDRAM address, or null when off-screen. */
function visiblePos(address: number): CursorPos | null {
  if (address < COLS) return { x: address, y: 0 };
  if (address >= 0x40 && address < 0x40 + COLS) return { x: address - 0x40, y: 1 };
  return null;
}

function samePos(a: CursorPos | null, b: CursorPos | null): boolean {
  return a?.x === b?.x && a?.y === b?.y;
}

/**
 * HD44780 16x2 character LCD behind a PCF8574 I2C backpack, in 4-bit mode.
 * Decodes the expander bytes written by LiquidCrystal_I2C (EN pulses latch each nibble).
 */
export class Lcd1602 implements I2CDevice {
  readonly kind = "lcd1602" as const;
  readonly address: number;
  readonly partId: string;

  private pins = 0;
  private highNibblePending = false;
  private highNibble = 0;
  private highRs = false;

  /** DDRAM (80 meaningful 6-bit addresses: 0x00-0x27 and 0x40-0x67), filled with spaces. */
  private readonly ddram = new Uint8Array(128).fill(0x20);
  private cursorAddress = 0;
  private cgramMode = false;
  private increment = true;
  private displayOn = false;
  private cursorOn = false;
  private blinkOn = false;
  private backlight = false;
  private dirty = true;

  constructor(partId: string, address: number) {
    this.partId = partId;
    this.address = address;
  }

  writeByte(value: number): boolean {
    const prev = this.pins;
    const next = value & 0xff;
    this.pins = next;

    const backlight = (next & BACKLIGHT) !== 0;
    if (backlight !== this.backlight) {
      this.backlight = backlight;
      this.dirty = true;
    }

    // HD44780 latches D4-D7 on the falling edge of E.
    if ((prev & EN) !== 0 && (next & EN) === 0) {
      const rs = (next & RS) !== 0;
      const rw = (next & RW) !== 0;
      if (!rw) this.latchNibble((next >> 4) & 0x0f, rs);
    }
    return true;
  }

  consumeDirty(): boolean {
    const dirty = this.dirty;
    this.dirty = false;
    return dirty;
  }

  snapshot(): Lcd1602State {
    const characters = new Uint8Array(COLS * ROWS);
    for (let i = 0; i < COLS; i++) {
      characters[i] = this.ddram[i] ?? 0x20;
      characters[COLS + i] = this.ddram[0x40 + i] ?? 0x20;
    }
    const pos = visiblePos(this.cursorAddress);
    return {
      kind: "lcd1602",
      partId: this.partId,
      characters,
      cursorX: pos?.x ?? -1,
      cursorY: pos?.y ?? -1,
      cursor: this.cursorOn,
      blink: this.blinkOn,
      backlight: this.backlight,
      displayOn: this.displayOn,
    };
  }

  private latchNibble(nibble: number, rs: boolean): void {
    if (!this.highNibblePending) {
      this.highNibble = nibble;
      this.highRs = rs;
      this.highNibblePending = true;
      return;
    }
    this.highNibblePending = false;
    const value = ((this.highNibble & 0x0f) << 4) | (nibble & 0x0f);
    const data = this.highRs && rs;
    if (data) this.writeData(value);
    else this.writeCommand(value);
  }

  private writeData(value: number): void {
    if (this.cgramMode) return;
    const pos = visiblePos(this.cursorAddress);
    if (pos && this.ddram[this.cursorAddress] !== value) {
      this.ddram[this.cursorAddress] = value;
      this.dirty = true;
    }
    this.stepCursor(this.increment ? 1 : -1);
  }

  private writeCommand(command: number): void {
    if (command === 0x01) {
      this.clearDisplay();
      return;
    }
    if (command === 0x02) {
      this.setCursorAddress(0);
      this.cgramMode = false;
      return;
    }
    if (command >= 0x04 && command <= 0x07) {
      this.increment = (command & 0x02) !== 0;
      return;
    }
    if (command >= 0x08 && command <= 0x0f) {
      const displayOn = (command & 0x04) !== 0;
      const cursorOn = (command & 0x02) !== 0;
      const blinkOn = (command & 0x01) !== 0;
      if (
        displayOn !== this.displayOn ||
        cursorOn !== this.cursorOn ||
        blinkOn !== this.blinkOn
      ) {
        this.displayOn = displayOn;
        this.cursorOn = cursorOn;
        this.blinkOn = blinkOn;
        this.dirty = true;
      }
      return;
    }
    if (command >= 0x10 && command <= 0x1f) {
      // Cursor move (S/C=0). Display shift (S/C=1) isn't modelled.
      if ((command & 0x08) === 0) this.stepCursor((command & 0x04) !== 0 ? 1 : -1);
      return;
    }
    if (command >= 0x20 && command <= 0x3f) return; // function set (always 4-bit, 16x2 here)
    if (command >= 0x40 && command <= 0x7f) {
      this.cgramMode = true;
      return;
    }
    if (command >= 0x80) {
      this.cgramMode = false;
      this.setCursorAddress(command & 0x7f);
    }
  }

  private clearDisplay(): void {
    let changed = false;
    for (let row = 0; row < ROWS; row++) {
      const base = row === 0 ? 0 : 0x40;
      for (let col = 0; col < COLS; col++) {
        if (this.ddram[base + col] !== 0x20) {
          this.ddram.fill(0x20, base, base + 40);
          changed = true;
          break;
        }
      }
    }
    // Clear also resets entry mode to increment and returns the cursor home.
    this.increment = true;
    this.cgramMode = false;
    const before = visiblePos(this.cursorAddress);
    this.cursorAddress = 0;
    if (changed || !samePos(before, visiblePos(0))) this.dirty = true;
  }

  private setCursorAddress(address: number): void {
    const next = address & 0x7f;
    if (next === this.cursorAddress) return;
    const before = visiblePos(this.cursorAddress);
    this.cursorAddress = next;
    if (!samePos(before, visiblePos(next))) this.dirty = true;
  }

  private stepCursor(delta: 1 | -1): void {
    const a = this.cursorAddress;
    let next: number;
    if (delta > 0) {
      if (a < 0x28) next = a === 0x27 ? 0x40 : a + 1;
      else if (a >= 0x40 && a <= 0x67) next = a === 0x67 ? 0x00 : a + 1;
      else next = 0;
    } else {
      if (a > 0 && a < 0x28) next = a - 1;
      else if (a >= 0x40 && a <= 0x67) next = a === 0x40 ? 0x27 : a - 1;
      else next = 0x67;
    }
    this.setCursorAddress(next);
  }
}
