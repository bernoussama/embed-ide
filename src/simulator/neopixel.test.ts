import { describe, expect, it } from "vite-plus/test";
import { NeoPixelDecoder, WS2812_RESET_US } from "./neopixel.ts";

// 16 MHz CPU cycles: ~0.4 µs / ~0.8 µs high times in a 1.25 µs bit period.
const BIT_PERIOD = 20;
const T0H = 6;
const T1H = 13;
const RESET = WS2812_RESET_US * 16;

type Rgb = [r: number, g: number, b: number];

/** Feeds RGB pixels as a WS2812B GRB bitstream of pin edges. Returns the last fall time. */
function driveFrame(
  decoder: NeoPixelDecoder,
  pixels: readonly Rgb[],
  startCycle: number,
): { nextRise: number; lastFall: number } {
  let cycle = startCycle;
  let lastFall = startCycle;
  for (const [r, g, b] of pixels) {
    for (const byte of [g, r, b]) {
      for (let bit = 7; bit >= 0; bit--) {
        const one = ((byte >> bit) & 1) === 1;
        decoder.set(true, cycle);
        const fall = cycle + (one ? T1H : T0H);
        decoder.set(false, fall);
        lastFall = fall;
        cycle += BIT_PERIOD;
      }
    }
  }
  return { nextRise: cycle, lastFall };
}

describe("NeoPixelDecoder", () => {
  it("decodes GRB bits into RGB pixels and latches after 50 µs low", () => {
    const decoder = new NeoPixelDecoder(2);
    const { lastFall } = driveFrame(
      decoder,
      [
        [0x12, 0x34, 0x56],
        [0xff, 0x00, 0x80],
      ],
      0,
    );

    expect(decoder.takeFrame()).toBeNull();
    expect(decoder.latchIfDue(lastFall + RESET - 1)).toBe(false);
    expect(decoder.takeFrame()).toBeNull();

    expect(decoder.latchIfDue(lastFall + RESET)).toBe(true);
    expect([...decoder.takeFrame()!]).toEqual([0x12, 0x34, 0x56, 0xff, 0x00, 0x80]);
    expect(decoder.takeFrame()).toBeNull();
  });

  it("latches the previous frame when the next frame starts after a 50 µs low", () => {
    const early = new NeoPixelDecoder(1);
    const firstEarly = driveFrame(early, [[10, 20, 30]], 0);
    // A low shorter than reset does not latch.
    expect(early.set(true, firstEarly.lastFall + RESET - 1)).toBe(false);
    expect(early.takeFrame()).toBeNull();

    const decoder = new NeoPixelDecoder(1);
    const first = driveFrame(decoder, [[10, 20, 30]], 0);
    expect(decoder.set(true, first.lastFall + RESET)).toBe(true);
    expect([...decoder.takeFrame()!]).toEqual([10, 20, 30]);
  });

  it("ignores partial pixels, extra pixels, and keeps colors not resent in the next frame", () => {
    const decoder = new NeoPixelDecoder(3);
    const first = driveFrame(
      decoder,
      [
        [255, 0, 0],
        [0, 255, 0],
      ],
      0,
    );
    expect(decoder.latchIfDue(first.lastFall + RESET)).toBe(true);
    expect([...decoder.takeFrame()!]).toEqual([255, 0, 0, 0, 255, 0, 0, 0, 0]);

    // Only pixel 0 is resent; pixels 1 and 2 keep their previous colors.
    const second = driveFrame(decoder, [[0, 0, 255]], first.lastFall + RESET + 4);
    expect(decoder.latchIfDue(second.lastFall + RESET)).toBe(true);
    expect([...decoder.takeFrame()!]).toEqual([0, 0, 255, 0, 255, 0, 0, 0, 0]);

    // Pixels beyond the strip's count are ignored.
    const third = driveFrame(
      decoder,
      [
        [1, 2, 3],
        [4, 5, 6],
        [7, 8, 9],
        [99, 99, 99],
      ],
      second.lastFall + RESET + 4,
    );
    expect(decoder.latchIfDue(third.lastFall + RESET)).toBe(true);
    expect([...decoder.takeFrame()!]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("does not latch a partial pixel", () => {
    const decoder = new NeoPixelDecoder(1);
    let cycle = 0;
    // 12 bits is half a pixel.
    for (let bit = 0; bit < 12; bit++) {
      decoder.set(true, cycle);
      decoder.set(false, cycle + T0H);
      cycle += BIT_PERIOD;
    }
    const lastFall = cycle - (BIT_PERIOD - T0H);
    expect(decoder.latchIfDue(lastFall + RESET)).toBe(false);
    expect(decoder.takeFrame()).toBeNull();
  });

  it("coalesces frames latched before the UI reads them", () => {
    const decoder = new NeoPixelDecoder(1);
    const first = driveFrame(decoder, [[1, 2, 3]], 0);
    expect(decoder.latchIfDue(first.lastFall + RESET)).toBe(true);
    const second = driveFrame(decoder, [[4, 5, 6]], first.lastFall + RESET + 10);
    expect(decoder.latchIfDue(second.lastFall + RESET)).toBe(true);
    expect([...decoder.takeFrame()!]).toEqual([4, 5, 6]);
  });
});
