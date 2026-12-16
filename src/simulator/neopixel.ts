import { CLOCK_HZ } from "./avr-runner.ts";

const CYCLES_PER_US = CLOCK_HZ / 1_000_000;

/** WS2812B '0' and '1' bit high times, in microseconds. */
export const WS2812_T0H_US = 0.4;
export const WS2812_T1H_US = 0.8;
/** A low for at least this long latches the received frame. */
export const WS2812_RESET_US = 50;

const BIT_THRESHOLD_CYCLES = ((WS2812_T0H_US + WS2812_T1H_US) / 2) * CYCLES_PER_US;
const RESET_CYCLES = WS2812_RESET_US * CYCLES_PER_US;

/**
 * Decodes a WS2812B bitstream from pin-change timestamps in CPU cycles. Each pixel is 24 bits in
 * GRB order (MSB first); a low period of 50 µs or more latches the frame.
 *
 * Latched pixels are RGB triples (0-255), `pixels * 3` bytes; `takeFrame` returns them once after a
 * latch. A frame that only updates some pixels keeps the previous colors of the rest, like a real
 * strip.
 */
export class NeoPixelDecoder {
  readonly pixels: number;
  private readonly latched: Uint8Array;
  private readonly pending: Uint8Array;
  private high = false;
  private riseCycle = 0;
  /** Start of the current low period, or null while high / already handled. */
  private lowSince: number | null;
  private pixelBits = 0;
  private pixelBitCount = 0;
  private pixelIndex = 0;
  private frameHasData = false;
  private dirty = false;

  constructor(pixels: number, startCycle = 0) {
    this.pixels = Math.max(1, Math.floor(pixels));
    this.latched = new Uint8Array(this.pixels * 3);
    this.pending = new Uint8Array(this.pixels * 3);
    this.lowSince = startCycle;
  }

  /** Records a pin level at `cycle`. Repeated levels are ignored. Returns true if this latched. */
  set(high: boolean, cycle: number): boolean {
    if (high === this.high) return false;
    this.high = high;
    if (high) {
      let latched = false;
      if (this.lowSince !== null && cycle - this.lowSince >= RESET_CYCLES) {
        latched = this.latch();
      }
      this.lowSince = null;
      this.riseCycle = cycle;
      return latched;
    }
    this.pushBit(cycle - this.riseCycle >= BIT_THRESHOLD_CYCLES);
    this.lowSince = cycle;
    return false;
  }

  /** Latches the frame once the line has been low for at least 50 µs. */
  latchIfDue(cycle: number): boolean {
    if (this.high || this.lowSince === null || cycle - this.lowSince < RESET_CYCLES) return false;
    this.lowSince = null;
    return this.latch();
  }

  /** Latest latched colors as RGB triples once after a latch, else null. */
  takeFrame(): Uint8Array | null {
    if (!this.dirty) return null;
    this.dirty = false;
    return this.latched.slice();
  }

  private pushBit(bit: boolean): void {
    this.pixelBits = ((this.pixelBits << 1) | (bit ? 1 : 0)) >>> 0;
    this.pixelBitCount++;
    if (this.pixelBitCount < 24) return;
    // GRB: green first, then red, then blue.
    const green = (this.pixelBits >>> 16) & 0xff;
    const red = (this.pixelBits >>> 8) & 0xff;
    const blue = this.pixelBits & 0xff;
    const pixel = this.pixelIndex++;
    if (pixel < this.pixels) {
      const offset = pixel * 3;
      this.pending[offset] = red;
      this.pending[offset + 1] = green;
      this.pending[offset + 2] = blue;
      this.frameHasData = true;
    }
    this.pixelBits = 0;
    this.pixelBitCount = 0;
  }

  private latch(): boolean {
    const hadData = this.frameHasData;
    this.frameHasData = false;
    this.pixelBits = 0;
    this.pixelBitCount = 0;
    this.pixelIndex = 0;
    if (!hadData) return false;
    this.latched.set(this.pending);
    this.dirty = true;
    return true;
  }
}
