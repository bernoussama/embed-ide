export interface AbortableProcess {
  kill(signal?: string): void;
  close?(): Promise<void>;
  ended?: Promise<unknown>;
}

const DEFAULT_FORCE_KILL_DELAY_MS = 250;

/**
 * Binds an AbortSignal to a spawned unkernel process so aborting sends SIGTERM,
 * escalates to SIGKILL + close() if it does not exit promptly, and cleans up
 * listeners and timers once the process settles.
 */
export function bindBuildAbort(
  proc: AbortableProcess,
  signal?: AbortSignal,
  options?: { forceKillDelayMs?: number },
): () => void {
  if (!signal) return () => {};

  let cleaned = false;
  let killTimer: ReturnType<typeof setTimeout> | undefined;

  const clearTimer = () => {
    if (killTimer !== undefined) {
      clearTimeout(killTimer);
      killTimer = undefined;
    }
  };

  const forceKill = () => {
    if (cleaned) return;
    clearTimer();
    try {
      proc.kill("SIGKILL");
    } catch {
      // Ignore if process already ended.
    }
    void proc.close?.().catch(() => {});
  };

  const onAbort = () => {
    if (cleaned) return;
    try {
      proc.kill("SIGTERM");
    } catch {
      // Ignore if process already ended.
    }
    const delayMs = options?.forceKillDelayMs ?? DEFAULT_FORCE_KILL_DELAY_MS;
    if (delayMs <= 0) {
      forceKill();
    } else if (killTimer === undefined) {
      killTimer = setTimeout(forceKill, delayMs);
    }
  };

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    signal.removeEventListener("abort", onAbort);
    clearTimer();
  };

  proc.ended?.then(clearTimer, clearTimer);

  if (signal.aborted) {
    onAbort();
  } else {
    signal.addEventListener("abort", onAbort, { once: true });
  }

  return cleanup;
}

/**
 * Returns true if an error represents an aborted build (DOMException AbortError,
 * unkernel PtyError ABORTED, or an error wrapping one as its cause).
 */
export function isBuildAbortError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const candidate = current as { name?: unknown; code?: unknown; cause?: unknown };
    if (candidate.name === "AbortError" || candidate.code === "ABORTED") {
      return true;
    }
    current = candidate.cause;
  }
  return false;
}
