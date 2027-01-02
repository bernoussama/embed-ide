import type { DiskSpec, KernelHandle, Mount, SupportReport } from "unkernel/web";
import type { WorkspaceBackend } from "../fs/workspace.ts";
import { BUILD_CACHE_ASSET, BUILD_CACHE_DIR, BUILD_CACHE_LABEL } from "../toolchain/build-cache.ts";
import { RP2040_RUST_ASSET } from "../toolchain/rp2040-rust.ts";
import type { DownloadBytesProgress } from "./boot-progress.ts";
import { DEFAULT_PROD_IMAGES_BASE_URL } from "./image-base-url.ts";
import { resolveMachineSettings, type MachineSettings } from "./machine-settings.ts";

let unkernelPromise: Promise<typeof import("unkernel/web")> | null = null;

function loadUnkernel(): Promise<typeof import("unkernel/web")> {
  return (unkernelPromise ??= import("unkernel/web"));
}

export { DEFAULT_PROD_IMAGES_BASE_URL };

export function resolveImageAssetUrl(
  assetPath: string,
  options?: { baseUrl?: string; isProd?: boolean },
): string {
  const normalizedPath = assetPath.startsWith("/") ? assetPath : `/${assetPath}`;
  const configured = options?.baseUrl?.trim();
  if (configured) {
    const base = configured.replace(/\/+$/, "");
    return `${base}${normalizedPath}`;
  }
  if (options?.isProd) {
    return `${DEFAULT_PROD_IMAGES_BASE_URL}${normalizedPath}`;
  }
  return normalizedPath;
}

/** Adds what to do about it when a boot failed because an image could not be downloaded. */
export function describeBootError(message: string): string {
  // Chrome, Firefox and Safari wording for a failed fetch, plus unkernel's HTTP status errors.
  if (!/Failed to fetch|NetworkError|Load failed|HTTP \d{3}/.test(message)) return message;
  return `Could not download the Linux images. Check your connection and any content blocker, then retry. (${message})`;
}

export type RuntimeStatus = "idle" | "booting" | "ready" | "error";

export interface BrowserCapabilities {
  support: SupportReport;
  smpBlocker: string | undefined;
  opfsBlockedReason: string | undefined;
  serialBlockedReason: string | undefined;
  usbBlockedReason: string | undefined;
  hasDirectoryPicker: boolean;
  canEditAndCompile: boolean;
  canUseWebSerial: boolean;
  canUseWebUsb: boolean;
  canFlashHardware: boolean;
}

export interface KernelRuntimeState {
  status: RuntimeStatus;
  stageLabel: string;
  /** Epoch ms when the current stage label first appeared. */
  stageStartedAt: number | null;
  /** Streaming kernel download bytes, when the boot reports them. */
  downloadProgress: DownloadBytesProgress | null;
  cpus: number;
  memoryMiB: number;
  jit: boolean;
  worker: boolean;
  transport: string;
  errorMessage?: string;
}

export async function detectBrowserCapabilities(): Promise<BrowserCapabilities> {
  const { checkSupport, opfsBlocker, webCpuBlocker, webSerialBlocker, webUsbBlocker } =
    await loadUnkernel();
  const support = await checkSupport();
  const smpBlocker = webCpuBlocker({ worker: true });
  const opfsBlockedReason = opfsBlocker();
  const serialBlockedReason = webSerialBlocker();
  const usbBlockedReason = webUsbBlocker();
  const hasDirectoryPicker =
    typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";

  const canUseWebSerial = support.ok && serialBlockedReason === undefined;
  const canUseWebUsb = support.ok && usbBlockedReason === undefined;

  return {
    support,
    smpBlocker,
    opfsBlockedReason: opfsBlockedReason ?? undefined,
    serialBlockedReason,
    usbBlockedReason,
    hasDirectoryPicker,
    canEditAndCompile: support.ok,
    canUseWebSerial,
    canUseWebUsb,
    canFlashHardware: canUseWebSerial || canUseWebUsb,
  };
}

export class EmbeddedKernelRuntime {
  #vm: KernelHandle | null = null;
  #workspaceMount: Mount | null = null;
  #operations: Promise<unknown> = Promise.resolve();
  #generation = 0;
  #state: KernelRuntimeState = {
    status: "idle",
    stageLabel: "Not booted",
    stageStartedAt: null,
    downloadProgress: null,
    cpus: 1,
    memoryMiB: 0,
    jit: true,
    worker: true,
    transport: "none",
  };
  readonly #listeners = new Set<(state: KernelRuntimeState) => void>();
  readonly #consoleListeners = new Set<(text: string) => void>();
  readonly #decoder = new TextDecoder();

  get vm(): KernelHandle | null {
    return this.#vm;
  }

  get state(): KernelRuntimeState {
    return this.#state;
  }

  onStateChange(listener: (state: KernelRuntimeState) => void): () => void {
    this.#listeners.add(listener);
    listener(this.#state);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  onConsoleOutput(listener: (text: string) => void): () => void {
    this.#consoleListeners.add(listener);
    return () => {
      this.#consoleListeners.delete(listener);
    };
  }

  #setState(patch: Partial<KernelRuntimeState>): void {
    this.#state = { ...this.#state, ...patch };
    for (const listener of this.#listeners) {
      listener(this.#state);
    }
  }

  /** Updates the visible stage and resets its timer only when the label actually changes. */
  #setStage(stageLabel: string, patch: Partial<KernelRuntimeState> = {}): void {
    const stageChanged = this.#state.stageLabel !== stageLabel;
    this.#setState({
      stageLabel,
      ...(stageChanged ? { stageStartedAt: Date.now(), downloadProgress: null } : {}),
      ...patch,
    });
  }

  boot(
    initialWorkspace: WorkspaceBackend,
    caps: BrowserCapabilities,
    settings?: Partial<MachineSettings> | null,
  ): Promise<KernelHandle> {
    const generation = ++this.#generation;
    return this.#enqueue(() => this.#boot(initialWorkspace, caps, settings, generation));
  }

  #enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#operations.then(operation, operation);
    this.#operations = result.catch(() => undefined);
    return result;
  }

  async #boot(
    initialWorkspace: WorkspaceBackend,
    caps: BrowserCapabilities,
    settings: Partial<MachineSettings> | null | undefined,
    generation: number,
  ): Promise<KernelHandle> {
    const checkCurrent = () => {
      if (generation !== this.#generation) throw new Error("Boot superseded");
    };
    checkCurrent();
    if (this.#vm) return this.#vm;
    if (!caps.support.ok) {
      const msg = `Browser missing required WebAssembly features: ${caps.support.problems.join(", ")}`;
      this.#setState({ status: "error", stageLabel: "Unsupported browser", errorMessage: msg });
      throw new Error(msg);
    }

    const hwConcurrency = typeof navigator !== "undefined" ? navigator.hardwareConcurrency : 4;
    const deviceMemoryGb =
      typeof navigator !== "undefined"
        ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
        : undefined;

    const resolved = resolveMachineSettings(settings, {
      hardwareConcurrency: hwConcurrency,
      deviceMemoryGb,
      smpBlocked: caps.smpBlocker !== undefined,
    });

    const memoryFallbackMiB =
      resolved.memoryMiB > 512
        ? [2048, 1024, 512, 256].filter((m) => m < resolved.memoryMiB)
        : undefined;

    this.#setState({
      status: "booting",
      stageLabel: "Starting Linux kernel worker…",
      stageStartedAt: Date.now(),
      downloadProgress: null,
      cpus: resolved.cpus,
      jit: resolved.jit,
      worker: resolved.worker,
      errorMessage: undefined,
    });

    const imageUrlOptions = {
      baseUrl: import.meta.env.VITE_IMAGES_BASE_URL,
      isProd: import.meta.env.PROD,
    };

    const dataDiskSpec: DiskSpec = {
      kind: "data",
      template: "bundled",
      backend: caps.opfsBlockedReason ? "idb" : "opfs",
    };

    const toolchainDiskSpec: DiskSpec = {
      kind: "http",
      url: resolveImageAssetUrl("/toolchains/arduino-avr-esp32.erofs", imageUrlOptions),
      readOnly: true,
      prefetch: false,
    };

    let vm: KernelHandle | null = null;
    try {
      const { createKernel } = await loadUnkernel();
      const rustUrl = resolveImageAssetUrl(RP2040_RUST_ASSET, imageUrlOptions);
      // Mark the Rust image optional instead of probing it with a sequential HEAD:
      // createKernel opens all disks in parallel and drops it if the image is absent.
      const disks: DiskSpec[] = [
        dataDiskSpec,
        toolchainDiskSpec,
        { kind: "http", url: rustUrl, readOnly: true, prefetch: false, optional: true },
        {
          kind: "http",
          url: resolveImageAssetUrl(BUILD_CACHE_ASSET, imageUrlOptions),
          readOnly: true,
          prefetch: false,
          optional: true,
        },
      ];
      checkCurrent();
      vm = await createKernel({
        worker: resolved.worker,
        cpus: resolved.cpus,
        jit: resolved.jit,
        distro: resolveImageAssetUrl("/distros/debian.erofs", imageUrlOptions),
        disks,
        serial: true,
        usb: true,
        memoryMiB: resolved.memoryMiB,
        ...(memoryFallbackMiB && memoryFallbackMiB.length > 0 ? { memoryFallbackMiB } : {}),
        mounts: {
          "/workspace": initialWorkspace.fs,
        },
        onProgress: (p) => {
          if (generation !== this.#generation) return;
          if (p.stage === "download") {
            const label =
              p.what === "initrd" ? "Downloading Linux initramfs…" : "Downloading Linux kernel…";
            this.#setStage(label, {
              downloadProgress: { loadedBytes: p.loaded, totalBytes: p.total },
            });
            return;
          }
          const labels: Record<string, string> = {
            compile: "Compiling Wasm kernel…",
            worker: "Launching kernel worker…",
            memory: "Allocating guest memory…",
            instantiate: "Instantiating kernel…",
            compiled: "Kernel compiled",
            start: "Booting Debian arm64…",
          };
          this.#setStage(labels[p.stage] ?? `Booting (${p.stage})…`);
        },
        onOutput: (bytes) => {
          const text = this.#decoder.decode(bytes, { stream: true });
          for (const listener of this.#consoleListeners) {
            listener(text);
          }
        },
      });

      checkCurrent();
      let exited = false;
      void vm.exited.then(() => {
        exited = true;
      });
      this.#setStage("Mounting embedded toolchains…");
      await this.#mountToolchains(vm);
      checkCurrent();
      if (exited) throw new Error("Kernel exited during boot");

      const stats = vm.stats();
      this.#vm = vm;
      this.#workspaceMount = vm.mounts.get("/workspace") ?? null;
      this.#setState({
        status: "ready",
        stageLabel: "Ready",
        stageStartedAt: null,
        downloadProgress: null,
        cpus: stats.cpus ?? resolved.cpus,
        memoryMiB: vm.memoryMiB,
        jit: resolved.jit,
        worker: resolved.worker,
        transport: vm.transport,
      });

      const readyVm = vm;
      void readyVm.exited.then((res) => {
        if (this.#vm === readyVm) {
          this.#vm = null;
          this.#workspaceMount = null;
          this.#setState({
            status: "idle",
            stageLabel: `Exited (${res.kind}:${res.code})`,
            stageStartedAt: null,
            downloadProgress: null,
          });
        }
      });

      return vm;
    } catch (err) {
      if (vm) await vm.stop({ code: 1, reason: "Boot failed" }).catch(() => undefined);
      const msg = describeBootError(err instanceof Error ? err.message : String(err));
      if (generation === this.#generation) {
        this.#setState({
          status: "error",
          stageLabel: "Boot failed",
          stageStartedAt: null,
          downloadProgress: null,
          errorMessage: msg,
        });
      }
      throw err;
    }
  }

  async #mountToolchains(vm: KernelHandle): Promise<void> {
    // Run root mount setup under a single sudo invocation to avoid repeated sudo/PAM forks
    // during cold Wasm boot, and stop scanning block devices once both labels are found.
    const res = await vm.exec("bash", [
      "-lc",
      `set -eu
       sudo bash -ec '
         mkdir -p /opt/toolchains /var/cache/embed-ide /tmp/arduino-user /tmp/arduino-dl
         chown -R user:user /var/cache/embed-ide /tmp/arduino-user /tmp/arduino-dl
         if ! mountpoint -q /opt/toolchains 2>/dev/null; then
           FOUND=""
           CACHE_DEV=""
           for b in /sys/class/block/wd*; do
             [ -e "$b" ] || continue
             dev=/dev/\${b##*/}
             lbl=$(dd if="$dev" bs=8 skip=136 count=2 2>/dev/null | tr -d "\\0" || true)
             case "$lbl" in
               embedtc) FOUND="$dev" ;;
               ${BUILD_CACHE_LABEL}) CACHE_DEV="$dev" ;;
             esac
             [ -n "$FOUND" ] && [ -n "$CACHE_DEV" ] && break
           done
           if [ -z "$FOUND" ]; then
             echo "Could not locate embedtc toolchain block device" >&2
             exit 1
           fi
           mount -t erofs -o ro "$FOUND" /opt/toolchains
           if [ -n "$CACHE_DEV" ]; then
             mkdir -p ${BUILD_CACHE_DIR}
             mount -t erofs -o ro "$CACHE_DEV" ${BUILD_CACHE_DIR} || true
           fi
         fi
       '
       test -x /opt/toolchains/bin/arduino-cli
       mkdir -p /tmp/arduino-data
       for f in /opt/toolchains/arduino15/*; do
         [ -e "$f" ] || continue
         ln -sfn "$f" "/tmp/arduino-data/$(basename "$f")"
       done
       if [ ! -e /tmp/arduino-data/library_index.json ]; then
         printf '{"libraries":[]}\n' > /tmp/arduino-data/library_index.json
       fi`,
    ]);
    if (res.exitCode !== 0) {
      throw new Error(`Failed to mount /opt/toolchains:\n${res.stdout}\n${res.stderr}`);
    }
  }

  async mountWorkspace(workspace: WorkspaceBackend): Promise<void> {
    if (!this.#vm) return;
    if (this.#workspaceMount) {
      await this.#workspaceMount.unmount();
      this.#workspaceMount = null;
    }
    this.#workspaceMount = await this.#vm.mount("/workspace", workspace.fs);
  }

  shutdown(): Promise<void> {
    ++this.#generation;
    return this.#enqueue(() => this.#shutdown());
  }

  async #shutdown(): Promise<void> {
    const vm = this.#vm;
    if (!vm) {
      this.#setState({
        status: "idle",
        stageLabel: "Stopped",
        stageStartedAt: null,
        downloadProgress: null,
        errorMessage: undefined,
      });
      return;
    }
    this.#vm = null;
    this.#workspaceMount = null;
    this.#setState({
      status: "idle",
      stageLabel: "Stopping",
      stageStartedAt: null,
      downloadProgress: null,
    });
    await vm.sync().catch(() => false);
    await vm.stop({ code: 0, reason: "User shutdown" }).catch(() => undefined);
    this.#setState({
      status: "idle",
      stageLabel: "Stopped",
      stageStartedAt: null,
      downloadProgress: null,
    });
  }

  reboot(
    workspace: WorkspaceBackend,
    caps: BrowserCapabilities,
    settings: Partial<MachineSettings> | null,
  ): Promise<KernelHandle> {
    const generation = ++this.#generation;
    return this.#enqueue(async () => {
      await this.#shutdown();
      return this.#boot(workspace, caps, settings, generation);
    });
  }
}
