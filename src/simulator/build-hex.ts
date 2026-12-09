import type { KernelHandle } from "unkernel/web";

const MAX_HEX_BYTES = 2 * 1024 * 1024;

/**
 * Reads the Intel HEX that arduino-cli wrote into a build directory. Prefers the plain sketch
 * image over `.with_bootloader.hex`, because the simulator starts at the reset vector.
 */
export async function readBuiltHex(
  vm: KernelHandle,
  buildPath: string,
): Promise<{ name: string; text: string }> {
  const quoted = `'${buildPath.replace(/'/g, "'\\''")}'`;
  const script = `f=$(ls ${quoted}/*.hex 2>/dev/null | grep -v bootloader | head -n 1); [ -n "$f" ] && echo "$f" && cat "$f"`;
  const result = await vm.exec("bash", ["-lc", script], { maxBuffer: MAX_HEX_BYTES });
  if (result.exitCode !== 0)
    throw new Error("No .hex file in the last build output. Build an AVR board first.");
  const newline = result.stdout.indexOf("\n");
  const path = result.stdout.slice(0, newline);
  return { name: path.slice(path.lastIndexOf("/") + 1), text: result.stdout.slice(newline + 1) };
}
