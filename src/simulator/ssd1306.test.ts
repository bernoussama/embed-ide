import { describe, expect, it } from "vite-plus/test";
import { Ssd1306 } from "./ssd1306.ts";

function transaction(oled: Ssd1306, bytes: readonly number[]): void {
  oled.onStart?.();
  for (const byte of bytes) oled.writeByte(byte);
  oled.onStop?.();
}

function command(oled: Ssd1306, ...bytes: number[]): void {
  transaction(oled, [0x00, ...bytes]);
}

function data(oled: Ssd1306, ...bytes: number[]): void {
  transaction(oled, [0x40, ...bytes]);
}

describe("SSD1306", () => {
  it("handles Adafruit_SSD1306 init commands and horizontal GDDRAM writes", () => {
    const oled = new Ssd1306("oled1", 0x3c);
    command(oled, 0xae, 0x20, 0x00, 0xa1, 0xc8, 0xa6, 0x2e, 0xaf);
    expect(oled.snapshot().displayOn).toBe(true);
    expect(oled.snapshot().invert).toBe(false);

    // Adafruit_SSD1306::display(): column/page ranges then 0x40 + data chunks.
    command(oled, 0x21, 0x00, 0x7f);
    command(oled, 0x22, 0x00, 0x07);
    const bytes = Array.from({ length: 16 }, (_, i) => (i * 17) & 0xff);
    data(oled, ...bytes);
    const ram = oled.snapshot().ram;
    for (let i = 0; i < bytes.length; i++) expect(ram[i]).toBe(bytes[i]);
  });

  it("writes page addressing mode at the configured page and column", () => {
    const oled = new Ssd1306("oled1", 0x3c);
    command(oled, 0x20, 0x02); // page addressing
    command(oled, 0xb2); // page 2
    command(oled, 0x05); // lower column nibble 5
    command(oled, 0x11); // higher column nibble 1 -> column 0x15
    data(oled, 0xaa, 0xbb);
    let ram = oled.snapshot().ram;
    expect(ram[2 * 128 + 0x15]).toBe(0xaa);
    expect(ram[2 * 128 + 0x16]).toBe(0xbb);

    // Column pointer wraps at 127 and stays on the same page.
    command(oled, 0x0f);
    command(oled, 0x17); // column 127
    data(oled, 0x55, 0x66);
    ram = oled.snapshot().ram;
    expect(ram[2 * 128 + 127]).toBe(0x55);
    expect(ram[2 * 128 + 0]).toBe(0x66);
  });

  it("wraps GDDRAM writes inside the horizontal and vertical address windows", () => {
    const horizontal = new Ssd1306("h", 0x3c);
    command(horizontal, 0x20, 0x00);
    command(horizontal, 0x21, 0x02, 0x05);
    command(horizontal, 0x22, 0x01, 0x02);
    data(horizontal, 1, 2, 3, 4, 5, 6, 7, 8, 9);
    let ram = horizontal.snapshot().ram;
    // After eight bytes (two pages of four columns), the ninth wraps over the first cell.
    expect(Array.from(ram.slice(1 * 128 + 2, 1 * 128 + 6))).toEqual([9, 2, 3, 4]);
    expect(Array.from(ram.slice(2 * 128 + 2, 2 * 128 + 6))).toEqual([5, 6, 7, 8]);

    const vertical = new Ssd1306("v", 0x3c);
    command(vertical, 0x20, 0x01);
    command(vertical, 0x21, 0x03, 0x04);
    command(vertical, 0x22, 0x02, 0x03);
    data(vertical, 10, 20, 30, 40, 50);
    ram = vertical.snapshot().ram;
    // The fifth byte wraps in both directions and overwrites the first cell.
    expect(ram[2 * 128 + 3]).toBe(50);
    expect(ram[3 * 128 + 3]).toBe(20);
    expect(ram[2 * 128 + 4]).toBe(30);
    expect(ram[3 * 128 + 4]).toBe(40);
  });

  it("treats multi-byte command arguments as arguments, not opcodes", () => {
    const oled = new Ssd1306("oled1", 0x3c);
    command(oled, 0x81, 0xaf); // contrast argument 0xaf is not DISPLAYON
    expect(oled.snapshot().displayOn).toBe(false);
    command(oled, 0xa8, 0x3f);
    expect(oled.snapshot().displayOn).toBe(false);
    command(oled, 0xaf);
    expect(oled.snapshot().displayOn).toBe(true);
  });

  it("tracks display on/off, invert and entire-display-on flags", () => {
    const oled = new Ssd1306("oled1", 0x3c);
    command(oled, 0xaf);
    command(oled, 0xa7);
    expect(oled.snapshot()).toMatchObject({ displayOn: true, invert: true });
    command(oled, 0xa6);
    expect(oled.snapshot()).toMatchObject({ displayOn: true, invert: false });
    command(oled, 0xa5);
    expect(oled.snapshot()).toMatchObject({ entireOn: true, displayOn: true });
    command(oled, 0xa4);
    expect(oled.snapshot().entireOn).toBe(false);
    command(oled, 0xae);
    expect(oled.snapshot().displayOn).toBe(false);
  });

  it("supports control bytes with the Co continuation bit and reports changes", () => {
    const oled = new Ssd1306("oled1", 0x3c);
    expect(oled.consumeDirty()).toBe(true);
    expect(oled.consumeDirty()).toBe(false);

    oled.onStart?.();
    oled.writeByte(0x80); // Co=1, command single byte
    oled.writeByte(0xaf); // display on
    oled.writeByte(0x80); // next control byte
    oled.writeByte(0xae); // display off
    oled.onStop?.();
    expect(oled.snapshot().displayOn).toBe(false);
    expect(oled.consumeDirty()).toBe(true); // it changed on then off
    expect(oled.consumeDirty()).toBe(false);

    command(oled, 0x21, 0, 127);
    command(oled, 0x22, 0, 7);
    data(oled, 0x01);
    expect(oled.consumeDirty()).toBe(true);
    command(oled, 0x81, 0x0f); // contrast only, no visible change
    expect(oled.consumeDirty()).toBe(false);
  });
});
