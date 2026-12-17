/** Messages between the main thread and simulator.worker.ts. */

import type { DisplayConfig, DisplayState } from "./display-state.ts";
/** One NeoPixel part wired to an Arduino pin, with its LED count. */
export interface NeopixelPartConfig {
  partId: string;
  pin: number;
  pixels: number;
}

export type ToWorker =
  /** Replace the program with a flash image and reset. Does not start running. */
  | { type: "load"; flash: Uint8Array }
  | { type: "start" }
  | { type: "pause" }
  /** Restart the loaded program from the reset vector. Keeps the running/paused state. */
  | { type: "reset" }
  | { type: "pin"; pin: number; high: boolean }
  | { type: "analog"; pin: number; volts: number }
  | { type: "hc-sr04"; sensors: readonly HcSr04Config[] }
  | { type: "serial-rx"; bytes: Uint8Array }
  /** I2C displays wired in the current diagram. */
  | { type: "display-config"; configs: DisplayConfig[] }
  | { type: "neopixels-config"; parts: NeopixelPartConfig[] };

export interface HcSr04Config {
  trig: number;
  echo: number;
  distanceCm: number;
}

export interface SimStats {
  running: boolean;
  /** Simulated seconds since reset. */
  simSeconds: number;
  /** Simulated time over wall time for the last measurement window, in percent. 100 means real time. */
  speedPct: number;
}

export type FromWorker =
  /**
   * Per Arduino pin (see pins.ts), sent at most once per frame: PinLevel, the fraction of the frame
   * spent high (PWM brightness, 0-1), toggle frequency in Hz (tone(); 0 when not oscillating), and
   * the last high pulse width in microseconds (servo; 0 when not oscillating).
   */
  | {
      type: "pins";
      levels: Uint8Array;
      duty: Float32Array;
      freq: Float32Array;
      pulseUs: Float32Array;
    }
  | { type: "serial-tx"; bytes: Uint8Array }
  /** Changed display states only, sent at most once per frame. */
  | { type: "displays"; states: DisplayState[] }
  /** Newly latched NeoPixel frames; colors are RGB triples (0-255), 3 bytes per pixel. */
  | {
      type: "neopixels";
      frames: Array<{ partId: string; colors: Uint8Array }>;
    }
  | { type: "stats"; stats: SimStats }
  | { type: "error"; message: string };
