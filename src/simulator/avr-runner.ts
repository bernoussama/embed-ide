import {
  AVRADC,
  AVRIOPort,
  AVRTimer,
  AVRTWI,
  AVRUSART,
  CPU,
  PinState,
  adcConfig,
  avrInstruction,
  portBConfig,
  portCConfig,
  portDConfig,
  timer0Config,
  timer1Config,
  timer2Config,
  twiConfig,
  usart0Config,
} from "avr8js";
import { I2CBus } from "./i2c.ts";
import { ANALOG_PIN_BASE, PIN_COUNT, PinLevel } from "./pins.ts";

export const CLOCK_HZ = 16_000_000;
const CYCLES_PER_MS = CLOCK_HZ / 1000;
/** ATmega328P flash: 32 KB = 16K words. */
const FLASH_BYTES = 0x8000;
/** If real time gets this far ahead of the simulation, drop the backlog instead of spiraling. */
const MAX_LAG_CYCLES = 100 * CYCLES_PER_MS;
/** Instructions executed between wall-clock checks inside a time slice. */
const CLOCK_CHECK_INTERVAL = 20_000;

interface PinSite {
  port: AVRIOPort;
  bit: number;
}

interface ScheduledEvent {
  cycle: number;
  run: () => void;
}

/**
 * ATmega328P (Arduino Uno / Nano) running a flash image. No DOM or worker APIs, so it runs in
 * Node tests and inside the simulator worker. Pins use Arduino numbering (see pins.ts).
 */
export class AvrRunner {
  readonly cpu: CPU;
  private readonly portB: AVRIOPort;
  private readonly portC: AVRIOPort;
  private readonly portD: AVRIOPort;
  private readonly adc: AVRADC;
  private readonly usart: AVRUSART;
  /** I2C bus attached to the hardware TWI peripheral; displays register here. */
  readonly i2c: I2CBus;
  private readonly sites: PinSite[];
  private readonly levels = new Uint8Array(PIN_COUNT);
  private readonly pinListeners = new Set<(changed: readonly number[]) => void>();
  private readonly scheduled: ScheduledEvent[] = [];
  private nextScheduledCycle = Infinity;

  /** Called after any pin level changes (output, direction, or pull-up). Batch before forwarding. */
  onPinsChanged: (() => void) | null = null;
  /** Called with each byte the sketch writes to Serial. */
  onSerialTx: ((byte: number) => void) | null = null;

  /** Bytes waiting for the UART, which accepts one per character time. */
  private rxQueue: number[] = [];
  private anchorMs: number | null = null;
  private anchorCycles = 0;

  constructor(flash: Uint8Array) {
    if (flash.length > FLASH_BYTES)
      throw new Error(`Program is ${flash.length} bytes; ATmega328P flash is ${FLASH_BYTES}.`);
    const program = new Uint16Array(FLASH_BYTES / 2);
    new Uint8Array(program.buffer).set(flash);
    this.cpu = new CPU(program);
    new AVRTimer(this.cpu, timer0Config);
    new AVRTimer(this.cpu, timer1Config);
    new AVRTimer(this.cpu, timer2Config);
    this.portB = new AVRIOPort(this.cpu, portBConfig);
    this.portC = new AVRIOPort(this.cpu, portCConfig);
    this.portD = new AVRIOPort(this.cpu, portDConfig);
    this.adc = new AVRADC(this.cpu, adcConfig);
    this.usart = new AVRUSART(this.cpu, usart0Config, CLOCK_HZ);
    const twi = new AVRTWI(this.cpu, twiConfig, CLOCK_HZ);
    this.i2c = new I2CBus(twi);
    twi.eventHandler = this.i2c;

    this.sites = Array.from({ length: PIN_COUNT }, (_, pin): PinSite => {
      if (pin < 8) return { port: this.portD, bit: pin };
      if (pin < ANALOG_PIN_BASE) return { port: this.portB, bit: pin - 8 };
      return { port: this.portC, bit: pin - ANALOG_PIN_BASE };
    });
    this.levels.fill(PinState.Input);
    for (const port of [this.portB, this.portC, this.portD]) {
      const pins = this.sites.flatMap((site, pin) => (site.port === port ? [pin] : []));
      port.addListener(() => this.refreshPins(pins));
    }
    this.usart.onByteTransmit = (byte) => this.onSerialTx?.(byte);
    this.usart.onRxComplete = () => this.pumpRx();
  }

  get cycles(): number {
    return this.cpu.cycles;
  }

  /** Simulated seconds since reset. */
  get simSeconds(): number {
    return this.cpu.cycles / CLOCK_HZ;
  }

  /** Current level of each pin (PinLevel values). The array is reused; copy it to keep a snapshot. */
  get pinLevels(): Readonly<Uint8Array> {
    return this.levels;
  }

  /** Drives an input pin from outside the chip (button, external signal). */
  setPin(pin: number, high: boolean): void {
    const site = this.sites[pin];
    if (!site) throw new RangeError(`No such pin: ${pin}`);
    site.port.setPin(site.bit, high);
  }

  /** True when an output pin is currently driving high (or an input has its pull-up on). */
  pinHigh(pin: number): boolean {
    return this.levels[pin] === PinLevel.High || this.levels[pin] === PinLevel.InputPullUp;
  }

  /** Listens for changes to any pin level. Returns an unsubscribe function. */
  addPinListener(listener: (changed: readonly number[]) => void): () => void {
    this.pinListeners.add(listener);
    return () => this.pinListeners.delete(listener);
  }

  /** Runs `run` once `cycles` is reached during execution (or immediately if already past). */
  scheduleAt(cycle: number, run: () => void): void {
    if (cycle <= this.cpu.cycles) {
      run();
      return;
    }
    let index = this.scheduled.length;
    while (index > 0 && this.scheduled[index - 1]!.cycle > cycle) index--;
    this.scheduled.splice(index, 0, { cycle, run });
    if (cycle < this.nextScheduledCycle) this.nextScheduledCycle = cycle;
  }

  /** Sets the voltage (0-5 V) seen by analogRead on an analog pin (14-19). */
  setAnalog(pin: number, volts: number): void {
    const channel = pin - ANALOG_PIN_BASE;
    if (channel < 0 || channel >= PIN_COUNT - ANALOG_PIN_BASE)
      throw new RangeError(`Not an analog pin: ${pin}`);
    this.adc.channelValues[channel] = Math.min(5, Math.max(0, volts));
  }

  /** Sends bytes to the sketch's UART at the configured baud rate. Dropped if the sketch has not enabled Serial. */
  serialRx(bytes: Uint8Array): void {
    this.rxQueue.push(...bytes);
    this.pumpRx();
  }

  /** Executes at least `cycles` CPU cycles as fast as possible. */
  runCycles(cycles: number): void {
    const target = this.cpu.cycles + cycles;
    if (this.pinListeners.size === 0 && this.scheduled.length === 0) {
      while (this.cpu.cycles < target) {
        avrInstruction(this.cpu);
        this.cpu.tick();
      }
      return;
    }
    while (this.cpu.cycles < target) this.step();
  }

  /**
   * Advances the simulation to match wall-clock time (16 MHz), spending at most `budgetMs` of real
   * time. Call repeatedly. Returns false if it fell behind and had to drop time.
   */
  advance(budgetMs: number): boolean {
    const start = performance.now();
    if (this.anchorMs === null) {
      this.anchorMs = start;
      this.anchorCycles = this.cpu.cycles;
    }
    const target = this.anchorCycles + (start - this.anchorMs) * CYCLES_PER_MS;
    const deadline = start + budgetMs;
    let sinceCheck = 0;
    const hasListeners = this.pinListeners.size > 0 || this.scheduled.length > 0;
    while (this.cpu.cycles < target) {
      if (hasListeners) {
        this.step();
      } else {
        avrInstruction(this.cpu);
        this.cpu.tick();
      }
      if (++sinceCheck >= CLOCK_CHECK_INTERVAL) {
        sinceCheck = 0;
        if (performance.now() >= deadline) break;
      }
    }
    if (target - this.cpu.cycles > MAX_LAG_CYCLES) {
      this.anchorMs = performance.now();
      this.anchorCycles = this.cpu.cycles;
      return false;
    }
    return true;
  }

  /** Forget the wall-clock anchor so the next `advance` resumes from "now" (use after pausing). */
  resync(): void {
    this.anchorMs = null;
  }

  private pumpRx(): void {
    const next = this.rxQueue[0];
    if (next === undefined || this.usart.rxBusy) return;
    if (!this.usart.rxEnable) this.rxQueue = [];
    else if (this.usart.writeByte(next)) this.rxQueue.shift();
  }

  private step(): void {
    avrInstruction(this.cpu);
    this.cpu.tick();
    if (this.cpu.cycles >= this.nextScheduledCycle) this.runScheduled();
  }

  private runScheduled(): void {
    while (this.scheduled.length > 0 && this.scheduled[0]!.cycle <= this.cpu.cycles) {
      this.scheduled.shift()!.run();
    }
    this.nextScheduledCycle = this.scheduled[0]?.cycle ?? Infinity;
  }

  private refreshPins(pins: readonly number[]): void {
    const changed: number[] = [];
    for (const pin of pins) {
      const site = this.sites[pin];
      if (!site) continue;
      const level = site.port.pinState(site.bit);
      if (level !== this.levels[pin]) {
        this.levels[pin] = level;
        changed.push(pin);
      }
    }
    if (changed.length === 0) return;
    this.onPinsChanged?.();
    for (const listener of this.pinListeners) listener(changed);
  }
}
