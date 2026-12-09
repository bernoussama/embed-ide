import { access, mkdir, readFile, stat, truncate } from "node:fs/promises";
import path from "node:path";
import {
  FakeSerialBackend,
  MemoryFs,
  bundledBoot,
  bundledKernelUrl,
  createImageFromKwsparse,
  createKernel,
  directBackend,
  fetchDistro,
  loadKernelModule,
  openDisk,
  type KernelHandle,
} from "unkernel/node";

const TWELVE_GIB = 12 * 1024 * 1024 * 1024;
const ESP32_INDEX_URL = "https://espressif.github.io/arduino-esp32/package_esp32_index.json";
const ARDUINO_CLI_TARBALL_URL =
  "https://downloads.arduino.cc/arduino-cli/arduino-cli_latest_Linux_ARM64.tar.gz";

const BLINK_AVR = `#include <Arduino.h>

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  Serial.println("avr tick");
  delay(250);
  digitalWrite(LED_BUILTIN, LOW);
  delay(250);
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
  Serial.println("esp32 tick");
  delay(250);
  digitalWrite(LED_BUILTIN, LOW);
  delay(250);
}
`;

function elapsedMs(start: number): number {
  return Math.round(performance.now() - start);
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function ensureDataDisk(diskPath: string): Promise<void> {
  await mkdir(path.dirname(diskPath), { recursive: true });
  if (!(await fileExists(diskPath))) {
    console.log(`[spike] Creating sparse data disk at ${diskPath}...`);
    const kernelBytes = await readFile(bundledKernelUrl);
    const mod = await loadKernelModule(kernelBytes);
    const boot = bundledBoot(mod);
    if (!boot.datadisk) {
      throw new Error("Bundled unkernel module does not contain a datadisk template");
    }
    const created = await createImageFromKwsparse(diskPath, boot.datadisk);
    console.log(
      `[spike] Created template data disk (${(created.size / 1048576).toFixed(1)} MiB, ${created.blocks} blocks)`,
    );
  }
  const st = await stat(diskPath);
  if (st.size < TWELVE_GIB) {
    console.log(
      `[spike] Expanding ${diskPath} from ${(st.size / 1048576).toFixed(1)} MiB to 12288 MiB (sparse)...`,
    );
    await truncate(diskPath, TWELVE_GIB);
  }
}

async function runGuestShell(
  vm: KernelHandle,
  script: string,
  label: string,
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  const res = await vm.exec("bash", ["-lc", `set -eu\n${script}`]);
  if (res.exitCode !== 0) {
    console.error(`[spike] "${label}" failed (exit ${res.exitCode}):`);
    if (res.stdout) console.error("--- stdout ---\n" + res.stdout);
    if (res.stderr) console.error("--- stderr ---\n" + res.stderr);
    throw new Error(`Guest step "${label}" failed with exit code ${res.exitCode}`);
  }
  return res;
}

async function bootVm(
  distro: string,
  diskPath: string,
  workspaceFs: MemoryFs,
): Promise<{
  vm: KernelHandle;
  mode: string;
  bootMs: number;
}> {
  const bootStart = performance.now();
  try {
    const vm = await createKernel({
      worker: true,
      cpus: 4,
      distro,
      disks: [{ kind: "file", path: diskPath }],
      net: { kind: "net", backend: { kind: "direct" } },
      serial: true,
      memoryMiB: 2048,
      mounts: { "/workspace": workspaceFs },
      onProgress: (p) => {
        if (p.stage === "start" || p.stage === "compile") {
          console.log(`[spike] kernel stage: ${p.stage}`);
        }
      },
    });
    const probe = await vm.exec("uname", ["-a"]);
    const cpus = vm.stats().cpus ?? 1;
    return {
      vm,
      mode: `worker SMP (cpus=${cpus}, transport=${vm.transport}, uname=${probe.stdout.trim()})`,
      bootMs: elapsedMs(bootStart),
    };
  } catch (err) {
    console.warn(
      `[spike] worker SMP boot failed (${err instanceof Error ? err.message : String(err)}), falling back to inline single-CPU...`,
    );
    const fallbackStart = performance.now();
    const vm = await createKernel({
      distro,
      disks: [await openDisk(diskPath)],
      net: directBackend(),
      serial: true,
      memoryMiB: 2048,
      mounts: { "/workspace": workspaceFs },
    });
    const probe = await vm.exec("uname", ["-a"]);
    return {
      vm,
      mode: `inline single-CPU (uname=${probe.stdout.trim()})`,
      bootMs: elapsedMs(fallbackStart),
    };
  }
}

async function main() {
  const tmpDir = path.resolve("tmp");
  const diskPath = path.join(tmpDir, "spike-data.img");

  console.log("[spike] Fetching Debian arm64 distro image...");
  const distro = await fetchDistro("debian", {
    onProgress: (p) => {
      if (p.stage === "done") {
        console.log(`[spike] Debian distro ready: ${p.path} (cached=${p.cached})`);
      }
    },
  });

  await ensureDataDisk(diskPath);

  const workspaceFs = new MemoryFs({
    "blink-avr": {
      "blink-avr.ino": BLINK_AVR,
    },
    "blink-esp32": {
      "blink-esp32.ino": BLINK_ESP32,
    },
  });

  console.log("[spike] Booting unkernel...");
  const { vm, mode, bootMs } = await bootVm(distro, diskPath, workspaceFs);
  console.log(`[spike] Booted in ${bootMs} ms — mode: ${mode}`);

  try {
    const dfRes = await runGuestShell(vm, "df -h / /data && uname -m", "check disk & arch");
    console.log("[spike] Guest filesystem & arch:\n" + dfRes.stdout.trim());

    const stockTools = await vm.exec("bash", [
      "-lc",
      'for b in python3 curl tar ccache git; do printf \'%-10s %s\\n\' "$b" "$(command -v $b || echo MISSING)"; done; python3 -c \'import serial; print("pyserial: OK")\' 2>&1 || true',
    ]);
    console.log("[spike] Stock Debian tools check:\n" + stockTools.stdout.trim());

    const checkInstalled = await vm.exec("bash", [
      "-lc",
      `export ARDUINO_DIRECTORIES_DATA=/opt/toolchains/arduino15
       test -x /opt/toolchains/bin/arduino-cli &&
       /opt/toolchains/bin/arduino-cli core list | grep -q 'arduino:avr' &&
       /opt/toolchains/bin/arduino-cli core list | grep -q 'esp32:esp32'`,
    ]);

    if (checkInstalled.exitCode !== 0) {
      console.log(
        "[spike] Installing apt dependencies + arduino-cli + AVR & ESP32 cores into /opt/toolchains...",
      );
      const installStart = performance.now();

      const depsPresent = await vm.exec("bash", [
        "-lc",
        "command -v python3 >/dev/null && command -v ccache >/dev/null && command -v curl >/dev/null && command -v xz >/dev/null && python3 -c 'import serial'",
      ]);
      if (depsPresent.exitCode !== 0) {
        await runGuestShell(
          vm,
          "sudo DEBIAN_FRONTEND=noninteractive apt-get update && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends python3 python3-serial ca-certificates curl ccache xz-utils",
          "apt-get install toolchain deps",
        );
        console.log(`[spike] apt deps installed in ${elapsedMs(installStart)} ms`);
      } else {
        console.log("[spike] apt deps already present on data disk.");
      }

      await runGuestShell(
        vm,
        `sudo mkdir -p /opt/toolchains/bin /opt/toolchains/arduino15 /opt/toolchains/user /var/tmp/arduino-dl && \
         sudo chown -R user:user /opt/toolchains /var/tmp/arduino-dl && \
         if [ ! -x /opt/toolchains/bin/arduino-cli ]; then curl -fsSL "${ARDUINO_CLI_TARBALL_URL}" | tar -xz -C /opt/toolchains/bin arduino-cli && chmod +x /opt/toolchains/bin/arduino-cli; fi && \
         /opt/toolchains/bin/arduino-cli version`,
        "install arduino-cli",
      );

      await runGuestShell(
        vm,
        `mkdir -p /var/tmp/arduino-dl
         export ARDUINO_DIRECTORIES_DATA=/opt/toolchains/arduino15
         export ARDUINO_DIRECTORIES_DOWNLOADS=/var/tmp/arduino-dl
         export ARDUINO_DIRECTORIES_USER=/opt/toolchains/user
         /opt/toolchains/bin/arduino-cli core update-index --additional-urls "${ESP32_INDEX_URL}"
         /opt/toolchains/bin/arduino-cli core install arduino:avr
         rm -rf /var/tmp/arduino-dl/* /opt/toolchains/arduino15/staging/packages/*`,
        "install arduino:avr core",
      );
      console.log(`[spike] arduino:avr core installed (elapsed ${elapsedMs(installStart)} ms)`);

      const espInstallStart = performance.now();
      await runGuestShell(
        vm,
        `mkdir -p /var/tmp/arduino-dl
         rm -rf /opt/toolchains/arduino15/tmp/*
         export ARDUINO_DIRECTORIES_DATA=/opt/toolchains/arduino15
         export ARDUINO_DIRECTORIES_DOWNLOADS=/var/tmp/arduino-dl
         export ARDUINO_DIRECTORIES_USER=/opt/toolchains/user
         export ARDUINO_NETWORK_CONNECTION_TIMEOUT=1800s
         /opt/toolchains/bin/arduino-cli core install esp32:esp32 --additional-urls "${ESP32_INDEX_URL}"
         rm -rf /var/tmp/arduino-dl/* /opt/toolchains/arduino15/staging/packages/* /opt/toolchains/arduino15/tmp/*`,
        "install esp32:esp32 core",
      );
      console.log(`[spike] esp32:esp32 core installed in ${elapsedMs(espInstallStart)} ms`);
    } else {
      console.log("[spike] /opt/toolchains already has arduino-cli, arduino:avr, and esp32:esp32.");
    }

    const verifyTools = await runGuestShell(
      vm,
      `export ARDUINO_DIRECTORIES_DATA=/opt/toolchains/arduino15
       echo "=== arduino-cli ==="
       /opt/toolchains/bin/arduino-cli version
       /opt/toolchains/bin/arduino-cli core list
       echo "=== avr-gcc ==="
       AVR_GCC=$(find /opt/toolchains/arduino15/packages/arduino/tools/avr-gcc -name avr-gcc -type f | head -n 1)
       file "$AVR_GCC" 2>/dev/null || true
       "$AVR_GCC" --version | head -n 2
       echo "=== xtensa-esp-elf-gcc ==="
       ESP_GCC=$(find /opt/toolchains/arduino15/packages/esp32/tools -name "xtensa-esp*-elf-gcc" -type f | head -n 1)
       echo "ESP_GCC=$ESP_GCC"
       "$ESP_GCC" --version | head -n 2
       echo "=== esptool ==="
       ESPTOOL=$(find /opt/toolchains/arduino15/packages/esp32/tools -name "esptool*" -type f -executable | head -n 1)
       echo "ESPTOOL=$ESPTOOL"
       head -c 64 "$ESPTOOL" | tr -dc '[:print:]\n' || true
       echo ""
       "$ESPTOOL" version | head -n 3
       echo "=== disk usage ==="
       du -sh /opt/toolchains /opt/toolchains/arduino15/packages/*`,
      "verify toolchain binaries",
    );
    console.log("[spike] Toolchain verification:\n" + verifyTools.stdout.trim());

    // Clean build dirs for cold compile benchmarks
    await runGuestShell(
      vm,
      "sudo mkdir -p /var/cache/embed-ide && sudo chown -R user:user /var/cache/embed-ide && rm -rf /var/cache/embed-ide/avr /var/cache/embed-ide/esp32",
      "reset build cache dirs",
    );

    const envPrefix =
      "ARDUINO_DIRECTORIES_DATA=/opt/toolchains/arduino15 ARDUINO_DIRECTORIES_USER=/opt/toolchains/user ARDUINO_DIRECTORIES_DOWNLOADS=/var/tmp/arduino-dl";

    // AVR cold compile
    console.log("[spike] Running AVR cold compile (arduino:avr:uno)...");
    const avrColdStart = performance.now();
    await runGuestShell(
      vm,
      `${envPrefix} /opt/toolchains/bin/arduino-cli compile --fqbn arduino:avr:uno --build-path /var/cache/embed-ide/avr /workspace/blink-avr`,
      "AVR cold compile",
    );
    const avrColdMs = elapsedMs(avrColdStart);
    const avrSizeRes = await runGuestShell(
      vm,
      "stat -c '%s %n' /var/cache/embed-ide/avr/*.hex | head -n 1",
      "AVR artifact size",
    );
    console.log(`[spike] AVR cold compile: ${avrColdMs} ms (${avrSizeRes.stdout.trim()})`);

    // AVR incremental compile
    workspaceFs.writeFile(
      "/blink-avr/blink-avr.ino",
      BLINK_AVR.replace("delay(250);", "delay(150); // edited"),
    );
    await new Promise((r) => setTimeout(r, 1100)); // let 9p host change propagate
    console.log("[spike] Running AVR incremental compile...");
    const avrIncStart = performance.now();
    await runGuestShell(
      vm,
      `${envPrefix} /opt/toolchains/bin/arduino-cli compile --fqbn arduino:avr:uno --build-path /var/cache/embed-ide/avr /workspace/blink-avr`,
      "AVR incremental compile",
    );
    const avrIncMs = elapsedMs(avrIncStart);
    console.log(`[spike] AVR incremental compile: ${avrIncMs} ms`);

    // ESP32 cold compile
    console.log("[spike] Running ESP32 cold compile (esp32:esp32:esp32)...");
    const espColdStart = performance.now();
    await runGuestShell(
      vm,
      `${envPrefix} /opt/toolchains/bin/arduino-cli compile --fqbn esp32:esp32:esp32 --build-path /var/cache/embed-ide/esp32 /workspace/blink-esp32`,
      "ESP32 cold compile",
    );
    const espColdMs = elapsedMs(espColdStart);
    const espSizeRes = await runGuestShell(
      vm,
      "stat -c '%s %n' /var/cache/embed-ide/esp32/*.ino.bin | head -n 1",
      "ESP32 artifact size",
    );
    console.log(`[spike] ESP32 cold compile: ${espColdMs} ms (${espSizeRes.stdout.trim()})`);

    // ESP32 incremental compile
    workspaceFs.writeFile(
      "/blink-esp32/blink-esp32.ino",
      BLINK_ESP32.replace("delay(250);", "delay(100); // edited"),
    );
    await new Promise((r) => setTimeout(r, 1100));
    console.log("[spike] Running ESP32 incremental compile...");
    const espIncStart = performance.now();
    await runGuestShell(
      vm,
      `${envPrefix} /opt/toolchains/bin/arduino-cli compile --fqbn esp32:esp32:esp32 --build-path /var/cache/embed-ide/esp32 /workspace/blink-esp32`,
      "ESP32 incremental compile",
    );
    const espIncMs = elapsedMs(espIncStart);
    console.log(`[spike] ESP32 incremental compile: ${espIncMs} ms`);

    // FakeSerialBackend test (/dev/ttyACM0, baud, DTR, RTS, payload)
    console.log("[spike] Testing FakeSerialBackend on /dev/ttyACM0...");
    const fake = new FakeSerialBackend({ loopback: true });
    const slot = vm.serial!.attach(fake);
    if (slot !== 0) {
      throw new Error(`Expected serial slot 0, got ${slot}`);
    }
    await runGuestShell(
      vm,
      `python3 - <<'PY'
import serial, time
ser = serial.Serial('/dev/ttyACM0', 115200, timeout=1)
ser.dtr = False
ser.rts = True
time.sleep(0.05)
ser.dtr = True
ser.rts = False
time.sleep(0.05)
ser.write(b'EMBED_IDE_OK\\n')
ser.flush()
line = ser.readline()
ser.close()
assert line == b'EMBED_IDE_OK\\n', f'unexpected loopback: {line!r}'
print('python serial loopback OK:', line)
PY`,
      "FakeSerialBackend DTR/RTS/write verification",
    );

    const opens = fake.callsOf("open");
    const signals = fake.callsOf("setSignals");
    const written = Buffer.from(fake.written()).toString("utf8");
    if (!opens.some((c) => c.config.baudRate === 115200)) {
      throw new Error(`Expected open at 115200 baud, got: ${JSON.stringify(opens)}`);
    }
    if (signals.length < 2) {
      throw new Error(`Expected DTR/RTS setSignals calls, got: ${JSON.stringify(signals)}`);
    }
    if (!written.includes("EMBED_IDE_OK\n")) {
      throw new Error(`Expected EMBED_IDE_OK payload, got: ${JSON.stringify(written)}`);
    }
    console.log(
      `[spike] FakeSerialBackend OK: opens=${opens.length}, setSignals=${signals.length}, written=${JSON.stringify(written)}`,
    );

    console.log("\n=== PHASE 0A SUMMARY ===");
    console.log(`Mode:                   ${mode}`);
    console.log(`Boot time:              ${bootMs} ms`);
    console.log(`AVR cold compile:       ${avrColdMs} ms`);
    console.log(`AVR incremental:        ${avrIncMs} ms`);
    console.log(`ESP32 cold compile:     ${espColdMs} ms`);
    console.log(`ESP32 incremental:      ${espIncMs} ms`);
    console.log(`FakeSerialBackend:      PASS`);
  } finally {
    console.log("[spike] Syncing and powering off VM...");
    await vm.sync();
    await vm.exec("sudo", ["poweroff"]).catch(() => {});
    await vm.exited;
    console.log("[spike] VM powered off cleanly.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
