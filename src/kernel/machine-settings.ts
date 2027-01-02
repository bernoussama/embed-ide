export const CPU_STEPS = [1, 2, 4, 8] as const;
export const MEMORY_STEPS_MIB = [64, 128, 256, 512, 1024, 2048, 4096] as const;

export interface MachineSettings {
  cpus: number;
  memoryMiB: number;
  jit: boolean;
  worker: boolean;
}

export type ResolvedMachineSettings = MachineSettings;

const STORAGE_KEY = "embed-ide:unkernel-settings:v1";

function snapToStep(value: number, steps: readonly number[]): number {
  let best = steps[0]!;
  let bestDist = Math.abs(value - best);
  for (const step of steps) {
    const dist = Math.abs(value - step);
    if (dist < bestDist) {
      best = step;
      bestDist = dist;
    }
  }
  return best;
}

export function suggestCpuCount(
  hardwareConcurrency: number | undefined,
  smpBlocked: boolean,
): number {
  if (smpBlocked) return 1;
  const raw = hardwareConcurrency && Number.isFinite(hardwareConcurrency) ? hardwareConcurrency : 4;
  const half = Math.min(4, Math.max(1, Math.floor(raw / 2)));
  return snapToStep(half, CPU_STEPS);
}

export function suggestMemoryMiB(deviceMemoryGb?: number): number {
  // Firefox and Safari omit navigator.deviceMemory; default conservatively to 1 GiB so
  // laptops and mobile tabs do not hit a 2 GiB WebAssembly.Memory spike at cold boot.
  if (deviceMemoryGb === undefined || !Number.isFinite(deviceMemoryGb)) {
    return 1024;
  }
  if (deviceMemoryGb > 4) return 2048;
  if (deviceMemoryGb <= 1) return 128;
  if (deviceMemoryGb <= 2) return 256;
  return 1024;
}

export function formatMemoryMiB(mib: number): string {
  if (mib >= 1024 && mib % 1024 === 0) {
    return `${mib / 1024} GiB`;
  }
  if (mib >= 1024) {
    return `${(mib / 1024).toFixed(1)} GiB`;
  }
  return `${mib} MiB`;
}

export function formatMemoryTick(mib: number): string {
  if (mib >= 1024) {
    return `${mib / 1024}G`;
  }
  return String(mib);
}

export function resolveMachineSettings(
  settings: Partial<MachineSettings> | null | undefined,
  opts: {
    hardwareConcurrency?: number;
    deviceMemoryGb?: number;
    smpBlocked: boolean;
  },
): ResolvedMachineSettings {
  const defaultCpus = suggestCpuCount(opts.hardwareConcurrency, opts.smpBlocked);
  const defaultMem = suggestMemoryMiB(opts.deviceMemoryGb);

  const worker = settings?.worker ?? true;
  const jit = settings?.jit ?? true;
  const snappedCpus =
    typeof settings?.cpus === "number" && Number.isFinite(settings.cpus)
      ? snapToStep(settings.cpus, CPU_STEPS)
      : defaultCpus;
  const cpus = opts.smpBlocked || !worker ? 1 : snappedCpus;

  const memoryMiB =
    typeof settings?.memoryMiB === "number" && Number.isFinite(settings.memoryMiB)
      ? snapToStep(settings.memoryMiB, MEMORY_STEPS_MIB)
      : defaultMem;

  return {
    cpus,
    memoryMiB,
    jit,
    worker,
  };
}

export function loadMachineSettings(): Partial<MachineSettings> | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Record<string, unknown>;
    return {
      ...(typeof obj.cpus === "number" ? { cpus: obj.cpus } : {}),
      ...(typeof obj.memoryMiB === "number" ? { memoryMiB: obj.memoryMiB } : {}),
      ...(typeof obj.jit === "boolean" ? { jit: obj.jit } : {}),
      ...(typeof obj.worker === "boolean" ? { worker: obj.worker } : {}),
    };
  } catch {
    return null;
  }
}

export function saveMachineSettings(settings: MachineSettings): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or restricted-context failures.
  }
}
