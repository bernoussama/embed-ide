import { describe, expect, it, vi } from "vite-plus/test";
import type { KernelHandle } from "unkernel/web";
import { readBuiltHex } from "./build-hex.ts";

describe("readBuiltHex", () => {
  it("reads the exact sketch image, including sketches named bootloader", async () => {
    const exec = vi.fn().mockResolvedValue({ exitCode: 0, stdout: ":00000001FF\n" });
    const vm = { exec } as unknown as KernelHandle;
    await expect(readBuiltHex(vm, "/build/bootloader.ino.hex")).resolves.toEqual({
      name: "bootloader.ino.hex",
      text: ":00000001FF\n",
    });
    expect(exec).toHaveBeenCalledWith("cat", ["/build/bootloader.ino.hex"], expect.anything());
  });
});
