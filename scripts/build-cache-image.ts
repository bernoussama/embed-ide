/**
 * Builds public/toolchains/build-cache-*.erofs: for each ESP32 board a compiled
 * core and a precompiled Arduino.h, and for Rust the starter's compiled crates.
 *
 * It builds the starter projects with the app's own build code in the same VM,
 * so flags and paths match. Needs Docker and the images in public/. Finished
 * parts in tmp/build-cache/<image name> are kept, so a stopped run continues
 * where it was and a new image name starts from nothing.
 *
 *   node scripts/build-cache-image.ts
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { createKernel, MemoryFs, type KernelHandle } from "unkernel/node";
import { STARTER_BLINK_ESP32 } from "../src/fs/starter-files.ts";
import { createRp2040ZeroStarterFiles } from "../src/fs/rp2040-zero-starter.ts";
import { ArduinoCliAdapter } from "../src/toolchain/arduino-cli.ts";
import {
  boardCacheDir,
  BUILD_CACHE_ASSET,
  BUILD_CACHE_DIR,
  BUILD_CACHE_LABEL,
  RUST_TARGET_CACHE_DIR,
} from "../src/toolchain/build-cache.ts";
import { buildRp2040Rust, RP2040_RUST_ASSET } from "../src/toolchain/rp2040-rust.ts";

const CPUS = 4;
const ESP32_BOARDS = ["esp32:esp32:esp32", "esp32:esp32:esp32s3", "esp32:esp32:esp32c3"];
const TOOLCHAIN_ASSET = "/toolchains/arduino-avr-esp32.erofs";
const stage = path.resolve("tmp/build-cache", path.basename(BUILD_CACHE_ASSET, ".erofs"));

const log = (text: string) => void process.stdout.write(text);

function workspace(files: Iterable<[string, string]>): MemoryFs {
  const fs = new MemoryFs();
  for (const [file, contents] of files) {
    fs.mkdirp(path.posix.dirname(`/${file}`));
    fs.writeFile(`/${file}`, contents);
  }
  return fs;
}

async function withVm(files: MemoryFs, use: (vm: KernelHandle) => Promise<void>): Promise<void> {
  const vm = await createKernel({
    worker: true,
    cpus: CPUS,
    memoryMiB: 2048,
    distro: path.resolve("public/distros/debian.erofs"),
    disks: [
      { kind: "file", path: path.resolve(`public${TOOLCHAIN_ASSET}`), readOnly: true },
      { kind: "file", path: path.resolve(`public${RP2040_RUST_ASSET}`), readOnly: true },
    ],
    mounts: { "/workspace": files },
  });
  try {
    await run(
      vm,
      `sudo mkdir -p /opt/toolchains /var/cache/embed-ide
sudo chown user:user /var/cache/embed-ide
for dev in /dev/wd*; do
  label=$(sudo dd if="$dev" bs=8 skip=136 count=2 2>/dev/null | tr -d '\\0')
  if [ "$label" = embedtc ]; then sudo mount -t erofs -o ro "$dev" /opt/toolchains; fi
done
test -x /opt/toolchains/bin/arduino-cli`,
    );
    await use(vm);
  } finally {
    await vm.stop({ code: 0, reason: "Done" });
  }
}

async function run(vm: KernelHandle, script: string): Promise<void> {
  const result = await vm.exec("bash", ["-c", `set -e\n${script}`]);
  log(result.stdout + result.stderr);
  if (result.exitCode !== 0) throw new Error(`Failed in the VM:\n${script}`);
}

/** Copies the VM's `source` to where `guestTarget` belongs in the image. */
async function save(
  vm: KernelHandle,
  source: string,
  guestTarget: string,
  tarArgs: string[] = [],
): Promise<void> {
  const target = path.join(stage, path.posix.relative(BUILD_CACHE_DIR, guestTarget));
  const tar = await vm.spawn("tar", [...tarArgs, "-cf", "-", "-C", source, "."], { pty: false });
  const [archive, end] = await Promise.all([new Response(tar.stdout).arrayBuffer(), tar.ended]);
  if (end.type !== "exit" || end.code !== 0) throw new Error(`Could not read ${source}`);
  rmSync(`${target}.partial`, { recursive: true, force: true });
  mkdirSync(`${target}.partial`, { recursive: true });
  execFileSync("tar", ["-xf", "-", "-C", `${target}.partial`], { input: new Uint8Array(archive) });
  renameSync(`${target}.partial`, target);
}

const isSaved = (guestPath: string) =>
  existsSync(path.join(stage, path.posix.relative(BUILD_CACHE_DIR, guestPath)));

async function buildEsp32(fqbn: string): Promise<void> {
  const cacheDir = boardCacheDir(fqbn);
  if (isSaved(`${cacheDir}/pch`)) return;
  const name = "blink-esp32";
  await withVm(workspace([[`${name}/${name}.ino`, STARTER_BLINK_ESP32]]), async (vm) => {
    const build = await new ArduinoCliAdapter().compile(vm, {
      projectKey: "cache",
      sketchPath: `/${name}`,
      fqbn,
      cpus: CPUS,
      onLog: log,
    });
    if (build.exitCode !== 0) throw new Error(`The ${fqbn} build failed.`);
    if (!isSaved(`${cacheDir}/core`)) {
      await save(vm, `${build.buildPath}/core`, `${cacheDir}/core`);
    }

    // Reuse the sketch's own compile command, so that g++ accepts the result.
    // The wrapper is for when Arduino.h is included again, which reads the file.
    await run(
      vm,
      `mkdir /tmp/pch
/opt/toolchains/bin/python3 - ${build.buildPath}/compile_commands.json <<'PY'
import json, subprocess, sys
entry = next(e for e in json.load(open(sys.argv[1])) if e["file"].endswith(".ino.cpp"))
args = entry["arguments"]
args = args[: args.index(entry["file"])]
core = next(a[2:] for a in args if a.startswith("-I") and "/cores/" in a)
args.remove("-c")
subprocess.run(
    [*args, "-x", "c++-header", f"{core}/Arduino.h", "-o", "/tmp/pch/Arduino.h.gch"],
    cwd=entry["directory"],
    check=True,
)
PY
rm -f /tmp/pch/*.d
echo '#include_next <Arduino.h>' > /tmp/pch/Arduino.h
ls -l /tmp/pch`,
    );
    await save(vm, "/tmp/pch", `${cacheDir}/pch`);
  });
}

async function buildRust(): Promise<void> {
  if (isSaved(RUST_TARGET_CACHE_DIR)) return;
  const files = createRp2040ZeroStarterFiles();
  await withVm(workspace(files), async (vm) => {
    const build = await buildRp2040Rust(vm, { manifest: "/Cargo.toml", cpus: CPUS, onLog: log });
    if (!build.artifact) throw new Error("The Rust build failed.");
    // <target>/thumbv6m-none-eabi/release/<firmware>.uf2
    const target = path.posix.resolve(build.artifact.path, "../../..");
    // The starter's own output is always built again: its sources are newer.
    await save(vm, target, RUST_TARGET_CACHE_DIR, ["--exclude=*rp2040[-_]zero[-_]blink*"]);
  });
}

function pack(): void {
  const output = path.resolve(`public${BUILD_CACHE_ASSET}`);
  const image = `.build-cache-${process.pid}.erofs`;
  execFileSync(
    "docker",
    [
      "run",
      "--rm",
      "-v",
      `${stage}:/src:ro`,
      "-v",
      `${path.dirname(output)}:/out`,
      "debian:trixie-slim",
      "bash",
      "-ec",
      `apt-get update -qq && apt-get install -y -qq erofs-utils >/dev/null
mkfs.erofs -zzstd,level=9 -C131072 -L ${BUILD_CACHE_LABEL} --force-uid=1000 --force-gid=1000 --preserve-mtime /out/${image} /src
chown ${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000} /out/${image}`,
    ],
    { stdio: "inherit" },
  );
  renameSync(path.join(path.dirname(output), image), output);
  log(`Wrote ${output} (${(statSync(output).size / 1024 ** 2).toFixed(1)} MiB)\n`);
}

mkdirSync(stage, { recursive: true });
await buildRust();
for (const fqbn of ESP32_BOARDS) await buildEsp32(fqbn);
pack();
