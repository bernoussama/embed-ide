import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  DEFAULT_PROD_IMAGES_BASE_URL,
  describeBootError,
  EmbeddedKernelRuntime,
  resolveImageAssetUrl,
  type BrowserCapabilities,
} from "./runtime.ts";
import type { WorkspaceBackend } from "../fs/workspace.ts";

const { createKernel } = vi.hoisted(() => ({ createKernel: vi.fn() }));
vi.mock("unkernel/web", () => ({ createKernel }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const caps = { support: { ok: true, problems: [] } } as unknown as BrowserCapabilities;
const workspace = { fs: {} } as WorkspaceBackend;

afterEach(() => {
  vi.restoreAllMocks();
  createKernel.mockReset();
});

describe("kernel lifecycle", () => {
  it("hides a booting VM and stops it before a queued shutdown completes", async () => {
    const mount = deferred<{ exitCode: number; stdout: string; stderr: string }>();
    const started = deferred<void>();
    const vm = {
      mounts: new Map(),
      exec: vi.fn(() => {
        started.resolve();
        return mount.promise;
      }),
      stop: vi.fn().mockResolvedValue(undefined),
      exited: new Promise(() => {}),
    };
    createKernel.mockResolvedValue(vm);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    const runtime = new EmbeddedKernelRuntime();
    const boot = runtime.boot(workspace, caps);
    await started.promise;
    expect(runtime.vm).toBeNull();
    const shutdown = runtime.shutdown();
    mount.resolve({ exitCode: 0, stdout: "", stderr: "" });
    await expect(boot).rejects.toThrow("Boot superseded");
    await shutdown;
    expect(vm.stop).toHaveBeenCalledOnce();
    expect(runtime.state.status).toBe("idle");
    vi.unstubAllGlobals();
  });

  it("tracks streaming download progress and opens the Rust and build cache disks optionally", async () => {
    const started = deferred<void>();
    const kernel = deferred<unknown>();
    let options: {
      disks: Array<{ kind: string; url?: string; optional?: boolean; readOnly?: boolean }>;
      onProgress: (p: unknown) => void;
    } | null = null;
    createKernel.mockImplementation((opts) => {
      options = opts as typeof options;
      started.resolve();
      return kernel.promise;
    });
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const vm = {
      mounts: new Map(),
      exec: vi.fn().mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" }),
      stop: vi.fn().mockResolvedValue(undefined),
      stats: vi.fn().mockReturnValue({ cpus: 1 }),
      exited: new Promise(() => {}),
      memoryMiB: 1024,
      transport: "worker",
    };

    const runtime = new EmbeddedKernelRuntime();
    const boot = runtime.boot(workspace, caps);
    await started.promise;
    await vi.waitFor(() => expect(options).not.toBeNull());
    expect(fetchSpy).not.toHaveBeenCalled();
    for (const name of ["rp2040-rust", "build-cache"]) {
      const disk = options!.disks.find((d) => d.kind === "http" && d.url?.includes(name));
      expect(disk).toMatchObject({ optional: true, readOnly: true });
    }

    options!.onProgress({
      stage: "download",
      what: "kernel",
      url: "/assets/unkernel.wasm",
      loaded: 512,
      total: 2048,
      done: false,
    });
    expect(runtime.state.status).toBe("booting");
    expect(runtime.state.stageLabel).toBe("Downloading Linux kernel…");
    expect(runtime.state.stageStartedAt).toBeTypeOf("number");
    expect(runtime.state.downloadProgress).toEqual({ loadedBytes: 512, totalBytes: 2048 });

    kernel.resolve(vm);
    await boot;
    expect(runtime.state.status).toBe("ready");
    expect(runtime.state.downloadProgress).toBeNull();
    expect(runtime.state.stageStartedAt).toBeNull();
    vi.unstubAllGlobals();
  });

  it("stops the VM when toolchain setup fails", async () => {
    const vm = {
      mounts: new Map(),
      exec: vi.fn().mockResolvedValue({ exitCode: 1, stdout: "", stderr: "failed" }),
      stop: vi.fn().mockResolvedValue(undefined),
      exited: new Promise(() => {}),
    };
    createKernel.mockResolvedValue(vm);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    const runtime = new EmbeddedKernelRuntime();
    await expect(runtime.boot(workspace, caps)).rejects.toThrow("Failed to mount");
    expect(vm.stop).toHaveBeenCalledOnce();
    expect(runtime.vm).toBeNull();
    expect(runtime.state.status).toBe("error");
    vi.unstubAllGlobals();
  });
});

describe("describeBootError", () => {
  it.each([
    "distro: Failed to fetch",
    "distro: NetworkError when attempting to fetch resource.",
    "distro: Load failed",
    "distro: https://images.example/distros/debian.erofs: HTTP 503",
  ])("says what to do when a download fails: %s", (message) => {
    expect(describeBootError(message)).toMatch(/Check your connection.*retry/);
    expect(describeBootError(message)).toContain(message);
  });

  it("leaves other boot errors unchanged", () => {
    expect(describeBootError("Kernel exited during boot")).toBe("Kernel exited during boot");
  });
});

describe("resolveImageAssetUrl", () => {
  it("returns a root-relative path in dev mode without an override", () => {
    expect(resolveImageAssetUrl("/distros/debian.erofs", { isProd: false })).toBe(
      "/distros/debian.erofs",
    );
  });

  it("uses the public R2 custom domain in production builds", () => {
    expect(resolveImageAssetUrl("/distros/debian.erofs", { isProd: true })).toBe(
      `${DEFAULT_PROD_IMAGES_BASE_URL}/distros/debian.erofs`,
    );
  });

  it("trims trailing slashes on an explicit baseUrl", () => {
    expect(
      resolveImageAssetUrl("/toolchains/arduino-avr-esp32.erofs", {
        baseUrl: "https://cdn.example.com///",
        isProd: false,
      }),
    ).toBe("https://cdn.example.com/toolchains/arduino-avr-esp32.erofs");

    expect(
      resolveImageAssetUrl("/toolchains/arduino-avr-esp32.erofs", {
        baseUrl: "https://cdn.example.com",
        isProd: true,
      }),
    ).toBe("https://cdn.example.com/toolchains/arduino-avr-esp32.erofs");
  });

  it("allows baseUrl='/' to force relative paths in production", () => {
    expect(
      resolveImageAssetUrl("/toolchains/arduino-avr-esp32.erofs", {
        baseUrl: "/",
        isProd: true,
      }),
    ).toBe("/toolchains/arduino-avr-esp32.erofs");
  });

  it("normalizes asset paths missing a leading slash", () => {
    expect(resolveImageAssetUrl("distros/debian.erofs", { isProd: true })).toBe(
      `${DEFAULT_PROD_IMAGES_BASE_URL}/distros/debian.erofs`,
    );
  });
});
