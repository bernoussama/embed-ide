import type { KernelHandle } from "unkernel/web";

export const ESP32_LINKER_SCRIPT_DIR = "/tmp/embed-ide/ld";
const SDK_SCRIPT = "/opt/toolchains/arduino15/packages/esp32/tools/esp32-libs/4.0.0/ld/sections.ld";

/**
 * Adds `-L<ESP32_LINKER_SCRIPT_DIR>/<chip>` as the linker's first argument, so it finds our
 * sections.ld before the SDK's. A chip without one there uses the SDK's. The
 * inner quotes close and reopen the ones around the linker's path in platform.txt.
 */
export const ESP32_LINK_PROPERTY = `compiler.c.elf.cmd={compiler.prefix}g++" "-L${ESP32_LINKER_SCRIPT_DIR}/{build.mcu}`;

const installed = new WeakMap<KernelHandle, Promise<void>>();

/**
 * Puts the faster ESP32 linker script (see scripts/optimize-esp32-linker-script.ts)
 * in the VM. It only fits the SDK it was made from, so it is left out when that
 * SDK's own script has another hash. Builds work without it, only slower.
 */
export function installEsp32LinkerScript(vm: KernelHandle): Promise<void> {
  let done = installed.get(vm);
  if (!done) {
    done = install(vm).catch((error: unknown) => {
      installed.delete(vm);
      console.warn("Could not install the ESP32 linker script", error);
    });
    installed.set(vm, done);
  }
  return done;
}

async function install(vm: KernelHandle): Promise<void> {
  const { default: linkerScript } = await import("./esp32-sections.ld?raw");
  const sdkHash = /sha256:([0-9a-f]{64})/.exec(linkerScript)?.[1];
  const script = `set -e
echo "${sdkHash}  ${SDK_SCRIPT}" | sha256sum -c --status
mkdir -p ${ESP32_LINKER_SCRIPT_DIR}/esp32
cat > ${ESP32_LINKER_SCRIPT_DIR}/sections.tmp
mv ${ESP32_LINKER_SCRIPT_DIR}/sections.tmp ${ESP32_LINKER_SCRIPT_DIR}/esp32/sections.ld`;
  const result = await vm.exec("bash", ["-c", script], {
    input: new TextEncoder().encode(linkerScript),
  });
  if (result.exitCode !== 0) throw new Error(result.stderr || "the SDK's script is different");
}
