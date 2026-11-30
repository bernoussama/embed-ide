import type { ConnectedBoardInfo } from "../hardware/device-port-manager.ts";
import { formatMemoryMiB } from "../kernel/machine-settings.ts";
import type { BrowserCapabilities, KernelRuntimeState } from "../kernel/runtime.ts";
import {
  BOARD_PRESETS,
  type BoardResolution,
  type BuildMemoryUsage,
} from "../toolchain/arduino-cli.ts";
import { CheckIcon, CloseIcon, PlayIcon } from "./icons.tsx";

interface HardwareInspectorPaneProps {
  onClose: () => void;
  sketchDir: string;
  boardResolution: BoardResolution;
  onChangeBoard: (fqbn: string) => void;
  onSaveSketchYaml: () => void;
  caps: BrowserCapabilities | null;
  boardInfo: ConnectedBoardInfo | null;
  onConnectBoard: () => void;
  onOpenSerialMonitor: () => void;
  isVmReady: boolean;
  busyAction: "build" | "flash" | null;
  onBuild: () => void;
  onBuildAndFlash: () => void;
  memoryUsage: BuildMemoryUsage | null;
  lastBuildSummary: { ok: boolean; durationMs: number } | null;
  runtimeState: KernelRuntimeState;
  onOpenShell: () => void;
  onOpenSettings?: () => void;
}

function formatBytesCompact(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatUsbIds(info: ConnectedBoardInfo["usbInfo"]): string | null {
  if (info.usbVendorId === undefined) return null;
  const vid = `0x${info.usbVendorId.toString(16).padStart(4, "0")}`;
  const pid =
    info.usbProductId !== undefined
      ? ` · PID 0x${info.usbProductId.toString(16).padStart(4, "0")}`
      : "";
  return `VID ${vid}${pid}`;
}

export function HardwareInspectorPane({
  onClose,
  sketchDir,
  boardResolution,
  onChangeBoard,
  onSaveSketchYaml,
  caps,
  boardInfo,
  onConnectBoard,
  onOpenSerialMonitor,
  isVmReady,
  busyAction,
  onBuild,
  onBuildAndFlash,
  memoryUsage,
  lastBuildSummary,
  runtimeState,
  onOpenShell,
  onOpenSettings,
}: HardwareInspectorPaneProps) {
  const storageMode = caps?.opfsBlockedReason ? "IndexedDB fallback" : "OPFS persistent";

  return (
    <aside className="flex h-full min-h-0 w-[272px] shrink-0 flex-col border-l border-[#2b2b2b] bg-[#181818]">
      <div className="flex h-[35px] shrink-0 items-center justify-between border-b border-[#2b2b2b] px-3 text-[11px] font-semibold tracking-wider text-[#cccccc]">
        <span>HARDWARE INSPECTOR</span>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-[#8b949e] hover:bg-[#2a2d2e] hover:text-white"
          title="Close Hardware Inspector (Ctrl/⌘+Alt+B)"
        >
          <CloseIcon size={13} />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-2.5">
        {/* 1. Primary Build & Flash Actions */}
        <div className="grid grid-cols-[1fr_1.4fr] gap-2">
          <button
            type="button"
            disabled={!isVmReady || busyAction !== null}
            onClick={onBuild}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded border border-[#3c3c3c] bg-[#2a2d2e] text-xs font-semibold text-white hover:bg-[#373a3d] disabled:opacity-40"
          >
            <CheckIcon size={13} className="text-[#4ec9b0]" />
            <span>{busyAction === "build" ? "Building..." : "Verify"}</span>
          </button>
          <button
            type="button"
            disabled={!isVmReady || busyAction !== null || !caps?.canFlashHardware}
            onClick={onBuildAndFlash}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded bg-[#0078d4] text-xs font-semibold text-white hover:bg-[#1c8ae6] disabled:opacity-40"
            title={
              caps?.serialBlockedReason
                ? `Web Serial unavailable: ${caps.serialBlockedReason}`
                : "Compile and flash connected board"
            }
          >
            <PlayIcon size={11} />
            <span>{busyAction === "flash" ? "Flashing..." : "Build & Flash"}</span>
          </button>
        </div>

        {/* 2. Target Board Card */}
        <section className="flex flex-col gap-2 rounded border border-[#2b2b2b] bg-[#222222] p-2.5">
          <div className="flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-[#8b949e] uppercase">
            <span>Target Board</span>
            <span className="rounded-full bg-[#0078d4]/15 px-2 py-0.5 text-[10px] font-medium text-[#6cb6ff] normal-case">
              {boardResolution.source}
            </span>
          </div>

          <select
            value={boardResolution.fqbn}
            onChange={(e) => onChangeBoard(e.target.value)}
            className="h-7 w-full rounded border border-[#3c3c3c] bg-[#252526] px-2 text-xs text-white outline-none focus:border-[#0078d4]"
          >
            {BOARD_PRESETS.map((preset) => (
              <option key={preset.fqbn} value={preset.fqbn}>
                {preset.name} ({preset.fqbn})
              </option>
            ))}
          </select>

          <div className="flex items-center justify-between gap-2 text-[11px] text-[#8b949e]">
            <span>Sketch</span>
            <span className="truncate font-mono text-[#cccccc]">{sketchDir}</span>
          </div>

          <button
            type="button"
            onClick={onSaveSketchYaml}
            className="h-7 w-full rounded border border-[#3c3c3c] bg-[#2a2d2e] text-xs font-medium text-[#cccccc] hover:bg-[#373a3d] hover:text-white"
            title="Write sketch.yaml into active sketch directory"
          >
            Save sketch.yaml
          </button>
        </section>

        {/* 3. USB Web Serial Card */}
        <section className="flex flex-col gap-2 rounded border border-[#2b2b2b] bg-[#222222] p-2.5">
          <div className="flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-[#8b949e] uppercase">
            <span>USB Web Serial</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium normal-case ${
                !caps?.canFlashHardware
                  ? "bg-amber-500/15 text-amber-300"
                  : boardInfo
                    ? "bg-[#2ea043]/20 text-[#7ee787]"
                    : "bg-[#2b2b2b] text-[#8b949e]"
              }`}
            >
              {!caps?.canFlashHardware
                ? "Unavailable"
                : boardInfo
                  ? "Attached"
                  : "Disconnected"}
            </span>
          </div>

          {boardInfo ? (
            <div className="flex flex-col gap-0.5 text-[11.5px]">
              <div className="font-medium text-white">{boardInfo.label}</div>
              <div className="font-mono text-[11px] text-[#4ec9b0]">
                /dev/ttyACM{boardInfo.slot}
              </div>
              {formatUsbIds(boardInfo.usbInfo) && (
                <div className="font-mono text-[10.5px] text-[#8b949e]">
                  {formatUsbIds(boardInfo.usbInfo)}
                </div>
              )}
            </div>
          ) : (
            <div className="text-[11.5px] text-[#8b949e]">
              {caps?.serialBlockedReason
                ? caps.serialBlockedReason
                : "No USB serial device attached."}
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={!caps?.canFlashHardware}
              onClick={onConnectBoard}
              className={`h-7 rounded border text-xs font-medium transition disabled:opacity-40 ${
                boardInfo
                  ? "border-[#2ea043]/40 bg-[#2ea043]/15 text-[#7ee787] hover:bg-[#2ea043]/25"
                  : "border-[#3c3c3c] bg-[#2a2d2e] text-[#cccccc] hover:bg-[#373a3d] hover:text-white"
              }`}
            >
              {boardInfo ? "Disconnect" : "Connect Board"}
            </button>
            <button
              type="button"
              onClick={onOpenSerialMonitor}
              className="h-7 rounded border border-[#3c3c3c] bg-[#2a2d2e] text-xs font-medium text-[#cccccc] hover:bg-[#373a3d] hover:text-white"
            >
              Serial Monitor
            </button>
          </div>
        </section>

        {/* 4. Memory Footprint Card */}
        <section className="flex flex-col gap-2 rounded border border-[#2b2b2b] bg-[#222222] p-2.5">
          <div className="flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-[#8b949e] uppercase">
            <span>Memory Footprint</span>
            {lastBuildSummary ? (
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold normal-case ${
                  lastBuildSummary.ok
                    ? "bg-[#2ea043]/20 text-[#7ee787]"
                    : "bg-rose-500/20 text-rose-300"
                }`}
              >
                {lastBuildSummary.ok ? "PASS" : "FAIL"} {(lastBuildSummary.durationMs / 1000).toFixed(1)}s
              </span>
            ) : (
              <span className="text-[10px] text-[#6e7681] normal-case">Not built</span>
            )}
          </div>

          {memoryUsage ? (
            <div className="flex flex-col gap-2.5 text-[11px]">
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[#cccccc]">
                  <span>Flash Storage</span>
                  <span className="font-mono text-[10.5px]">
                    {formatBytesCompact(memoryUsage.flashUsedBytes)} /{" "}
                    {formatBytesCompact(memoryUsage.flashMaxBytes)} ({memoryUsage.flashPercent}%)
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#181818]">
                  <div
                    className="h-full rounded-full bg-[#4ec9b0] transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(2, memoryUsage.flashPercent))}%` }}
                  />
                </div>
              </div>

              {memoryUsage.ramUsedBytes !== undefined &&
                memoryUsage.ramMaxBytes !== undefined &&
                memoryUsage.ramPercent !== undefined && (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[#cccccc]">
                      <span>Dynamic SRAM</span>
                      <span className="font-mono text-[10.5px]">
                        {formatBytesCompact(memoryUsage.ramUsedBytes)} /{" "}
                        {formatBytesCompact(memoryUsage.ramMaxBytes)} ({memoryUsage.ramPercent}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#181818]">
                      <div
                        className="h-full rounded-full bg-[#0078d4] transition-all duration-300"
                        style={{ width: `${Math.min(100, Math.max(2, memoryUsage.ramPercent))}%` }}
                      />
                    </div>
                  </div>
                )}
            </div>
          ) : (
            <div className="text-[11.5px] text-[#8b949e]">
              Run Verify or Build &amp; Flash to measure Flash and SRAM usage.
            </div>
          )}
        </section>

        {/* 5. Unkernel Linux VM Telemetry */}
        <section className="flex flex-col gap-2 rounded border border-[#2b2b2b] bg-[#222222] p-2.5">
          <div className="flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-[#8b949e] uppercase">
            <span>Unkernel Linux VM</span>
            <span className="flex items-center gap-1.5 text-[10px] font-medium text-[#cccccc] normal-case">
              <span
                className={`h-2 w-2 rounded-full ${
                  runtimeState.status === "ready"
                    ? "bg-[#3fb950]"
                    : runtimeState.status === "error"
                      ? "bg-rose-500"
                      : "animate-pulse bg-amber-400"
                }`}
              />
              <span>{runtimeState.status}</span>
            </span>
          </div>

          <div className="flex flex-col gap-0.5 text-[11.5px] text-[#cccccc]">
            <div>
              {runtimeState.status === "ready"
                ? `Debian arm64 · ${runtimeState.cpus} vCPU · ${formatMemoryMiB(runtimeState.memoryMiB)}`
                : runtimeState.stageLabel}
            </div>
            <div className="text-[11px] text-[#8b949e]">
              {storageMode} · /opt/toolchains (EROFS)
            </div>
          </div>

          <div className={onOpenSettings ? "grid grid-cols-2 gap-1.5" : ""}>
            <button
              type="button"
              onClick={onOpenShell}
              className="h-7 w-full rounded border border-[#3c3c3c] bg-[#2a2d2e] text-xs font-medium text-[#cccccc] hover:bg-[#373a3d] hover:text-white"
            >
              Open Shell
            </button>
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="h-7 w-full rounded border border-[#3c3c3c] bg-[#2a2d2e] text-xs font-medium text-[#cccccc] hover:bg-[#373a3d] hover:text-white"
              >
                Settings
              </button>
            )}
          </div>
        </section>
      </div>
    </aside>
  );
}
