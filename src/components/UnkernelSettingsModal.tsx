import { useEffect, useState, type CSSProperties } from "react";
import { formatDownloadProgress } from "../kernel/boot-progress.ts";
import {
  CPU_STEPS,
  formatMemoryMiB,
  formatMemoryTick,
  MEMORY_STEPS_MIB,
  resolveMachineSettings,
  suggestCpuCount,
  suggestMemoryMiB,
  type MachineSettings,
} from "../kernel/machine-settings.ts";
import type { BrowserCapabilities, KernelRuntimeState } from "../kernel/runtime.ts";
import { isClangdEnabled, setClangdEnabled } from "../lsp/clangd-preference.ts";
import { Button, StatusDot } from "../ui/primitives.tsx";
import { CloseIcon } from "./icons.tsx";

interface UnkernelSettingsModalProps {
  open: boolean;
  onClose: () => void;
  currentSettings: Partial<MachineSettings> | null;
  runtimeState: KernelRuntimeState;
  caps: BrowserCapabilities | null;
  busy: boolean;
  onApplyAndReboot: (settings: MachineSettings) => void;
  onOpenShell: () => void;
  onReplayTour?: () => void;
  onShowPin?: () => void;
  onReportProblem?: () => void;
}

export function UnkernelSettingsModal({
  open,
  onClose,
  currentSettings,
  runtimeState,
  caps,
  busy,
  onApplyAndReboot,
  onOpenShell,
  onReplayTour,
  onShowPin,
  onReportProblem,
}: UnkernelSettingsModalProps) {
  const hwConcurrency = typeof navigator !== "undefined" ? navigator.hardwareConcurrency : 4;
  const deviceMemory =
    typeof navigator !== "undefined"
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined;
  const smpBlocked = caps?.smpBlocker !== undefined;

  const suggestedCpus = suggestCpuCount(hwConcurrency, smpBlocked);
  const autoMemoryMiB = suggestMemoryMiB(deviceMemory);

  const initialResolved = resolveMachineSettings(currentSettings, {
    hardwareConcurrency: hwConcurrency,
    deviceMemoryGb: deviceMemory,
    smpBlocked,
  });

  const [draft, setDraft] = useState<MachineSettings>(initialResolved);
  const [clangdEnabled, setClangdEnabledState] = useState<boolean>(() => isClangdEnabled());

  useEffect(() => {
    if (!open) return;
    setDraft(
      resolveMachineSettings(currentSettings, {
        hardwareConcurrency: hwConcurrency,
        deviceMemoryGb: deviceMemory,
        smpBlocked,
      }),
    );
    setClangdEnabledState(isClangdEnabled());
  }, [open, currentSettings, hwConcurrency, deviceMemory, smpBlocked]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const cpuIndex = Math.max(0, CPU_STEPS.indexOf(draft.cpus as (typeof CPU_STEPS)[number]));
  const cpuPct = (cpuIndex / (CPU_STEPS.length - 1)) * 100;

  const memIndex = Math.max(
    0,
    MEMORY_STEPS_MIB.indexOf(draft.memoryMiB as (typeof MEMORY_STEPS_MIB)[number]),
  );
  const memPct = (memIndex / (MEMORY_STEPS_MIB.length - 1)) * 100;

  const hasChanges =
    draft.cpus !== runtimeState.cpus ||
    draft.memoryMiB !== runtimeState.memoryMiB ||
    draft.jit !== runtimeState.jit ||
    draft.worker !== runtimeState.worker;

  const isBooting = runtimeState.status === "booting";

  const statusTone =
    runtimeState.status === "ready" ? "ok" : runtimeState.status === "error" ? "err" : "warn";
  const statusText =
    runtimeState.status === "ready"
      ? `Running · Debian, ${runtimeState.cpus} CPUs, ${formatMemoryMiB(runtimeState.memoryMiB)}`
      : runtimeState.status === "error"
        ? `Failed: ${runtimeState.errorMessage ?? runtimeState.stageLabel}`
        : runtimeState.downloadProgress
          ? `${runtimeState.stageLabel} · ${formatDownloadProgress(runtimeState.downloadProgress)}`
          : runtimeState.stageLabel;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="machine-settings-title"
        className="w-full max-w-[700px] rounded-card border border-border-strong bg-raised p-6 text-fg shadow-popover"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="machine-settings-title"
              className="text-xl font-bold tracking-tight text-fg-bright"
            >
              Build tools
            </h2>
            <p className="mt-1 text-sm text-fg-muted">
              The Linux machine that compiles and uploads your code.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-fg-muted hover:bg-hover hover:text-fg-bright"
            aria-label="Close build tools settings"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {/* Status */}
        <div className="mt-6 flex items-start justify-between gap-3 text-xs">
          <span className="text-fg-muted">Status</span>
          <span className="flex min-w-0 items-start gap-2 text-fg-bright">
            <span className="mt-1">
              <StatusDot tone={statusTone} pulse={statusTone === "warn"} />
            </span>
            {/* Errors wrap so the full reason is readable; the ready summary is short. */}
            <span className={statusTone === "err" ? "break-words whitespace-pre-wrap" : "truncate"}>
              {statusText}
            </span>
          </span>
        </div>
        <div className="mt-2 flex items-center justify-between gap-3 text-xs">
          <span className="text-fg-muted">Shell</span>
          <Button onClick={onOpenShell}>Open Shell</Button>
        </div>

        {/* 2-Column Discrete Sliders */}
        <div className="mt-6 grid grid-cols-1 gap-8 md:grid-cols-2">
          {/* CPUs */}
          <div className="flex flex-col">
            <div className="mb-3 flex items-baseline justify-between font-mono text-xs">
              <span className="text-fg-muted">CPUs</span>
              <span className="text-fg-bright">
                {draft.cpus} {draft.cpus === 1 ? "CPU" : "CPUs"}
                {draft.cpus === suggestedCpus ? " (suggested)" : ""}
              </span>
            </div>

            <input
              type="range"
              min={0}
              max={CPU_STEPS.length - 1}
              step={1}
              disabled={smpBlocked || !draft.worker}
              value={cpuIndex}
              onChange={(e) => {
                const step = CPU_STEPS[Number(e.target.value)] ?? 1;
                setDraft((prev) => ({
                  ...prev,
                  cpus: step,
                  worker: step > 1 ? true : prev.worker,
                }));
              }}
              style={{ "--fill-pct": `${cpuPct}%` } as CSSProperties}
              className="vs-machine-slider"
              aria-label="CPUs"
            />

            <div className="mt-2.5 flex items-start justify-between font-mono text-xs">
              {CPU_STEPS.map((step) => {
                const active = draft.cpus === step;
                const isSuggested = step === suggestedCpus;
                return (
                  <button
                    key={step}
                    type="button"
                    disabled={smpBlocked && step > 1}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        cpus: step,
                        worker: step > 1 ? true : prev.worker,
                      }))
                    }
                    className="flex flex-col items-center gap-0.5 text-center disabled:opacity-40"
                  >
                    <span className={active ? "font-semibold text-fg-bright" : "text-fg-muted"}>
                      {step}
                    </span>
                    {isSuggested && <span className="text-[11px] text-ok">suggested</span>}
                  </button>
                );
              })}
            </div>

            <p className="mt-3 font-mono text-[11.5px] leading-relaxed text-fg-muted">
              {smpBlocked
                ? `SMP unavailable in this context (${caps?.smpBlocker}). Locked to 1 CPU.`
                : !draft.worker
                  ? "Worker thread disabled: single-CPU mode only. Re-enable Worker below to use SMP."
                  : "More than one boots the SMP kernel, each CPU in a Web Worker (as with Worker thread); a suspended session resumes on as many."}
            </p>
          </div>

          {/* Memory */}
          <div className="flex flex-col">
            <div className="mb-3 flex items-baseline justify-between font-mono text-xs">
              <span className="text-fg-muted">Memory</span>
              <span className="text-fg-bright">
                {formatMemoryMiB(draft.memoryMiB)}
                {draft.memoryMiB === autoMemoryMiB ? " (auto)" : ""}
              </span>
            </div>

            <input
              type="range"
              min={0}
              max={MEMORY_STEPS_MIB.length - 1}
              step={1}
              value={memIndex}
              onChange={(e) => {
                const step = MEMORY_STEPS_MIB[Number(e.target.value)] ?? 2048;
                setDraft((prev) => ({ ...prev, memoryMiB: step }));
              }}
              style={{ "--fill-pct": `${memPct}%` } as CSSProperties}
              className="vs-machine-slider"
              aria-label="Memory"
            />

            <div className="mt-2.5 flex items-start justify-between font-mono text-xs">
              {MEMORY_STEPS_MIB.map((step) => {
                const active = draft.memoryMiB === step;
                const isAuto = step === autoMemoryMiB;
                return (
                  <button
                    key={step}
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, memoryMiB: step }))}
                    className="flex flex-col items-center gap-0.5 text-center"
                  >
                    <span className={active ? "font-semibold text-fg-bright" : "text-fg-muted"}>
                      {formatMemoryTick(step)}
                    </span>
                    {isAuto && <span className="text-[11px] text-ok">auto</span>}
                  </button>
                );
              })}
            </div>

            <p
              className={`mt-3 font-mono text-[11.5px] leading-relaxed ${
                draft.memoryMiB < 512 ? "text-warn" : "text-fg-muted"
              }`}
            >
              {draft.memoryMiB < 512
                ? "Under 512 MiB may fail on ESP32 toolchains. Recommended: 1 GiB–2 GiB."
                : "Fixed guest RAM allocated at boot; falls back down automatically if the browser tab caps memory."}
            </p>
          </div>
        </div>

        {/* Kernel Options */}
        <div className="mt-6 grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-2">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-ctl border border-border bg-card p-3 hover:border-border-strong">
            <input
              type="checkbox"
              checked={draft.jit}
              onChange={(e) => setDraft((prev) => ({ ...prev, jit: e.target.checked }))}
              className="mt-0.5 accent-accent"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-fg-bright">Wasm JIT Tier</div>
              <div className="text-[11px] text-fg-muted">
                Compiles hot arm64 blocks to WebAssembly at runtime for fast builds.
              </div>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-ctl border border-border bg-card p-3 hover:border-border-strong">
            <input
              type="checkbox"
              checked={draft.worker}
              disabled={draft.cpus > 1}
              onChange={(e) => {
                const nextWorker = e.target.checked;
                setDraft((prev) => ({
                  ...prev,
                  worker: nextWorker,
                  cpus: nextWorker ? prev.cpus : 1,
                }));
              }}
              className="mt-0.5 accent-accent"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-fg-bright">Run Kernel in Web Worker</div>
              <div className="text-[11px] text-fg-muted">
                {draft.cpus > 1
                  ? "Required when CPUs > 1 so the UI stays responsive."
                  : "Keeps UI responsive and enables OPFS / multi-core SMP."}
              </div>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-ctl border border-border bg-card p-3 hover:border-border-strong sm:col-span-2">
            <input
              type="checkbox"
              checked={clangdEnabled}
              onChange={(e) => {
                const next = e.target.checked;
                setClangdEnabledState(next);
                setClangdEnabled(next);
              }}
              className="mt-0.5 accent-accent"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-fg-bright">
                C++ Language Server (clangd)
              </div>
              <div className="text-[11px] text-fg-muted">
                Opt-in compiler-backed C++ IntelliSense. Downloads ~91 MB once into the VM on next
                hover or completion. Basic Arduino and C++ completions work without it.
              </div>
            </div>
          </label>
        </div>

        {/* Footer */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <div className="flex items-center gap-3 text-xs text-fg-muted">
            {onShowPin && <Button onClick={onShowPin}>Show Pin</Button>}
            {onReplayTour && (
              <Button disabled={busy} onClick={onReplayTour}>
                Replay Pin tour
              </Button>
            )}
            {onReportProblem && <Button onClick={onReportProblem}>Report a problem</Button>}
            <button
              type="button"
              onClick={() =>
                setDraft({
                  cpus: suggestedCpus,
                  memoryMiB: autoMemoryMiB,
                  jit: true,
                  worker: true,
                })
              }
              className="text-xs text-accent-fg hover:underline"
            >
              Reset defaults
            </button>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={busy || isBooting}
              onClick={() => onApplyAndReboot(draft)}
            >
              {hasChanges ? "Apply and restart" : "Restart"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
