import type { KernelHandle } from "unkernel/web";

const MAX_HEX_BYTES = 2 * 1024 * 1024;

/**
 * Reads the sketch image that arduino-cli wrote into a build directory.
 */
export async function readBuiltHex(
  vm: KernelHandle,
  path: string,
): Promise<{ name: string; text: string }> {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const result = await vm.exec("cat", [path], { maxBuffer: MAX_HEX_BYTES });
  if (result.exitCode !== 0)
    throw new Error("No .hex file in the last build output. Build an AVR board first.");
  return { name, text: result.stdout };
}
