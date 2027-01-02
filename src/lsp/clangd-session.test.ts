import { describe, expect, it } from "vite-plus/test";
import type { KernelHandle, Subprocess } from "unkernel/web";
import { encodeMessage } from "./jsonrpc.ts";
import { acquireClangd, peekClangd, type ClangdStartOptions } from "./clangd-session.ts";

function fakeVm(proc: Subprocess): KernelHandle {
  return {
    exec: async () => ({ stdout: "ok", stderr: "", exitCode: 0, signal: null }),
    spawn: async () => proc,
  } as unknown as KernelHandle;
}

function baseProc(overrides: Partial<Subprocess>): Subprocess {
  const pending = () => new ReadableStream<Uint8Array>({ start() {} });
  return {
    stdin: new WritableStream<Uint8Array | string>(),
    stdout: pending(),
    stderr: pending(),
    ended: new Promise(() => {}),
    close: async () => {},
    ...overrides,
  } as unknown as Subprocess;
}

const baseOptions = {
  project: { cacheKey: "test", includeDirs: [], libraryRoots: [] },
  access: { listDir: async () => [] },
  targetFamily: null,
  assetUrl: "clangd.tar.gz",
  fetchImpl: fetch,
} satisfies ClangdStartOptions;

describe("clangd startup", () => {
  it("captures timeout and clears its pending state", async () => {
    const vm = fakeVm(baseProc({}));
    const statuses: Array<string | null> = [];
    const session = await acquireClangd(vm, {
      ...baseOptions,
      initTimeoutMs: 20,
      onStatus: (message) => statuses.push(message),
    });
    expect(session).toBeNull();
    expect(peekClangd(vm)).toBeNull();
    expect(statuses).toEqual([
      "Starting clangd…",
      "Language server unavailable: clangd timed out while starting. Editing still works.",
    ]);

    // A failed VM is not restarted on every request.
    const retry = await acquireClangd(vm, {
      ...baseOptions,
      initTimeoutMs: 20,
      onStatus: (message) => statuses.push(message),
    });
    expect(retry).toBeNull();
    expect(statuses).toHaveLength(2);
  });

  it("reports an early clangd exit", async () => {
    const vm = fakeVm(baseProc({ ended: Promise.resolve({ type: "exit", code: 1 } as const) }));
    const statuses: Array<string | null> = [];
    const session = await acquireClangd(vm, {
      ...baseOptions,
      initTimeoutMs: 1000,
      onStatus: (message) => statuses.push(message),
    });
    expect(session).toBeNull();
    expect(statuses).toEqual([
      "Starting clangd…",
      "Language server unavailable: clangd exited while starting. Editing still works.",
    ]);
  });

  it("clears the banner once initialized", async () => {
    let stdoutController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const stdout = new ReadableStream<Uint8Array>({
      start(controller) {
        stdoutController = controller;
      },
    });
    const stdin = new WritableStream<Uint8Array | string>({
      write(chunk) {
        const text = typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
        if (!text.includes('"method":"initialize"')) return;
        stdoutController?.enqueue(
          encodeMessage({ jsonrpc: "2.0", id: 1, result: { capabilities: {} } }),
        );
      },
    });
    const vm = fakeVm(baseProc({ stdin, stdout }));
    const statuses: Array<string | null> = [];
    const session = await acquireClangd(vm, {
      ...baseOptions,
      initTimeoutMs: 1000,
      onStatus: (message) => statuses.push(message),
    });
    expect(session).not.toBeNull();
    expect(peekClangd(vm)).toBe(session);
    expect(statuses).toEqual(["Starting clangd…", null]);
  });

  it("reports streaming download byte progress before unpacking clangd", async () => {
    let stdoutController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const stdout = new ReadableStream<Uint8Array>({
      start(controller) {
        stdoutController = controller;
      },
    });
    const stdin = new WritableStream<Uint8Array | string>({
      write(chunk) {
        const text = typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
        if (!text.includes('"method":"initialize"')) return;
        stdoutController?.enqueue(
          encodeMessage({ jsonrpc: "2.0", id: 1, result: { capabilities: {} } }),
        );
      },
    });
    let execCalls = 0;
    const vm = {
      exec: async () => {
        execCalls += 1;
        // First exec checks test -x clangd -> missing; subsequent execs succeed.
        return execCalls === 1
          ? { stdout: "", stderr: "", exitCode: 1, signal: null }
          : { stdout: "", stderr: "", exitCode: 0, signal: null };
      },
      spawn: async () => baseProc({ stdin, stdout }),
    } as unknown as KernelHandle;

    const payload = new Uint8Array(600 * 1024);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(payload.subarray(0, 300 * 1024));
        controller.enqueue(payload.subarray(300 * 1024));
        controller.close();
      },
    });
    const fetchStub = async () =>
      new Response(body, {
        status: 200,
        headers: { "Content-Length": String(payload.byteLength) },
      });

    const statuses: Array<string | null> = [];
    const session = await acquireClangd(vm, {
      ...baseOptions,
      fetchImpl: fetchStub as unknown as typeof fetch,
      initTimeoutMs: 1000,
      onStatus: (message) => statuses.push(message),
    });

    expect(session).not.toBeNull();
    expect(statuses[0]).toBe("Downloading clangd…");
    expect(
      statuses.some((s) => s !== null && s.startsWith("Downloading clangd… 600 KB / 600 KB")),
    ).toBe(true);
    expect(statuses).toContain("Installing clangd…");
    expect(statuses).toContain("Starting clangd…");
    expect(statuses.at(-1)).toBeNull();
  });
});
