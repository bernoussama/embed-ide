import type { TWIEventHandler } from "avr8js";

/** A device on the simulated I2C bus. `writeByte` returns true for ACK, false for NACK. */
export interface I2CDevice {
  /** 7-bit I2C address. */
  readonly address: number;
  /** A START condition addressed this device; `write` is false for a read transfer. */
  onStart?(write: boolean): void;
  writeByte(value: number): boolean;
  readByte?(): number;
  onStop?(): void;
}

/** Completion callbacks of avr8js's AVRTWI (kept narrow so the bus can be unit-tested). */
export interface TWICompleter {
  completeStart(): void;
  completeStop(): void;
  completeConnect(ack: boolean): void;
  completeWrite(ack: boolean): void;
  completeRead(value: number): void;
}

/** Routes AVRTWI master transactions to devices by 7-bit address. */
export class I2CBus implements TWIEventHandler {
  private devices = new Map<number, I2CDevice>();
  private active: I2CDevice | null = null;
  private reading = false;

  constructor(private readonly twi: TWICompleter) {}

  setDevices(devices: readonly I2CDevice[]): void {
    this.devices = new Map(devices.map((device) => [device.address & 0x7f, device]));
    this.active = null;
    this.reading = false;
  }

  start(): void {
    this.active = null;
    this.reading = false;
    this.twi.completeStart();
  }

  stop(): void {
    this.active?.onStop?.();
    this.active = null;
    this.reading = false;
    this.twi.completeStop();
  }

  connectToSlave(addr: number, write: boolean): void {
    this.active = this.devices.get(addr & 0x7f) ?? null;
    this.reading = !write;
    this.active?.onStart?.(write);
    this.twi.completeConnect(this.active !== null);
  }

  writeByte(value: number): void {
    const ack = this.active ? this.active.writeByte(value) : false;
    this.twi.completeWrite(ack);
  }

  readByte(): void {
    const value =
      this.active && this.reading && this.active.readByte ? this.active.readByte() : 0xff;
    this.twi.completeRead(value);
  }
}

/** Parses a diagram `address` attribute ("0x27", "39"); falls back to the device default. */
export function parseI2CAddress(value: string | undefined, fallback: number): number {
  const text = value?.trim();
  if (!text) return fallback;
  const parsed = /^0x[0-9a-f]+$/i.test(text)
    ? Number.parseInt(text, 16)
    : /^\d+$/.test(text)
      ? Number(text)
      : Number.NaN;
  return Number.isInteger(parsed) && parsed >= 0x08 && parsed <= 0x77 ? parsed : fallback;
}
