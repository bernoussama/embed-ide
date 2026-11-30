import {
  checkSupport,
  createKernel,
  opfsBlocker,
  webCpuBlocker,
  webSerialBlocker,
  type DiskSpec,
  type KernelHandle,
  type Mount,
  type SupportReport,
} from "unkernel/web";
import type { WorkspaceBackend } from "../fs/workspace.ts";

export type RuntimeStatus = "idle" | "booting" | "ready" | "error";

export interface BrowserCapabilities {
  support: SupportReport;
  smpBlocker: string | undefined;
  opfsBlockedReason: string | undefined;
  serialBlockedReason: string | undefined;
  hasDirectoryPicker: boolean;
  canEditAndCompile: boolean;
  canFlashHardware: boolean;
}

export interface KernelRuntimeState {
  status: RuntimeStatus;
  stageLabel: string;
  cpus: number;
  memoryMiB: number;
  transport: string;
  errorMessage?: string;
}

export async function detectBrowserCapabilities(): Promise<BrowserCapabilities> {
  const support = await checkSupport();
  const smpBlocker = webCpuBlocker({ worker: true });
  const opfsBlockedReason = opfsBlocker();
  const serialBlockedReason = webSerialBlocker();
  const hasDirectoryPicker =
    typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";

  return {
    support,
    smpBlocker,
    opfsBlockedReason: opfsBlockedReason ?? undefined,
    serialBlockedReason,
    hasDirectoryPicker,
    canEditAndCompile: support.ok,
    canFlashHardware: support.ok && serialBlockedReason === undefined,
  };
}

export class EmbeddedKernelRuntime {
  #vm: KernelHandle | null = null;
  #workspaceMount: Mount | null = null;
  #state: KernelRuntimeState = {
    status: "idle",
    stageLabel: "Not booted",
    cpus: 1,
    memoryMiB: 0,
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

  async boot(initialWorkspace: WorkspaceBackend, caps: BrowserCapabilities): Promise<KernelHandle> {
    if (this.#vm) return this.#vm;
    if (!caps.support.ok) {
      const msg = `Browser missing required WebAssembly features: ${caps.support.problems.join(", ")}`;
      this.#setState({ status: "error", stageLabel: "Unsupported browser", errorMessage: msg });
      throw new Error(msg);
    }

    const desiredCpus =
      caps.smpBlocker === undefined
        ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 2))
        : 1;

    this.#setState({
      status: "booting",
      stageLabel: "Starting Linux kernel worker...",
      cpus: desiredCpus,
      errorMessage: undefined,
    });

    const dataDiskSpec: DiskSpec = {
      kind: "data",
      template: "bundled",
      backend: caps.opfsBlockedReason ? "idb" : "opfs",
    };

    const toolchainDiskSpec: DiskSpec = {
      kind: "http",
      url: "/toolchains/arduino-avr-esp32.erofs",
      readOnly: true,
      prefetch: false,
    };

    try {
      const vm = await createKernel({
        worker: true,
        cpus: desiredCpus,
        distro: "/distros/debian.erofs",
        disks: [dataDiskSpec, toolchainDiskSpec],
        serial: true,
        memoryMiB: 2048,
        mounts: {
          "/workspace": initialWorkspace.fs,
        },
        onProgress: (p) => {
          const labels: Record<string, string> = {
            download: "Downloading Linux kernel...",
            compile: "Compiling Wasm kernel...",
            worker: "Launching kernel worker...",
            memory: "Allocating guest memory...",
            instantiate: "Instantiating kernel...",
            compiled: "Kernel compiled...",
            start: "Booting Debian arm64...",
          };
          this.#setState({
            stageLabel: labels[p.stage] ?? `Booting (${p.stage})...`,
          });
        },
        onOutput: (bytes) => {
          const text = this.#decoder.decode(bytes, { stream: true });
          for (const listener of this.#consoleListeners) {
            listener(text);
          }
        },
      });

      this.#vm = vm;
      this.#workspaceMount = vm.mounts.get("/workspace") ?? null;

      this.#setState({ stageLabel: "Mounting embedded toolchains..." });
      await this.#mountToolchains(vm);

      const stats = vm.stats();
      this.#setState({
        status: "ready",
        stageLabel: "Ready",
        cpus: stats.cpus ?? desiredCpus,
        memoryMiB: vm.memoryMiB,
        transport: vm.transport,
      });

      void vm.exited.then((res) => {
        if (this.#vm === vm) {
          this.#vm = null;
          this.#workspaceMount = null;
          this.#setState({
            status: "idle",
            stageLabel: `Exited (${res.kind}:${res.code})`,
          });
        }
      });

      return vm;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.#setState({ status: "error", stageLabel: "Boot failed", errorMessage: msg });
      throw err;
    }
  }

  async #mountToolchains(vm: KernelHandle): Promise<void> {
    const res = await vm.exec("bash", [
      "-lc",
      `set -eu
       sudo mkdir -p /opt/toolchains /var/cache/embed-ide /tmp/arduino-user /tmp/arduino-dl
       sudo chown -R user:user /var/cache/embed-ide /tmp/arduino-user /tmp/arduino-dl
       if ! mountpoint -q /opt/toolchains 2>/dev/null; then
         FOUND=""
         for b in /sys/class/block/wd*; do
           [ -e "$b" ] || continue
           dev=/dev/\${b##*/}
           lbl=$(sudo dd if="$dev" bs=8 skip=136 count=2 2>/dev/null | tr -d '\\0' || true)
           if [ "$lbl" = "embedtc" ]; then
             FOUND="$dev"
             break
           fi
         done
         if [ -z "$FOUND" ]; then
           echo "Could not locate embedtc toolchain block device" >&2
           exit 1
         fi
         sudo mount -t erofs -o ro "$FOUND" /opt/toolchains
       fi
       test -x /opt/toolchains/bin/arduino-cli`,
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

  async shutdown(): Promise<void> {
    const vm = this.#vm;
    if (!vm) return;
    await vm.sync().catch(() => false);
    await vm.stop({ code: 0, reason: "User shutdown" }).catch(() => undefined);
    this.#vm = null;
    this.#workspaceMount = null;
    this.#setState({ status: "idle", stageLabel: "Stopped" });
  }
}
