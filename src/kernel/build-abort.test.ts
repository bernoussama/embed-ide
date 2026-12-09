import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { bindBuildAbort, isBuildAbortError, type AbortableProcess } from "./build-abort.ts";

describe("bindBuildAbort", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns a no-op cleanup when signal is omitted", () => {
    const proc: AbortableProcess = {
      kill: vi.fn(),
      close: vi.fn(async () => {}),
    };
    const cleanup = bindBuildAbort(proc);
    cleanup();
    expect(proc.kill).not.toHaveBeenCalled();
    expect(proc.close).not.toHaveBeenCalled();
  });

  it("sends SIGTERM on abort and removes listener on cleanup", () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const proc: AbortableProcess = {
      kill: vi.fn(),
      close: vi.fn(async () => {}),
    };

    const cleanup = bindBuildAbort(proc, controller.signal, { forceKillDelayMs: 250 });
    controller.abort();

    expect(proc.kill).toHaveBeenCalledTimes(1);
    expect(proc.kill).toHaveBeenCalledWith("SIGTERM");
    expect(proc.close).not.toHaveBeenCalled();

    cleanup();
    vi.advanceTimersByTime(500);
    expect(proc.kill).toHaveBeenCalledTimes(1);
    expect(proc.close).not.toHaveBeenCalled();
  });

  it("escalates to SIGKILL and close() if the process does not exit within the delay", () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const proc: AbortableProcess = {
      kill: vi.fn(),
      close: vi.fn(async () => {}),
    };

    const cleanup = bindBuildAbort(proc, controller.signal, { forceKillDelayMs: 200 });
    controller.abort();
    expect(proc.kill).toHaveBeenCalledWith("SIGTERM");

    vi.advanceTimersByTime(199);
    expect(proc.kill).toHaveBeenCalledTimes(1);
    expect(proc.close).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(proc.kill).toHaveBeenNthCalledWith(2, "SIGKILL");
    expect(proc.close).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it("cancels escalation when proc.ended settles before the delay", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    let resolveEnded!: () => void;
    const ended = new Promise<void>((resolve) => {
      resolveEnded = resolve;
    });
    const proc: AbortableProcess = {
      kill: vi.fn(),
      close: vi.fn(async () => {}),
      ended,
    };

    const cleanup = bindBuildAbort(proc, controller.signal, { forceKillDelayMs: 200 });
    controller.abort();
    expect(proc.kill).toHaveBeenCalledWith("SIGTERM");

    resolveEnded();
    await ended;
    vi.advanceTimersByTime(500);

    expect(proc.kill).toHaveBeenCalledTimes(1);
    expect(proc.close).not.toHaveBeenCalled();
    cleanup();
  });

  it("immediately sends SIGTERM when signal is already aborted", () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    controller.abort();
    const proc: AbortableProcess = {
      kill: vi.fn(() => {
        throw new Error("already exited");
      }),
      close: vi.fn(async () => {}),
    };

    const cleanup = bindBuildAbort(proc, controller.signal, { forceKillDelayMs: 100 });
    expect(proc.kill).toHaveBeenCalledWith("SIGTERM");

    vi.advanceTimersByTime(100);
    expect(proc.kill).toHaveBeenNthCalledWith(2, "SIGKILL");
    expect(proc.close).toHaveBeenCalledTimes(1);
    cleanup();
  });
});

describe("isBuildAbortError", () => {
  it("recognizes DOMException AbortError and Error with name AbortError", () => {
    expect(isBuildAbortError(new DOMException("Aborted", "AbortError"))).toBe(true);
    const err = new Error("stopped");
    err.name = "AbortError";
    expect(isBuildAbortError(err)).toBe(true);
  });

  it("recognizes unkernel PtyError ABORTED", () => {
    const ptyErr = Object.assign(new Error("kwtty: exec() was aborted"), {
      name: "PtyError",
      code: "ABORTED",
    });
    expect(isBuildAbortError(ptyErr)).toBe(true);
  });

  it("unwraps nested cause chains safely", () => {
    const root = new DOMException("Aborted", "AbortError");
    const wrapped = new Error("Failed to cache crate", { cause: root });
    expect(isBuildAbortError(wrapped)).toBe(true);

    const cyclicA: { name: string; cause?: unknown } = { name: "Error" };
    const cyclicB: { name: string; cause?: unknown } = { name: "Error", cause: cyclicA };
    cyclicA.cause = cyclicB;
    expect(isBuildAbortError(cyclicA)).toBe(false);
  });

  it("returns false for non-abort errors and primitives", () => {
    expect(isBuildAbortError(new Error("compile failed"))).toBe(false);
    expect(isBuildAbortError(null)).toBe(false);
    expect(isBuildAbortError(undefined)).toBe(false);
    expect(isBuildAbortError("AbortError")).toBe(false);
  });
});
