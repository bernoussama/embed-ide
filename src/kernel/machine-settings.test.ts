import { describe, expect, it } from "vite-plus/test";
import {
  CPU_STEPS,
  formatMemoryMiB,
  formatMemoryTick,
  MEMORY_STEPS_MIB,
  resolveMachineSettings,
  suggestCpuCount,
  suggestMemoryMiB,
} from "./machine-settings.ts";

describe("machine settings", () => {
  it("suggests discrete CPU counts from hardwareConcurrency and SMP support", () => {
    expect(suggestCpuCount(undefined, false)).toBe(2);
    expect(suggestCpuCount(4, false)).toBe(2);
    expect(suggestCpuCount(8, false)).toBe(4);
    expect(suggestCpuCount(16, false)).toBe(4);
    expect(suggestCpuCount(8, true)).toBe(1);
    expect(CPU_STEPS).toEqual([1, 2, 4, 8]);
    expect(MEMORY_STEPS_MIB).toEqual([64, 128, 256, 512, 1024, 2048, 4096]);
  });

  it("suggests and formats memory cleanly", () => {
    expect(suggestMemoryMiB(undefined)).toBe(2048);
    expect(suggestMemoryMiB(8)).toBe(2048);
    expect(suggestMemoryMiB(4)).toBe(1024);
    expect(suggestMemoryMiB(2)).toBe(256);
    expect(suggestMemoryMiB(1)).toBe(128);

    expect(formatMemoryMiB(256)).toBe("256 MiB");
    expect(formatMemoryMiB(2048)).toBe("2 GiB");
    expect(formatMemoryMiB(4096)).toBe("4 GiB");
    expect(formatMemoryTick(512)).toBe("512");
    expect(formatMemoryTick(2048)).toBe("2G");
  });

  it("snaps custom values to valid steps and clamps CPUs to 1 without SMP/worker", () => {
    expect(
      resolveMachineSettings(
        { cpus: 3, memoryMiB: 3500, jit: false, worker: true },
        { hardwareConcurrency: 8, deviceMemoryGb: 8, smpBlocked: false },
      ),
    ).toEqual({
      cpus: 2,
      memoryMiB: 4096,
      jit: false,
      worker: true,
    });

    expect(
      resolveMachineSettings(
        { cpus: 4, memoryMiB: 2048, jit: true, worker: false },
        { hardwareConcurrency: 8, deviceMemoryGb: 8, smpBlocked: false },
      ),
    ).toEqual({
      cpus: 1,
      memoryMiB: 2048,
      jit: true,
      worker: false,
    });

    expect(
      resolveMachineSettings(
        { cpus: 8, memoryMiB: 2048, jit: true, worker: true },
        { hardwareConcurrency: 8, deviceMemoryGb: 8, smpBlocked: true },
      ),
    ).toEqual({
      cpus: 1,
      memoryMiB: 2048,
      jit: true,
      worker: true,
    });
  });
});
