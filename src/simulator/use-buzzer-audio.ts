import { useEffect, useRef } from "react";

const VOLUME = 0.04;
/** Smoothing time constant for pitch and volume changes, in seconds; avoids clicks. */
const RAMP_S = 0.004;

/**
 * Plays one square-wave voice per buzzer at the given frequencies (Hz; 0 = silent) through
 * WebAudio. The AudioContext is created the first time a tone plays, which follows the user's
 * Run click, so autoplay rules allow it.
 */
export function useBuzzerAudio(frequencies: readonly number[], enabled: boolean): void {
  const ctxRef = useRef<AudioContext | null>(null);
  const voices = useRef<Array<{ osc: OscillatorNode; gain: GainNode }>>([]);
  const key = frequencies.map((f) => f.toFixed(1)).join(",");

  useEffect(() => {
    const active = enabled && key ? key.split(",").map(Number) : [];
    if (!ctxRef.current && !active.some((f) => f > 0)) return;
    const ctx = (ctxRef.current ??= new AudioContext());
    if (ctx.state === "suspended") void ctx.resume();
    while (voices.current.length < active.length) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      gain.gain.value = 0;
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      voices.current.push({ osc, gain });
    }
    voices.current.forEach(({ osc, gain }, i) => {
      const hz = active[i] ?? 0;
      if (hz > 0) osc.frequency.setTargetAtTime(hz, ctx.currentTime, RAMP_S);
      gain.gain.setTargetAtTime(hz > 0 ? VOLUME : 0, ctx.currentTime, RAMP_S);
    });
  }, [key, enabled]);

  useEffect(
    () => () => {
      void ctxRef.current?.close();
      ctxRef.current = null;
      voices.current = [];
    },
    [],
  );
}
