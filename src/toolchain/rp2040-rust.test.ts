import type { KernelHandle } from "unkernel/web";
import { describe, expect, it, vi } from "vite-plus/test";
import { isBuildAbortError } from "../kernel/build-abort.ts";
import {
  buildRp2040Rust,
  RP2040_RUST_CARGO_HOME,
  RP2040_RUST_DIR,
  RP2040_RUST_TARGET_DIR,
} from "./rp2040-rust.ts";

function emptyReadableStream(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.close();
    },
  });
}

describe("buildRp2040Rust abort handling", () => {
  it("aborts before running any VM commands when signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();

    const vm = {
      exec: vi.fn(),
      spawn: vi.fn(),
    } as unknown as KernelHandle;

    await expect(
      buildRp2040Rust(vm, {
        manifest: "/Cargo.toml",
        cpus: 2,
        onLog: () => {},
        signal: controller.signal,
      }),
    ).rejects.toSatisfy(isBuildAbortError);

    expect(vm.exec).not.toHaveBeenCalled();
    expect(vm.spawn).not.toHaveBeenCalled();
  });

  it("terminates spawned cargo process when aborted mid-build", async () => {
    const controller = new AbortController();
    let resolveEnded!: (end: { type: "exit"; code: number } | { type: "closed" }) => void;
    let closeStdout!: () => void;
    let closeStderr!: () => void;

    const killMock = vi.fn(() => {
      closeStdout?.();
      closeStderr?.();
      resolveEnded({ type: "closed" });
    });

    const proc = {
      pid: 42,
      exitCode: null,
      version: 1,
      features: 0,
      stdin: new WritableStream(),
      stdout: new ReadableStream<Uint8Array>({
        start(c) {
          closeStdout = () => c.close();
        },
      }),
      stderr: new ReadableStream<Uint8Array>({
        start(c) {
          closeStderr = () => c.close();
        },
      }),
      kill: killMock,
      close: vi.fn(async () => {}),
      ended: new Promise<{ type: "exit"; code: number } | { type: "closed" }>((resolve) => {
        resolveEnded = resolve;
      }),
    };

    const execSignals: Array<AbortSignal | undefined> = [];
    const vm = {
      exec: vi.fn(
        async (_file: string, _args?: readonly string[], opts?: { signal?: AbortSignal }) => {
          execSignals.push(opts?.signal);
          return { stdout: "", stderr: "", exitCode: 0, signal: null };
        },
      ),
      spawn: vi.fn(async () => proc),
    } as unknown as KernelHandle;

    const buildPromise = buildRp2040Rust(vm, {
      manifest: "/Cargo.toml",
      cpus: 2,
      onLog: () => {},
      signal: controller.signal,
    });

    await vi.waitFor(() => {
      expect(vm.spawn).toHaveBeenCalledTimes(1);
    });

    controller.abort();

    await expect(buildPromise).rejects.toSatisfy(isBuildAbortError);
    expect(killMock).toHaveBeenCalledWith("SIGTERM");
    expect(execSignals.every((s) => s === controller.signal)).toBe(true);
    // Should not proceed to elf2uf2 after cargo is aborted.
    expect(vm.exec).toHaveBeenCalledTimes(2);
  });

  it("forwards signal to elf2uf2 conversion after cargo succeeds", async () => {
    const controller = new AbortController();
    const artifactLine = JSON.stringify({
      reason: "compiler-artifact",
      target: { kind: ["bin"] },
      executable: "/workspace/target/thumbv6m-none-eabi/release/app",
    });

    const proc = {
      pid: 42,
      exitCode: 0,
      version: 1,
      features: 0,
      stdin: new WritableStream(),
      stdout: new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(`${artifactLine}\n`));
          c.close();
        },
      }),
      stderr: emptyReadableStream(),
      kill: vi.fn(),
      close: vi.fn(async () => {}),
      ended: Promise.resolve({ type: "exit" as const, code: 0 }),
    };

    const execCalls: Array<{ file: string; signal?: AbortSignal }> = [];
    const vm = {
      exec: vi.fn(
        async (file: string, _args?: readonly string[], opts?: { signal?: AbortSignal }) => {
          execCalls.push({ file, signal: opts?.signal });
          if (file === `${RP2040_RUST_DIR}/bin/elf2uf2-rs`) {
            controller.abort();
            throw Object.assign(new Error("kwtty: exec() was aborted"), {
              name: "PtyError",
              code: "ABORTED",
            });
          }
          return { stdout: "", stderr: "", exitCode: 0, signal: null };
        },
      ),
      spawn: vi.fn(async () => proc),
    } as unknown as KernelHandle;

    await expect(
      buildRp2040Rust(vm, {
        manifest: "/Cargo.toml",
        cpus: 2,
        onLog: () => {},
        signal: controller.signal,
      }),
    ).rejects.toSatisfy(isBuildAbortError);

    expect(execCalls.at(-1)?.file).toBe(`${RP2040_RUST_DIR}/bin/elf2uf2-rs`);
    expect(execCalls.at(-1)?.signal).toBe(controller.signal);
  });
});

describe("buildRp2040Rust persistent caching", () => {
  it("uses persistent CARGO_HOME and CARGO_TARGET_DIR and syncs VM disk after build", async () => {
    const artifactLine = JSON.stringify({
      reason: "compiler-artifact",
      target: { kind: ["bin"] },
      executable: `${RP2040_RUST_TARGET_DIR}/thumbv6m-none-eabi/release/app`,
    });

    const proc = {
      pid: 7,
      exitCode: 0,
      version: 1,
      features: 0,
      stdin: new WritableStream(),
      stdout: new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(`${artifactLine}\n`));
          c.close();
        },
      }),
      stderr: emptyReadableStream(),
      kill: vi.fn(),
      close: vi.fn(async () => {}),
      ended: Promise.resolve({ type: "exit" as const, code: 0 }),
    };

    const spawnMock = vi.fn(async () => proc);
    const syncMock = vi.fn(async () => true);
    const vm = {
      exec: vi.fn(async (file: string) => {
        if (file === "bash") {
          return {
            stdout: `target=${RP2040_RUST_TARGET_DIR}\n`,
            stderr: "",
            exitCode: 0,
            signal: null,
          };
        }
        return { stdout: "", stderr: "", exitCode: 0, signal: null };
      }),
      spawn: spawnMock,
      sync: syncMock,
    } as unknown as KernelHandle;

    const result = await buildRp2040Rust(vm, {
      manifest: "/Cargo.toml",
      cpus: 2,
      onLog: () => {},
    });

    expect(result.exitCode).toBe(0);
    expect(result.artifact).toEqual({
      path: `${RP2040_RUST_TARGET_DIR}/thumbv6m-none-eabi/release/app.uf2`,
      filename: "app.uf2",
    });
    expect(spawnMock).toHaveBeenCalledWith(
      `${RP2040_RUST_DIR}/bin/cargo`,
      expect.any(Array),
      expect.objectContaining({
        env: expect.objectContaining({
          CARGO_HOME: RP2040_RUST_CARGO_HOME,
          CARGO_TARGET_DIR: RP2040_RUST_TARGET_DIR,
        }),
      }),
    );
    expect(syncMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to /tmp target dir when persistent disk space is low", async () => {
    const fallbackTarget = "/tmp/embed-ide-rp2040-target";
    const artifactLine = JSON.stringify({
      reason: "compiler-artifact",
      target: { kind: ["bin"] },
      executable: `${fallbackTarget}/thumbv6m-none-eabi/release/app`,
    });

    const proc = {
      pid: 8,
      exitCode: 0,
      version: 1,
      features: 0,
      stdin: new WritableStream(),
      stdout: new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(`${artifactLine}\n`));
          c.close();
        },
      }),
      stderr: emptyReadableStream(),
      kill: vi.fn(),
      close: vi.fn(async () => {}),
      ended: Promise.resolve({ type: "exit" as const, code: 0 }),
    };

    const spawnMock = vi.fn(async () => proc);
    const syncMock = vi.fn(async () => true);
    const vm = {
      exec: vi.fn(async (file: string) => {
        if (file === "bash") {
          return { stdout: `target=${fallbackTarget}\n`, stderr: "", exitCode: 0, signal: null };
        }
        return { stdout: "", stderr: "", exitCode: 0, signal: null };
      }),
      spawn: spawnMock,
      sync: syncMock,
    } as unknown as KernelHandle;

    const result = await buildRp2040Rust(vm, {
      manifest: "/Cargo.toml",
      cpus: 2,
      onLog: () => {},
    });

    expect(result.exitCode).toBe(0);
    expect(spawnMock).toHaveBeenCalledWith(
      `${RP2040_RUST_DIR}/bin/cargo`,
      expect.any(Array),
      expect.objectContaining({
        env: expect.objectContaining({
          CARGO_HOME: RP2040_RUST_CARGO_HOME,
          CARGO_TARGET_DIR: fallbackTarget,
        }),
      }),
    );
    expect(syncMock).not.toHaveBeenCalled();
  });
});
