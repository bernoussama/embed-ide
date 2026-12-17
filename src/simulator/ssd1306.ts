import type { Ssd1306State } from "./display-state.ts";
import type { I2CDevice } from "./i2c.ts";

const WIDTH = 128;
const PAGES = 8;

/** Addressing mode set by command 0x20. */
type AddressMode = 0 | 1 | 2;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Command argument byte count (0 for single-byte commands). */
function commandArgCount(opcode: number): number {
  switch (opcode) {
    case 0x20:
    case 0x81:
    case 0x8d:
    case 0xa8:
    case 0xd3:
    case 0xd5:
    case 0xd9:
    case 0xda:
    case 0xdb:
      return 1;
    case 0x21:
    case 0x22:
      return 2;
    default:
      return 0;
  }
}

/**
 * SSD1306 128x64 monochrome OLED controller: decodes I2C control bytes, commands and
 * GDDRAM writes (page, horizontal and vertical addressing) for Adafruit_SSD1306.
 */
export class Ssd1306 implements I2CDevice {
  readonly kind = "ssd1306" as const;
  readonly address: number;
  readonly partId: string;

  private readonly ram = new Uint8Array(WIDTH * PAGES);
  private addressMode: AddressMode = 2;
  private col = 0;
  private page = 0;
  private colStart = 0;
  private colEnd = WIDTH - 1;
  private pageStart = 0;
  private pageEnd = PAGES - 1;

  private displayOn = false;
  private invert = false;
  private entireOn = false;
  private dirty = true;

  /** I2C framing: each START expects a control byte, then command/data bytes for the rest of the transfer. */
  private awaitingControl = true;
  private dataMode = false;
  private continuation = false;

  /** Multi-byte command decoder state. */
  private pendingOpcode: number | null = null;
  private pendingCount = 0;
  private pendingArgs: number[] = [];

  constructor(partId: string, address: number) {
    this.partId = partId;
    this.address = address;
  }

  onStart(): void {
    this.awaitingControl = true;
    this.dataMode = false;
    this.continuation = false;
  }

  onStop(): void {
    this.awaitingControl = true;
    this.continuation = false;
  }

  writeByte(value: number): boolean {
    const byte = value & 0xff;
    if (this.awaitingControl) {
      this.continuation = (byte & 0x80) !== 0;
      this.dataMode = (byte & 0x40) !== 0;
      this.awaitingControl = false;
      return true;
    }
    if (this.dataMode) this.writeData(byte);
    else this.writeCommandByte(byte);
    if (this.continuation) this.awaitingControl = true;
    return true;
  }

  consumeDirty(): boolean {
    const dirty = this.dirty;
    this.dirty = false;
    return dirty;
  }

  snapshot(): Ssd1306State {
    return {
      kind: "ssd1306",
      partId: this.partId,
      ram: this.ram.slice(),
      displayOn: this.displayOn,
      invert: this.invert,
      entireOn: this.entireOn,
    };
  }

  private writeData(byte: number): void {
    if (this.col >= 0 && this.col < WIDTH && this.page >= 0 && this.page < PAGES) {
      const index = this.page * WIDTH + this.col;
      if (this.ram[index] !== byte) {
        this.ram[index] = byte;
        this.dirty = true;
      }
    }
    this.advance();
  }

  private advance(): void {
    if (this.addressMode === 2) {
      this.col = (this.col + 1) % WIDTH;
      return;
    }
    if (this.addressMode === 0) {
      // Horizontal: columns advance, then pages, wrapping inside the address window.
      this.col += 1;
      if (this.col > this.colEnd) {
        this.col = this.colStart;
        this.page += 1;
        if (this.page > this.pageEnd) this.page = this.pageStart;
      }
      return;
    }
    // Vertical: pages advance, then columns, wrapping inside the address window.
    this.page += 1;
    if (this.page > this.pageEnd) {
      this.page = this.pageStart;
      this.col += 1;
      if (this.col > this.colEnd) this.col = this.colStart;
    }
  }

  private writeCommandByte(byte: number): void {
    if (this.pendingOpcode !== null) {
      this.pendingArgs.push(byte);
      if (this.pendingArgs.length >= this.pendingCount) {
        const opcode = this.pendingOpcode;
        const args = this.pendingArgs;
        this.pendingOpcode = null;
        this.pendingArgs = [];
        this.applyCommand(opcode, args);
      }
      return;
    }
    const count = commandArgCount(byte);
    if (count > 0) {
      this.pendingOpcode = byte;
      this.pendingCount = count;
      this.pendingArgs = [];
      return;
    }
    this.applyCommand(byte, []);
  }

  private applyCommand(opcode: number, args: number[]): void {
    switch (opcode) {
      case 0x20:
        if (args[0] !== undefined && args[0] <= 2) this.addressMode = args[0] as AddressMode;
        return;
      case 0x21: {
        const a = clamp(args[0] ?? 0, 0, WIDTH - 1);
        const b = clamp(args[1] ?? WIDTH - 1, 0, WIDTH - 1);
        this.colStart = Math.min(a, b);
        this.colEnd = Math.max(a, b);
        this.col = this.colStart;
        return;
      }
      case 0x22: {
        const a = clamp(args[0] ?? 0, 0, PAGES - 1);
        const b = clamp(args[1] ?? PAGES - 1, 0, PAGES - 1);
        this.pageStart = Math.min(a, b);
        this.pageEnd = Math.max(a, b);
        this.page = this.pageStart;
        return;
      }
      case 0xae:
        this.setFlag("displayOn", false);
        return;
      case 0xaf:
        this.setFlag("displayOn", true);
        return;
      case 0xa6:
        this.setFlag("invert", false);
        return;
      case 0xa7:
        this.setFlag("invert", true);
        return;
      case 0xa4:
        this.setFlag("entireOn", false);
        return;
      case 0xa5:
        this.setFlag("entireOn", true);
        return;
      default:
        break;
    }
    if (opcode <= 0x0f) {
      if (this.addressMode === 2) this.col = (this.col & 0xf0) | (opcode & 0x0f);
    } else if (opcode >= 0x10 && opcode <= 0x1f) {
      if (this.addressMode === 2) this.col = (this.col & 0x0f) | ((opcode & 0x07) << 4);
    } else if (opcode >= 0xb0 && opcode <= 0xb7) {
      if (this.addressMode === 2) this.page = opcode & 0x07;
    }
    // Contrast, clock, multiplex, start line, segment/COM remap and scroll commands don't
    // change the rendered framebuffer in this simulator.
  }

  private setFlag(key: "displayOn" | "invert" | "entireOn", value: boolean): void {
    if (this[key] === value) return;
    this[key] = value;
    this.dirty = true;
  }
}
