import { spawn } from "node:child_process";
import { copyFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createKernel, fetchDistro, MemoryFs } from "unkernel/node";

const BLINK_AVR = `#include <Arduino.h>

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(200);
  digitalWrite(LED_BUILTIN, LOW);
  delay(200);
}
`;

const BLINK_ESP32 = `#include <Arduino.h>

#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(200);
  digitalWrite(LED_BUILTIN, LOW);
  delay(200);
}
`;

const PRUNED_ESP32_TOOLS = [
  "xtensa-esp-elf-gdb",
  "riscv32-esp-elf-gdb",
  "openocd-esp32",
  "esp32s2-libs",
  "esp32c5-libs",
  "esp32c6-libs",
  "esp32h2-libs",
  "esp32p4-libs",
  "esp32p4_es-libs",
  "esp32s31-libs",
];

const PRUNED_ARDUINO_TOOLS = ["dfu-util"];

async function dirSizeBytes(dir: string): Promise<number> {
  let total = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      total += await dirSizeBytes(full);
    } else if (entry.isFile()) {
      total += (await stat(full)).size;
    }
  }
  return total;
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

async function emptyToolVersionsKeepingStub(toolDir: string): Promise<void> {
  let versions;
  try {
    versions = await readdir(toolDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const v of versions) {
    if (!v.isDirectory()) continue;
    const versionPath = path.join(toolDir, v.name);
    await rm(versionPath, { recursive: true, force: true });
    await mkdir(versionPath, { recursive: true });
  }
}

async function runHostCommand(cmd: string, args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} exited with code ${code}`));
    });
  });
}

async function stageFromSpikeDisk(
  distroPath: string,
  diskPath: string,
  stageDir: string,
): Promise<void> {
  console.log("[build:toolchain] Booting unkernel on spike-data.img to prepare /opt/toolchains...");
  const vm = await createKernel({
    worker: true,
    cpus: 4,
    distro: distroPath,
    disks: [{ kind: "file", path: diskPath }],
    memoryMiB: 2048,
  });

  try {
    const prep = await vm.exec("bash", [
      "-lc",
      `set -eu
       sudo rm -rf /opt/toolchains/python /opt/toolchains/core-cache
       sudo mkdir -p /opt/toolchains/python/bin /opt/toolchains/python/lib/python3.13/site-packages /opt/toolchains/core-cache/arduino_avr_uno /opt/toolchains/core-cache/esp32_esp32_esp32
       sudo cp -L /usr/bin/python3.13 /opt/toolchains/python/bin/python3.13
       sudo cp -a /usr/lib/python3.13/. /opt/toolchains/python/lib/python3.13/
       sudo cp -a /usr/lib/python3/dist-packages/serial* /opt/toolchains/python/lib/python3.13/site-packages/
       for lib in $(ldd /usr/bin/python3.13 /usr/lib/python3.13/lib-dynload/*.so 2>/dev/null | awk '/=> \\//{print $3}' | sort -u); do
         case "$lib" in
           */libc.so.*|*/libm.so.*|*/libpthread.so.*|*/libdl.so.*|*/librt.so.*|*/libz.so.*) ;;
           *) sudo cp -L "$lib" /opt/toolchains/python/lib/ || true ;;
         esac
       done
       sudo tee /opt/toolchains/bin/python3 >/dev/null <<'SH'
#!/bin/sh
export PYTHONHOME=/opt/toolchains/python
export PYTHONPATH=/opt/toolchains/python/lib/python3.13/site-packages
export LD_LIBRARY_PATH="/opt/toolchains/python/lib\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
exec /opt/toolchains/python/bin/python3.13 "\$@"
SH
       sudo chmod +x /opt/toolchains/bin/python3 /opt/toolchains/python/bin/python3.13
       /opt/toolchains/bin/python3 -c "import serial; print('bundled python3 + pyserial OK')"
       if [ -d /var/cache/embed-ide/avr/core ]; then
         sudo cp -a /var/cache/embed-ide/avr/core /opt/toolchains/core-cache/arduino_avr_uno/core
       fi
       if [ -d /var/cache/embed-ide/esp32/core ]; then
         sudo cp -a /var/cache/embed-ide/esp32/core /opt/toolchains/core-cache/esp32_esp32_esp32/core
       fi
       sudo chown -R user:user /opt/toolchains`,
    ]);
    if (prep.exitCode !== 0) {
      throw new Error(`Preparing /opt/toolchains failed:\n${prep.stdout}\n${prep.stderr}`);
    }
    console.log(prep.stdout.trim());

    console.log(`[build:toolchain] Streaming /opt/toolchains to ${stageDir}...`);
    await rm(stageDir, { recursive: true, force: true });
    await mkdir(stageDir, { recursive: true });

    const excludeArgs = [
      "--exclude=./arduino15/staging",
      "--exclude=./arduino15/tmp",
      "--exclude=./arduino15/library_index.json",
      "--exclude=./arduino15/library_index.json.sig",
      "--exclude=./python/lib/python3.13/test",
      ...PRUNED_ESP32_TOOLS.map((t) => `--exclude=./arduino15/packages/esp32/tools/${t}/*/*`),
      ...PRUNED_ARDUINO_TOOLS.map((t) => `--exclude=./arduino15/packages/arduino/tools/${t}/*/*`),
    ];
    const tarProc = await vm.spawn(
      "tar",
      [...excludeArgs, "-cf", "-", "-C", "/opt/toolchains", "."],
      { pty: false },
    );
    const hostTar = spawn("tar", ["-xf", "-", "-C", stageDir], {
      stdio: ["pipe", "inherit", "inherit"],
    });

    const pump = (async () => {
      const reader = tarProc.stdout.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!hostTar.stdin.write(value)) {
            await new Promise<void>((res) => hostTar.stdin.once("drain", res));
          }
        }
      } finally {
        hostTar.stdin.end();
      }
    })();

    const stderrText = new Response(tarProc.stderr).text();
    const hostExit = new Promise<void>((resolve, reject) => {
      hostTar.on("error", reject);
      hostTar.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`host tar extract exited ${code}`));
      });
    });

    const [tarEnd] = await Promise.all([tarProc.ended, pump, hostExit]);
    const errOut = await stderrText;
    if (errOut.trim()) console.warn("[tar stderr]", errOut.trim());
    if (tarEnd.type !== "exit" || tarEnd.code !== 0) {
      throw new Error(`guest tar failed: ${JSON.stringify(tarEnd)}`);
    }
  } finally {
    await vm.sync();
    await vm.exec("sudo", ["poweroff"]).catch(() => {});
    await vm.exited;
  }
}

async function pruneStage(stageDir: string): Promise<void> {
  const before = await dirSizeBytes(stageDir);
  console.log(`[build:toolchain] Unpacked size before pruning: ${formatMiB(before)}`);

  await rm(path.join(stageDir, "arduino15/staging"), { recursive: true, force: true });
  await rm(path.join(stageDir, "arduino15/tmp"), { recursive: true, force: true });
  await rm(path.join(stageDir, "arduino15/library_index.json"), { force: true });
  await rm(path.join(stageDir, "arduino15/library_index.json.sig"), { force: true });
  await writeFile(
    path.join(stageDir, "arduino15/library_index.json"),
    '{"libraries":[]}\n',
    "utf8",
  );
  await rm(path.join(stageDir, "python/lib/python3.13/test"), { recursive: true, force: true });

  for (const tool of PRUNED_ESP32_TOOLS) {
    await emptyToolVersionsKeepingStub(path.join(stageDir, "arduino15/packages/esp32/tools", tool));
  }
  for (const tool of PRUNED_ARDUINO_TOOLS) {
    await emptyToolVersionsKeepingStub(
      path.join(stageDir, "arduino15/packages/arduino/tools", tool),
    );
  }

  const after = await dirSizeBytes(stageDir);
  console.log(`[build:toolchain] Unpacked size after pruning:  ${formatMiB(after)}`);
}

async function packErofs(stageDir: string, erofsPath: string): Promise<void> {
  await mkdir(path.dirname(erofsPath), { recursive: true });
  await rm(erofsPath, { force: true });
  const outDir = path.dirname(erofsPath);
  const outName = path.basename(erofsPath);

  console.log(
    `[build:toolchain] Packing ${erofsPath} via Docker erofs-utils (zstd level 9, -C131072, label=embedtc)...`,
  );
  await runHostCommand("docker", [
    "run",
    "--rm",
    "-v",
    `${stageDir}:/src:ro`,
    "-v",
    `${outDir}:/out`,
    "debian:trixie-slim",
    "bash",
    "-lc",
    `apt-get update -qq && apt-get install -y -qq erofs-utils >/dev/null && mkfs.erofs -zzstd,level=9 -C131072 -L embedtc --force-uid=1000 --force-gid=1000 --preserve-mtime /out/${outName} /src`,
  ]);
  const st = await stat(erofsPath);
  console.log(`[build:toolchain] Packed ${erofsPath}: ${formatMiB(st.size)}`);
}

async function verifyOfflineCompile(distroPublicPath: string, erofsPath: string): Promise<void> {
  console.log(
    "[build:toolchain] Verifying 100% OFFLINE compilation on stock Debian + read-only embedtc EROFS...",
  );
  const workspaceFs = new MemoryFs({
    "blink-avr": { "blink-avr.ino": BLINK_AVR },
    "custom-esp32": { "custom-esp32.ino": BLINK_ESP32 },
  });

  const vm = await createKernel({
    worker: true,
    cpus: 4,
    distro: distroPublicPath,
    disks: [{ kind: "file", path: erofsPath, readOnly: true }],
    memoryMiB: 2048,
    mounts: { "/workspace": workspaceFs },
  });

  try {
    const mountRes = await vm.exec("bash", [
      "-lc",
      `set -eu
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
       test -n "$FOUND" || { echo "embedtc block device not found"; exit 1; }
       sudo mkdir -p /opt/toolchains /var/cache/embed-ide
       sudo chown -R user:user /var/cache/embed-ide
       sudo mount -t erofs -o ro "$FOUND" /opt/toolchains
       export PATH="/opt/toolchains/bin:$PATH"
       python3 -c "import serial; print('offline python3+pyserial OK')"
       ESPTOOL=$(find /opt/toolchains/arduino15/packages/esp32/tools/esptool_py -name esptool -type f | head -n 1)
       "$ESPTOOL" version
       AVRDUDE=$(find /opt/toolchains/arduino15/packages/arduino/tools/avrdude -name avrdude -type f | head -n 1)
       ("$AVRDUDE" -? 2>&1 || true) | head -n 2`,
    ]);
    if (mountRes.exitCode !== 0) {
      throw new Error(`Offline mount/tool check failed:\n${mountRes.stdout}\n${mountRes.stderr}`);
    }
    console.log(mountRes.stdout.trim());

    const env =
      "PATH=/opt/toolchains/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin ARDUINO_DIRECTORIES_DATA=/tmp/arduino-data ARDUINO_DIRECTORIES_USER=/tmp/arduino-user ARDUINO_DIRECTORIES_DOWNLOADS=/tmp/arduino-dl ARDUINO_UPDATER_ENABLE_NOTIFICATION=false ARDUINO_METRICS_ENABLED=false";

    const dataShim = `mkdir -p /tmp/arduino-data /tmp/arduino-user /tmp/arduino-dl
       for f in /opt/toolchains/arduino15/*; do
         [ -e "$f" ] || continue
         ln -sfn "$f" "/tmp/arduino-data/$(basename "$f")"
       done
       if [ ! -e /tmp/arduino-data/library_index.json ]; then
         printf '{"libraries":[]}\\n' > /tmp/arduino-data/library_index.json
       fi`;

    const assertCleanOutput = (label: string, res: { stdout: string; stderr: string }) => {
      const combined = `${res.stdout}\n${res.stderr}`;
      if (
        combined.includes("Downloading index") ||
        combined.includes("Error initializing instance")
      ) {
        throw new Error(
          `${label} emitted offline index/init errors:\n${res.stdout}\n${res.stderr}`,
        );
      }
    };

    // AVR compile offline using seeded core cache
    const avrStart = performance.now();
    const avrRes = await vm.exec("bash", [
      "-lc",
      `set -eu
       ${dataShim}
       mkdir -p /var/cache/embed-ide/avr
       cp -r /opt/toolchains/core-cache/arduino_avr_uno/core /var/cache/embed-ide/avr/core
       find /var/cache/embed-ide/avr/core -exec touch {} +
       ${env} /opt/toolchains/bin/arduino-cli compile -j 4 --fqbn arduino:avr:uno --build-path /var/cache/embed-ide/avr /workspace/blink-avr
       stat -c '%s %n' /var/cache/embed-ide/avr/blink-avr.ino.hex`,
    ]);
    const avrMs = Math.round(performance.now() - avrStart);
    if (avrRes.exitCode !== 0) {
      throw new Error(`Offline AVR compile failed:\n${avrRes.stdout}\n${avrRes.stderr}`);
    }
    assertCleanOutput("Offline AVR compile", avrRes);
    console.log(
      `[build:toolchain] Offline AVR compile PASS in ${avrMs} ms:\n${avrRes.stdout.trim()}`,
    );

    // ESP32 compile offline using seeded core cache
    const espStart = performance.now();
    const espRes = await vm.exec("bash", [
      "-lc",
      `set -eu
       ${dataShim}
       mkdir -p /var/cache/embed-ide/esp32
       cp -r /opt/toolchains/core-cache/esp32_esp32_esp32/core /var/cache/embed-ide/esp32/core
       find /var/cache/embed-ide/esp32/core -exec touch {} +
       ${env} /opt/toolchains/bin/arduino-cli compile -v -j 4 --fqbn esp32:esp32:esp32 --build-path /var/cache/embed-ide/esp32 /workspace/custom-esp32
       stat -c '%s %n' /var/cache/embed-ide/esp32/custom-esp32.ino.bin`,
    ]);
    const espMs = Math.round(performance.now() - espStart);
    if (espRes.exitCode !== 0) {
      throw new Error(`Offline ESP32 compile failed:\n${espRes.stdout}\n${espRes.stderr}`);
    }
    assertCleanOutput("Offline ESP32 compile", espRes);
    const reusedCore =
      espRes.stdout.includes("Using previously compiled file:") &&
      espRes.stdout.includes("core/core.a");
    console.log(
      `[build:toolchain] Offline ESP32 compile PASS in ${espMs} ms (reused core.a=${reusedCore}):\n${espRes.stdout.trim().split("\n").slice(-6).join("\n")}`,
    );
  } finally {
    await vm.sync();
    await vm.exec("sudo", ["poweroff"]).catch(() => {});
    await vm.exited;
  }
}

async function main() {
  const verifyOnly = process.argv.includes("--verify-only");
  const packOnly = process.argv.includes("--pack-only");
  const spikeDisk = path.resolve("tmp/spike-data.img");
  const stageDir = path.resolve("tmp/toolchain-stage");
  const erofsPath = path.resolve("public/toolchains/arduino-avr-esp32.erofs");
  const distroPublicPath = path.resolve("public/distros/debian.erofs");

  if (!verifyOnly) {
    if (!packOnly) {
      const cachedDistro = await fetchDistro("debian");
      await mkdir(path.dirname(distroPublicPath), { recursive: true });
      await copyFile(cachedDistro, distroPublicPath);
      const distroSt = await stat(distroPublicPath);
      console.log(`[build:toolchain] Copied ${distroPublicPath} (${formatMiB(distroSt.size)})`);

      await stageFromSpikeDisk(distroPublicPath, spikeDisk, stageDir);
      await pruneStage(stageDir);
    }
    await packErofs(stageDir, erofsPath);
  }
  await verifyOfflineCompile(distroPublicPath, erofsPath);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
