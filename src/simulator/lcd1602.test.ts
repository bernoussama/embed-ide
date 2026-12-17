import { describe, expect, it } from "vite-plus/test";
import { Lcd1602 } from "./lcd1602.ts";

/** Mirrors one LiquidCrystal_I2C write4bits: set pins with EN low, pulse EN high then low. */
function write4bits(lcd: Lcd1602, value: number, rs: boolean, backlight = true): void {
  const base = (value & 0xf0) | (rs ? 0x01 : 0x00) | (backlight ? 0x08 : 0x00);
  lcd.writeByte(base);
  lcd.writeByte(base | 0x04);
  lcd.writeByte(base & ~0x04);
}

function send(lcd: Lcd1602, value: number, rs: boolean): void {
  write4bits(lcd, value & 0xf0, rs);
  write4bits(lcd, (value << 4) & 0xf0, rs);
}

function command(lcd: Lcd1602, value: number): void {
  send(lcd, value, false);
}

function text(lcd: Lcd1602, value: string): void {
  for (const char of value) send(lcd, char.charCodeAt(0), true);
}

function row(chars: Uint8Array, index: 0 | 1): string {
  return String.fromCharCode(...chars.slice(index * 16, index * 16 + 16)).trimEnd();
}

describe("HD44780 over PCF8574", () => {
  it("initializes from the LiquidCrystal_I2C nibble sequence and renders both rows", () => {
    const lcd = new Lcd1602("lcd1", 0x27);
    // LiquidCrystal_I2C::init(): three 0x30 nibbles and a 0x20 nibble, then commands.
    write4bits(lcd, 0x30, false);
    write4bits(lcd, 0x30, false);
    write4bits(lcd, 0x30, false);
    write4bits(lcd, 0x20, false);
    command(lcd, 0x28); // 4-bit, 2 lines, 5x8 font
    command(lcd, 0x0c); // display on, cursor off, blink off
    command(lcd, 0x06); // increment, no shift
    command(lcd, 0x01); // clear
    command(lcd, 0x02); // home
    lcd.writeByte(0x08); // backlight

    command(lcd, 0x80); // DDRAM 0
    text(lcd, "Hello, I2C LCD!");
    command(lcd, 0xc2); // row 1, column 2 (0x40 + 2)
    text(lcd, "World");

    const state = lcd.snapshot();
    expect(row(state.characters, 0)).toBe("Hello, I2C LCD!");
    expect(row(state.characters, 1)).toBe("  World");
    expect(state.cursorX).toBe(7);
    expect(state.cursorY).toBe(1);
    expect(state.displayOn).toBe(true);
    expect(state.cursor).toBe(false);
    expect(state.blink).toBe(false);
    expect(state.backlight).toBe(true);
  });

  it("handles display control, cursor/blink, clear and backlight", () => {
    const lcd = new Lcd1602("lcd1", 0x27);
    command(lcd, 0x0f); // display on, cursor on, blink on
    command(lcd, 0x80);
    text(lcd, "AB");
    let state = lcd.snapshot();
    expect(state.cursor).toBe(true);
    expect(state.blink).toBe(true);
    expect(state.cursorX).toBe(2);
    expect(state.cursorY).toBe(0);

    command(lcd, 0x01); // clear
    state = lcd.snapshot();
    expect(row(state.characters, 0)).toBe("");
    expect(row(state.characters, 1)).toBe("");
    expect(state.cursorX).toBe(0);
    expect(state.cursorY).toBe(0);

    command(lcd, 0x08); // display off
    lcd.writeByte(0x00); // backlight off
    state = lcd.snapshot();
    expect(state.displayOn).toBe(false);
    expect(state.backlight).toBe(false);
  });

  it("supports cursor moves and only flags state changes as dirty", () => {
    const lcd = new Lcd1602("lcd1", 0x27);
    expect(lcd.consumeDirty()).toBe(true);
    expect(lcd.consumeDirty()).toBe(false);

    command(lcd, 0x0c);
    expect(lcd.consumeDirty()).toBe(true);
    command(lcd, 0x0c); // same display control
    expect(lcd.consumeDirty()).toBe(false);

    command(lcd, 0x85); // DDRAM 5
    expect(lcd.consumeDirty()).toBe(true);
    command(lcd, 0x10); // cursor left
    expect(lcd.snapshot().cursorX).toBe(4);
    // Off-screen cursor still reports -1/-1.
    command(lcd, 0xd0); // row 1, column 0x10 (off-screen)
    expect(lcd.snapshot().cursorX).toBe(-1);
    expect(lcd.snapshot().cursorY).toBe(-1);
  });
});
