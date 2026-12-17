/// <reference lib="webworker" />
import { AvrRunner, CLOCK_HZ } from "./avr-runner.ts";
import { createDisplayDevice, type DisplayDevice } from "./display-device.ts";
import type { DisplayConfig, DisplayState } from "./display-state.ts";
import { HcSr04 } from "./hc-sr04.ts";
import { NeoPixelDecoder } from "./neopixel.ts";
import { PinMeter } from "./pin-meter.ts";
import { PIN_COUNT, PinLevel } from "./pins.ts";
import type { FromWorker, HcSr04Config, NeopixelPartConfig, ToWorker } from "./protocol.ts";

const FRAME_MS = 16;
const STATS_MS = 250;
/** Real time spent simulating per loop turn; the rest of the turn yields to messages. */
const SLICE_BUDGET_MS = 10;

const post = (message: FromWorker, transfer: Transferable[] = []) =>
  self.postMessage(message, transfer);

let flash: Uint8Array | null = null;
let runner: AvrRunner | null = null;
let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;

// External inputs outlive a reset, like wires on a real board.
const inputPins = new Map<number, boolean>();
const inputAnalog = new Map<number, number>();
let sensorConfigs: readonly HcSr04Config[] = [];
let sensors: HcSr04[] = [];

let displayConfigs: DisplayConfig[] = [];
let displays = new Map<string, DisplayDevice>();
const neopixelConfig = new Map<string, NeopixelPartConfig>();
let neopixelDecoders: Array<{ partId: string; pin: number; decoder: NeoPixelDecoder }> = [];

function createNeopixelDecoders(startCycle: number): void {
  neopixelDecoders = [...neopixelConfig.values()].map((part) => ({
    partId: part.partId,
    pin: part.pin,
    decoder: new NeoPixelDecoder(part.pixels, startCycle),
  }));
}

let meter: PinMeter | null = null;
/** Levels the meter last saw, to find which pins changed. */
const meterLevels = new Uint8Array(PIN_COUNT);
/** Last pin state sent to the UI; null forces the next frame to send. */
let posted: {
  levels: Uint8Array;
  duty: Float32Array;
  freq: Float32Array;
  pulseUs: Float32Array;
} | null = null;
let lastFrame = 0;
let serialOut: number[] = [];
let lastStats = { at: 0, cycles: 0 };
let speedPct = 0;

/** Rebuilds the I2C devices for the current diagram, reusing unchanged ones unless `reset`. */
function syncDisplays(reset = false): void {
  const next = new Map<string, DisplayDevice>();
  for (const config of displayConfigs) {
    const existing = reset ? undefined : displays.get(config.partId);
    if (existing && existing.kind === config.kind && existing.address === config.address) {
      next.set(config.partId, existing);
    } else {
      next.set(config.partId, createDisplayDevice(config));
    }
  }
  displays = next;
  runner?.i2c.setDevices([...displays.values()]);
}

function createRunner(): void {
  if (!flash) return;
  for (const sensor of sensors) sensor.dispose();
  sensors = [];
  const next = new AvrRunner(flash);
  runner = next;
  meter = new PinMeter(PIN_COUNT, next.cycles, CLOCK_HZ);
  meterLevels.fill(0);
  createNeopixelDecoders(next.cycles);
  next.onPinsChanged = () => {
    const levels = next.pinLevels;
    const cycle = next.cycles;
    for (let pin = 0; pin < PIN_COUNT; pin++) {
      if (levels[pin] === meterLevels[pin]) continue;
      meterLevels[pin] = levels[pin]!;
      const high = levels[pin] === PinLevel.High;
      meter?.set(pin, high, cycle);
      for (const part of neopixelDecoders) {
        if (part.pin === pin) part.decoder.set(high, cycle);
      }
    }
  };
  next.onSerialTx = (byte) => serialOut.push(byte);
  syncDisplays(true);
  for (const [pin, high] of inputPins) next.setPin(pin, high);
  for (const [pin, volts] of inputAnalog) next.setAnalog(pin, volts);
  syncSensors(next);
  posted = null;
  lastStats = { at: performance.now(), cycles: 0 };
  speedPct = 0;
  flushFrame(true);
}

/** Updates the running sensor instances to match `sensorConfigs`, keeping matching pins. */
function syncSensors(target: AvrRunner | null): void {
  if (!target) return;
  const byPins = new Map(sensors.map((sensor) => [`${sensor.trig}:${sensor.echo}`, sensor]));
  const next: HcSr04[] = [];
  for (const config of sensorConfigs) {
    const key = `${config.trig}:${config.echo}`;
    const existing = byPins.get(key);
    if (existing) {
      existing.setDistance(config.distanceCm);
      byPins.delete(key);
      next.push(existing);
    } else {
      next.push(new HcSr04(target, config.trig, config.echo, config.distanceCm));
    }
  }
  for (const stale of byPins.values()) stale.dispose();
  sensors = next;
}

/**
 * True when the UI would show something different. Steady PWM or a held tone keeps the same duty
 * and frequency, so it isn't resent every frame (the instantaneous level of a toggling pin is ignored).
 */
function outputsDiffer(
  a: { levels: Uint8Array; duty: Float32Array; freq: Float32Array; pulseUs: Float32Array },
  b: { levels: Uint8Array; duty: Float32Array; freq: Float32Array; pulseUs: Float32Array },
): boolean {
  for (let pin = 0; pin < PIN_COUNT; pin++) {
    if (
      Math.abs(a.duty[pin]! - b.duty[pin]!) > 0.002 ||
      Math.abs(a.freq[pin]! - b.freq[pin]!) > 0.5 ||
      Math.abs(a.pulseUs[pin]! - b.pulseUs[pin]!) > 0.5
    )
      return true;
    if (b.freq[pin] === 0 && a.levels[pin] !== b.levels[pin]) return true;
  }
  return false;
}

function flushFrame(force = false): void {
  const now = performance.now();
  if (!runner || (!force && now - lastFrame < FRAME_MS)) return;
  lastFrame = now;
  if (meter) {
    const next = { levels: runner.pinLevels.slice(), ...meter.sample(runner.cycles) };
    if (!posted || outputsDiffer(posted, next)) {
      posted = next;
      post({
        type: "pins",
        levels: next.levels,
        duty: next.duty,
        freq: next.freq,
        pulseUs: next.pulseUs,
      });
    }
  }
  if (serialOut.length > 0) {
    const bytes = new Uint8Array(serialOut);
    serialOut = [];
    post({ type: "serial-tx", bytes }, [bytes.buffer]);
  }
  if (displays.size > 0) {
    const states: DisplayState[] = [];
    const transfer: Transferable[] = [];
    for (const device of displays.values()) {
      if (!device.consumeDirty()) continue;
      const state = device.snapshot();
      states.push(state);
      transfer.push(state.kind === "lcd1602" ? state.characters.buffer : state.ram.buffer);
    }
    if (states.length > 0) post({ type: "displays", states }, transfer);
  }
  const frames: Array<{ partId: string; colors: Uint8Array }> = [];
  for (const part of neopixelDecoders) {
    part.decoder.latchIfDue(runner.cycles);
    const colors = part.decoder.takeFrame();
    if (colors) frames.push({ partId: part.partId, colors });
  }
  if (frames.length > 0) {
    post(
      { type: "neopixels", frames },
      frames.map((frame) => frame.colors.buffer),
    );
  }
  if (now - lastStats.at >= STATS_MS || force) {
    if (now > lastStats.at && running) {
      speedPct = ((runner.cycles - lastStats.cycles) / 16_000 / (now - lastStats.at)) * 100;
    }
    lastStats = { at: now, cycles: runner.cycles };
    post({
      type: "stats",
      stats: { running, simSeconds: runner.simSeconds, speedPct: running ? speedPct : 0 },
    });
  }
}

function loop(): void {
  timer = null;
  if (!running || !runner) return;
  try {
    runner.advance(SLICE_BUDGET_MS);
  } catch (error) {
    running = false;
    post({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
  flushFrame();
  if (running) timer = setTimeout(loop, 0);
}

function setRunning(next: boolean): void {
  if (running === next) return;
  running = next;
  if (next) {
    runner?.resync();
    lastStats = { at: performance.now(), cycles: runner?.cycles ?? 0 };
    timer = setTimeout(loop, 0);
  } else if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  flushFrame(true);
}

self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  try {
    switch (message.type) {
      case "load":
        flash = message.flash;
        createRunner();
        break;
      case "start":
        if (runner) setRunning(true);
        break;
      case "pause":
        setRunning(false);
        break;
      case "reset":
        createRunner();
        if (running) runner?.resync();
        break;
      case "pin":
        inputPins.set(message.pin, message.high);
        runner?.setPin(message.pin, message.high);
        break;
      case "analog":
        inputAnalog.set(message.pin, message.volts);
        runner?.setAnalog(message.pin, message.volts);
        break;
      case "hc-sr04":
        sensorConfigs = message.sensors;
        syncSensors(runner);
        break;
      case "neopixels-config":
        neopixelConfig.clear();
        for (const part of message.parts) neopixelConfig.set(part.partId, part);
        if (runner) createNeopixelDecoders(runner.cycles);
        break;
      case "serial-rx":
        runner?.serialRx(message.bytes);
        break;
      case "display-config":
        displayConfigs = message.configs;
        if (runner) {
          syncDisplays();
          flushFrame(true);
        }
        break;
    }
  } catch (error) {
    post({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
};
