import type { KernelHandle } from "unkernel/web";
import { bindBuildAbort } from "../kernel/build-abort.ts";
import { shellQuote } from "../lsp/paths.ts";
import { prepareCargoDependencies } from "./cargo-dependencies.ts";

export const RP2040_ZERO_BOARD = { fqbn: "rp2040-zero", name: "Waveshare RP2040-Zero" };
export const RP2040_RUST_TARGET = "thumbv6m-none-eabi";
export const RP2040_RUST_VERSION = "1.94.0";
export const RP2040_RUST_HOST = "aarch64-unknown-linux-gnu";
export const RP2040_RUST_ASSET = `/toolchains/rp2040-rust-${RP2040_RUST_VERSION}-arm64-v2.erofs`;
export const RP2040_RUST_DIR = "/opt/rp2040-rust";
const TOOLCHAIN_DIR = RP2040_RUST_DIR;
const CARGO_HOME = "/tmp/embed-ide-rp2040-cargo";
const CARGO = `${TOOLCHAIN_DIR}/bin/cargo`;
const CONVERTER = `${TOOLCHAIN_DIR}/bin/elf2uf2-rs`;

export function findCargoManifest(activePath: string | null, files: readonly string[]): string | null {
  let dir = activePath?.slice(0, activePath.lastIndexOf("/")) ?? "";
  while (true) {
    const manifest = `${dir}/Cargo.toml`;
    if (files.includes(manifest)) return manifest;
    if (!dir) return null;
    dir = dir.slice(0, dir.lastIndexOf("/"));
  }
}

async function ensureToolchain(vm: KernelHandle, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const result = await vm.exec("bash", ["-c", `set -eu
dir=${shellQuote(TOOLCHAIN_DIR)}
if ! mountpoint -q "$dir"; then
  for b in /sys/class/block/wd*; do
    [ -e "$b" ] || continue
    dev=/dev/\${b##*/}
    label=$(sudo dd if="$dev" bs=8 skip=136 count=2 2>/dev/null | tr -d '\\0' || true)
    if [ "$label" = "embedrust" ]; then
      sudo mkdir -p "$dir"
      sudo mount -t erofs -o ro "$dev" "$dir"
      break
    fi
  done
fi
if [ ! -x "$dir/bin/cargo" ]; then
  echo "The RP2040 Rust toolchain image is unavailable. For local development, run pnpm build:toolchain:rust and restart the VM." >&2
  exit 1
fi
mkdir -p ${shellQuote(CARGO_HOME)}
if [ ! -f ${shellQuote(CARGO_HOME)}/config.toml ]; then
  cp "$dir/cargo-home/config.toml" ${shellQuote(CARGO_HOME)}/config.toml
fi`], { signal });
  signal?.throwIfAborted();
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || "Could not mount the RP2040 Rust toolchain.");
  }
}

export interface Uf2Artifact {
  path: string;
  filename: string;
}

export async function buildRp2040Rust(
  vm: KernelHandle,
  options: { manifest: string; cpus: number; onLog: (text: string) => void; signal?: AbortSignal },
): Promise<{ exitCode: number; artifact?: Uf2Artifact }> {
  const { manifest, cpus, onLog, signal } = options;
  await ensureToolchain(vm, signal);

  const cwd = `/workspace${manifest.slice(0, manifest.lastIndexOf("/"))}`;
  const env = {
    CARGO_HOME,
    CARGO_TARGET_DIR: "/tmp/embed-ide-rp2040-target",
    CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER: `${TOOLCHAIN_DIR}/bin/cc`,
    RUSTC: `${TOOLCHAIN_DIR}/bin/rustc`,
    PATH: `${TOOLCHAIN_DIR}/bin:${TOOLCHAIN_DIR}/lib/rustlib/${RP2040_RUST_HOST}/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
  };
  await prepareCargoDependencies(vm, {
    cargo: CARGO,
    cargoHome: CARGO_HOME,
    bundledVendor: `${TOOLCHAIN_DIR}/cargo-home/vendor`,
    target: RP2040_RUST_TARGET,
    cwd,
    env,
    onLog,
    signal,
  });
  signal?.throwIfAborted();
  const proc = await vm.spawn(CARGO, [
    "build", "--offline", "--release", "--target", RP2040_RUST_TARGET,
    "--jobs", String(cpus), "--message-format=json-render-diagnostics",
  ], {
    pty: false,
    cwd,
    env,
    signal,
  });
  const cleanup = bindBuildAbort(proc, signal);

  const decoder = new TextDecoder();
  let stdout: string;
  let end: Awaited<typeof proc.ended>;
  try {
    [stdout, end] = await Promise.all([
    new Response(proc.stdout).text(),
    proc.ended,
    proc.stderr.pipeTo(new WritableStream({
      write: (chunk) => onLog(decoder.decode(chunk, { stream: true })),
      close: () => onLog(decoder.decode()),
    })),
    ]);
  } finally {
    cleanup();
  }
  signal?.throwIfAborted();

  const executables = new Set<string>();
  for (const line of stdout.split("\n")) {
    if (!line) continue;
    const message = JSON.parse(line) as {
      reason: string;
      executable?: string;
      target?: { kind: string[] };
      message?: { rendered?: string };
    };
    if (message.reason === "compiler-message" && message.message?.rendered) {
      onLog(message.message.rendered);
    }
    if (message.reason === "compiler-artifact" && message.executable && message.target?.kind.includes("bin")) {
      executables.add(message.executable);
    }
  }
  if (end.type !== "exit") return { exitCode: 1 };
  if (end.code !== 0) return { exitCode: end.code };
  const executable = [...executables][0];
  if (executables.size !== 1 || !executable) {
    throw new Error("The Cargo project must build exactly one firmware binary.");
  }

  const path = `${executable}.uf2`;
  const converted = await vm.exec(CONVERTER, [executable, path], { signal });
  signal?.throwIfAborted();
  onLog(converted.stdout + converted.stderr);
  if (converted.exitCode !== 0) return { exitCode: converted.exitCode ?? 1 };
  return { exitCode: 0, artifact: { path, filename: path.slice(path.lastIndexOf("/") + 1) } };
}
