import { workspacePath, toGuestPath } from "../fs/guest-path.ts";
import type { KernelHandle } from "unkernel/web";
import { bindBuildAbort } from "../kernel/build-abort.ts";
import { shellQuote } from "../lsp/paths.ts";
import { RUST_TARGET_CACHE_DIR } from "./build-cache.ts";
import { prepareCargoDependencies } from "./cargo-dependencies.ts";

export const RP2040_ZERO_BOARD = { fqbn: "rp2040-zero", name: "Waveshare RP2040-Zero" };
export const RP2040_RUST_TARGET = "thumbv6m-none-eabi";
export const RP2040_RUST_VERSION = "1.94.0";
export const RP2040_RUST_HOST = "aarch64-unknown-linux-gnu";
export const RP2040_RUST_ASSET = `/toolchains/rp2040-rust-${RP2040_RUST_VERSION}-arm64-v2.erofs`;
export const RP2040_RUST_DIR = "/opt/rp2040-rust";
export const RP2040_RUST_CACHE_ROOT = "/var/cache/embed-ide/rp2040-rust";
export const RP2040_RUST_CARGO_HOME = `${RP2040_RUST_CACHE_ROOT}/cargo-home`;
export const RP2040_RUST_TARGET_DIR = `${RP2040_RUST_CACHE_ROOT}/target`;
const FALLBACK_TARGET_DIR = "/tmp/embed-ide-rp2040-target";
const MIN_NEW_TARGET_FREE_KB = 256 * 1024;
const MIN_EXISTING_TARGET_FREE_KB = 32 * 1024;
const TOOLCHAIN_DIR = RP2040_RUST_DIR;
const CARGO_HOME = RP2040_RUST_CARGO_HOME;
const CARGO = `${TOOLCHAIN_DIR}/bin/cargo`;
const CONVERTER = `${TOOLCHAIN_DIR}/bin/elf2uf2-rs`;

export function findCargoManifest(
  activePath: string | null,
  files: readonly string[],
): string | null {
  let dir = activePath?.slice(0, activePath.lastIndexOf("/")) ?? "";
  while (true) {
    const manifest = `${dir}/Cargo.toml`;
    if (files.includes(manifest)) return manifest;
    if (!dir) return null;
    dir = dir.slice(0, dir.lastIndexOf("/"));
  }
}

async function syncVmBestEffort(vm: KernelHandle): Promise<void> {
  if (typeof vm.sync !== "function") return;
  await vm.sync({ timeout: 5000 }).catch(() => false);
}

function parseTargetDir(stdout: string): string {
  for (const line of stdout.split("\n")) {
    if (line.startsWith("target=")) {
      const value = line.slice("target=".length).trim();
      if (value) return value;
    }
  }
  return RP2040_RUST_TARGET_DIR;
}

async function ensureToolchain(
  vm: KernelHandle,
  signal?: AbortSignal,
): Promise<{ targetDir: string }> {
  signal?.throwIfAborted();
  const result = await vm.exec(
    "bash",
    [
      "-c",
      `set -eu
dir=${shellQuote(TOOLCHAIN_DIR)}
cache_root=${shellQuote(RP2040_RUST_CACHE_ROOT)}
cargo_home=${shellQuote(CARGO_HOME)}
target_dir=${shellQuote(RP2040_RUST_TARGET_DIR)}
fallback_target_dir=${shellQuote(FALLBACK_TARGET_DIR)}
target_cache=${shellQuote(RUST_TARGET_CACHE_DIR)}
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
mkdir -p "$cargo_home"
if [ ! -f "$cargo_home/config.toml" ]; then
  cp "$dir/cargo-home/config.toml" "$cargo_home/config.toml"
fi
if [ -d "$cargo_home/vendor" ]; then
  rm -rf "$cargo_home/vendor"/.crate-*
  find "$cargo_home/vendor" -maxdepth 1 -type l ! -exec test -e {} \\; -delete
  for crate in "$dir/cargo-home/vendor"/*; do
    [ -d "$crate" ] || continue
    name=\${crate##*/}
    [ -e "$cargo_home/vendor/$name" ] || ln -s "$crate" "$cargo_home/vendor/$name"
  done
fi
avail_kb=$(df -Pk "$cache_root" 2>/dev/null | awk 'NR==2 {print $4}' || echo 0)
if [ "\${avail_kb:-0}" -ge ${MIN_NEW_TARGET_FREE_KB} ] || { [ -d "$target_dir" ] && [ "\${avail_kb:-0}" -ge ${MIN_EXISTING_TARGET_FREE_KB} ]; }; then
  :
else
  target_dir=$fallback_target_dir
fi
# Start with the starter's crates compiled. Cargo compiles again what doesn't match.
if [ ! -e "$target_dir" ] && [ -d "$target_cache" ]; then
  rm -rf "$target_dir.seed"
  { cp -a "$target_cache" "$target_dir.seed" && mv "$target_dir.seed" "$target_dir"; } || rm -rf "$target_dir.seed"
fi
mkdir -p "$target_dir"
printf 'target=%s\\n' "$target_dir"`,
    ],
    { signal },
  );
  signal?.throwIfAborted();
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || "Could not mount the RP2040 Rust toolchain.");
  }
  return { targetDir: parseTargetDir(result.stdout) };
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
  const { targetDir } = await ensureToolchain(vm, signal);

  const cwd = toGuestPath(workspacePath(manifest.slice(0, manifest.lastIndexOf("/"))));
  const env = {
    CARGO_HOME,
    CARGO_TARGET_DIR: targetDir,
    CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER: `${TOOLCHAIN_DIR}/bin/cc`,
    RUSTC: `${TOOLCHAIN_DIR}/bin/rustc`,
    PATH: `${TOOLCHAIN_DIR}/bin:${TOOLCHAIN_DIR}/lib/rustlib/${RP2040_RUST_HOST}/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
  };
  const installedCrates = await prepareCargoDependencies(vm, {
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
  if (installedCrates > 0) {
    await syncVmBestEffort(vm);
    signal?.throwIfAborted();
  }
  const proc = await vm.spawn(
    CARGO,
    [
      "build",
      "--offline",
      "--release",
      "--target",
      RP2040_RUST_TARGET,
      "--jobs",
      String(cpus),
      "--message-format=json-render-diagnostics",
    ],
    {
      pty: false,
      cwd,
      env,
      signal,
    },
  );
  const cleanup = bindBuildAbort(proc, signal);

  const decoder = new TextDecoder();
  let stdout: string;
  let end: Awaited<typeof proc.ended>;
  try {
    [stdout, end] = await Promise.all([
      new Response(proc.stdout).text(),
      proc.ended,
      proc.stderr.pipeTo(
        new WritableStream({
          write: (chunk) => onLog(decoder.decode(chunk, { stream: true })),
          close: () => onLog(decoder.decode()),
        }),
      ),
    ]);
  } finally {
    cleanup();
  }
  signal?.throwIfAborted();
  if (targetDir === RP2040_RUST_TARGET_DIR) {
    await syncVmBestEffort(vm);
    signal?.throwIfAborted();
  }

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
    if (
      message.reason === "compiler-artifact" &&
      message.executable &&
      message.target?.kind.includes("bin")
    ) {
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
