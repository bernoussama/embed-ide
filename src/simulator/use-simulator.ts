import { useCallback, useEffect, useRef, useState } from "react";
import type { DisplayConfig, DisplayState } from "./display-state.ts";
import { parseIntelHex } from "./intel-hex.ts";
import { PIN_COUNT, PinLevel } from "./pins.ts";
import type {
  FromWorker,
  HcSr04Config,
  NeopixelPartConfig,
  SimStats,
  ToWorker,
} from "./protocol.ts";

export interface SimulatorState {
  /** A program is loaded in the worker (running or paused). */
  loaded: boolean;
  /** Label of the loaded program (file name or build). */
  programName: string | null;
  levels: Uint8Array;
  /** Per pin: fraction of the last frame spent high (0-1); PWM brightness. */
  duty: Float32Array;
  /** Per pin: toggle frequency in Hz (tone()); 0 when not oscillating. */
  freq: Float32Array;
  /** Per pin: last high pulse width in microseconds (servo); 0 when not oscillating. */
  pulseUs: Float32Array;
  /** Latest state per display part id. */
  displays: ReadonlyMap<string, DisplayState>;
  /** Latest latched NeoPixel colors per part id (RGB triples, 0-255). */
  neopixels: ReadonlyMap<string, Uint8Array>;
  stats: SimStats;
  error: string | null;
}

const IDLE_STATS: SimStats = { running: false, simSeconds: 0, speedPct: 0 };
const IDLE_LEVELS = new Uint8Array(PIN_COUNT).fill(PinLevel.Input);
const IDLE_ANALOG = new Float32Array(PIN_COUNT);
const IDLE_NEOPIXELS: ReadonlyMap<string, Uint8Array> = new Map();
const IDLE: SimulatorState = {
  loaded: false,
  programName: null,
  levels: IDLE_LEVELS,
  duty: IDLE_ANALOG,
  freq: IDLE_ANALOG,
  pulseUs: IDLE_ANALOG,
  displays: new Map(),
  neopixels: IDLE_NEOPIXELS,
  stats: IDLE_STATS,
  error: null,
};

// Plain functions (not methods), so they can be passed around unbound.
export interface SimulatorController extends SimulatorState {
  /** Parses Intel HEX text, loads it into a fresh worker program and starts running. */
  runHex: (hexText: string, programName: string) => void;
  start: () => void;
  pause: () => void;
  reset: () => void;
  /** Stops and discards the program and worker. */
  unload: () => void;
  setPin: (pin: number, high: boolean) => void;
  setAnalog: (pin: number, volts: number) => void;
  setHcSr04: (sensors: readonly HcSr04Config[]) => void;
  setNeopixels: (parts: NeopixelPartConfig[]) => void;
  sendSerial: (text: string) => void;
  /** Replaces the I2C displays wired in the diagram. */
  setDisplays: (configs: readonly DisplayConfig[]) => void;
}

/**
 * Owns the simulator Web Worker and mirrors its state into React.
 * `onSerialOutput` receives decoded UART text from the simulated board; `onProgramStart` fires when a program starts running.
 */
export function useSimulator(
  onSerialOutput: (text: string) => void,
  onProgramStart: (programName: string) => void,
): SimulatorController {
  const [state, setState] = useState<SimulatorState>(IDLE);
  const workerRef = useRef<Worker | null>(null);
  const serialCallbackRef = useRef(onSerialOutput);
  serialCallbackRef.current = onSerialOutput;
  const programStartRef = useRef(onProgramStart);
  programStartRef.current = onProgramStart;

  /** Latest part inputs (buttons, pots), replayed into each new worker so values set before a load aren't lost. */
  const inputsRef = useRef(new Map<string, ToWorker>());
  /** Current I2C display configs, replayed into each new worker. */
  const displayConfigsRef = useRef<DisplayConfig[]>([]);
  /** Latest NeoPixel wiring, replayed into each new worker for the same reason. */
  const neopixelsRef = useRef<Extract<ToWorker, { type: "neopixels-config" }> | null>(null);

  const send = useCallback((message: ToWorker, transfer: Transferable[] = []) => {
    workerRef.current?.postMessage(message, transfer);
  }, []);

  const sendInput = useCallback(
    (
      message:
        | Extract<ToWorker, { type: "pin" | "analog" }>
        | Extract<ToWorker, { type: "hc-sr04" }>,
      key: string,
    ) => {
      inputsRef.current.set(key, message);
      send(message);
    },
    [send],
  );

  const ensureWorker = useCallback((): Worker => {
    if (workerRef.current) return workerRef.current;
    const worker = new Worker(new URL("./simulator.worker.ts", import.meta.url), {
      type: "module",
    });
    const decoder = new TextDecoder();
    worker.onmessage = (event: MessageEvent<FromWorker>) => {
      const message = event.data;
      if (message.type === "pins") {
        setState((s) => ({
          ...s,
          levels: message.levels,
          duty: message.duty,
          freq: message.freq,
          pulseUs: message.pulseUs,
        }));
      } else if (message.type === "displays") {
        setState((s) => {
          const displays = new Map(s.displays);
          for (const state of message.states) displays.set(state.partId, state);
          return { ...s, displays };
        });
      } else if (message.type === "stats") setState((s) => ({ ...s, stats: message.stats }));
      else if (message.type === "neopixels") {
        setState((s) => {
          const neopixels = new Map(s.neopixels);
          for (const frame of message.frames) neopixels.set(frame.partId, frame.colors);
          return { ...s, neopixels };
        });
      } else if (message.type === "serial-tx")
        serialCallbackRef.current(decoder.decode(message.bytes, { stream: true }));
      else
        setState((s) => ({ ...s, error: message.message, stats: { ...s.stats, running: false } }));
    };
    worker.onerror = (event) =>
      setState((s) => ({ ...s, error: event.message || "Simulator worker crashed" }));
    for (const input of inputsRef.current.values()) worker.postMessage(input);
    if (displayConfigsRef.current.length > 0) {
      worker.postMessage({
        type: "display-config",
        configs: displayConfigsRef.current,
      } satisfies ToWorker);
    }
    if (neopixelsRef.current) worker.postMessage(neopixelsRef.current);
    workerRef.current = worker;
    return worker;
  }, []);

  const unload = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = null;
    setState(IDLE);
  }, []);

  useEffect(() => unload, [unload]);

  const runHex = useCallback(
    (hexText: string, programName: string) => {
      try {
        const flash = parseIntelHex(hexText);
        ensureWorker();
        send({ type: "load", flash }, [flash.buffer]);
        send({ type: "start" });
        setState((s) => ({
          ...s,
          loaded: true,
          programName,
          displays: new Map(),
          neopixels: IDLE_NEOPIXELS,
          error: null,
        }));
        programStartRef.current(programName);
      } catch (error) {
        setState((s) => ({ ...s, error: error instanceof Error ? error.message : String(error) }));
      }
    },
    [ensureWorker, send],
  );

  return {
    ...state,
    runHex,
    start: useCallback(() => send({ type: "start" }), [send]),
    pause: useCallback(() => send({ type: "pause" }), [send]),
    reset: useCallback(() => {
      setState((s) => ({ ...s, neopixels: IDLE_NEOPIXELS }));
      send({ type: "reset" });
    }, [send]),
    unload,
    setPin: useCallback(
      (pin, high) => sendInput({ type: "pin", pin, high }, `pin:${pin}`),
      [sendInput],
    ),
    setAnalog: useCallback(
      (pin, volts) => sendInput({ type: "analog", pin, volts }, `analog:${pin}`),
      [sendInput],
    ),
    setHcSr04: useCallback(
      (sensors) => sendInput({ type: "hc-sr04", sensors }, "hc-sr04"),
      [sendInput],
    ),
    setNeopixels: useCallback(
      (parts: NeopixelPartConfig[]) => {
        const message = { type: "neopixels-config" as const, parts };
        neopixelsRef.current = message;
        send(message);
      },
      [send],
    ),
    sendSerial: useCallback(
      (text) => send({ type: "serial-rx", bytes: new TextEncoder().encode(text) }),
      [send],
    ),
    setDisplays: useCallback(
      (configs) => {
        const next = [...configs];
        displayConfigsRef.current = next;
        send({ type: "display-config", configs: next });
      },
      [send],
    ),
  };
}
