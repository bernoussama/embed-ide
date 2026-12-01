import {
  identifyUsbBridge,
  type ConnectedBoardInfo,
} from "../hardware/device-port-manager.ts";
import { formatMemoryMiB } from "../kernel/machine-settings.ts";
import type { BrowserCapabilities, KernelRuntimeState } from "../kernel/runtime.ts";
import {
  BOARD_PRESETS,
  type BoardResolution,
  type BuildMemoryUsage,
} from "../toolchain/arduino-cli.ts";
import {
  formatBoardLabel,
  type PlatformIOEnvAnalysis,
  type PlatformIOEnvironment,
  type PlatformIOProject,
} from "../toolchain/platformio.ts";
import { CheckIcon, CloseIcon, PlayIcon } from "./icons.tsx";

export interface HardwareInspectorPlatformIOProps {
  project: PlatformIOProject;
  activeEnv: PlatformIOEnvironment | null;
  analysis: PlatformIOEnvAnalysis | null;
  onSelectEnv: (envName: string) => void;
  onResetBoardToPlatformIO?: () => void;
}

interface HardwareInspectorPaneProps {
  onClose: () => void;
  sketchDir: string;
  boardResolution: BoardResolution;
  onChangeBoard: (fqbn: string) => void;
  onSaveSketchYaml: () => void;
  caps: BrowserCapabilities | null;
  boardInfo: ConnectedBoardInfo | null;
  onConnectBoard: () => void;
  onConnectUsb: () => void;
  onOpenSerialMonitor: () => void;
  isVmReady: boolean;
  isConnectingBoard?: boolean;
  busyAction: "build" | "flash" | null;
  onBuild: () => void;
  onBuildAndFlash: () => void;
  memoryUsage: BuildMemoryUsage | null;
  lastBuildSummary: { ok: boolean; durationMs: number } | null;
  runtimeState: KernelRuntimeState;
  onOpenShell: () => void;
  onOpenSettings?: () => void;
  platformio?: HardwareInspectorPlatformIOProps | null;
  buildBlockedReason?: string | null;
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
  onConnectUsb,
  onOpenSerialMonitor,
  isVmReady,
  isConnectingBoard = false,
  busyAction,
  onBuild,
  onBuildAndFlash,
  memoryUsage,
  lastBuildSummary,
  runtimeState,
  onOpenShell,
  onOpenSettings,
  platformio,
  buildBlockedReason,
}: HardwareInspectorPaneProps) {
  const storageMode = caps?.opfsBlockedReason ? "IndexedDB fallback" : "OPFS persistent";
  const hasPresetMatch = BOARD_PRESETS.some((preset) => preset.fqbn === boardResolution.fqbn);
  const customBoardLabel = formatBoardLabel(boardResolution.fqbn);
  const pioDiagnostics = platformio
    ? [
        ...platformio.project.parseDiagnostics,
        ...(platformio.analysis?.diagnostics ?? []),
      ]
    : [];
  const pioActiveEnv = platformio?.activeEnv ?? null;
  const pioSrcDisplay = platformio
    ? platformio.project.platformio.srcDir === "."
      ? platformio.project.projectDir
      : platformio.project.projectDir === "/"
        ? `/${platformio.project.platformio.srcDir}`
        : `${platformio.project.projectDir}/${platformio.project.platformio.srcDir}`
    : sketchDir;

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
            disabled={!isVmReady || busyAction !== null || Boolean(buildBlockedReason)}
            onClick={onBuild}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded border border-[#3c3c3c] bg-[#2a2d2e] text-xs font-semibold text-white hover:bg-[#373a3d] disabled:opacity-40"
            title={buildBlockedReason ?? "Verify / Build Sketch (Ctrl/⌘+Shift+B)"}
          >
            <CheckIcon size={13} className="text-[#4ec9b0]" />
            <span>{busyAction === "build" ? "Building..." : "Verify"}</span>
          </button>
          <button
            type="button"
            disabled={
              !isVmReady ||
              busyAction !== null ||
              !caps?.canFlashHardware ||
              Boolean(buildBlockedReason)
            }
            onClick={onBuildAndFlash}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded bg-[#0078d4] text-xs font-semibold text-white hover:bg-[#1c8ae6] disabled:opacity-40"
            title={
              buildBlockedReason
                ? buildBlockedReason
                : !caps?.canFlashHardware
                  ? `USB flashing unavailable: ${caps?.serialBlockedReason ?? caps?.usbBlockedReason ?? "unsupported browser"}`
                  : "Compile and flash connected board"
            }
          >
            <PlayIcon size={11} />
            <span>{busyAction === "flash" ? "Flashing..." : "Build & Flash"}</span>
          </button>
        </div>

        {platformio && (
          <section className="flex flex-col gap-2 rounded border border-[#2b2b2b] bg-[#222222] p-2.5">
            <div className="flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-[#8b949e] uppercase">
              <span>PlatformIO</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium normal-case ${
                  platformio.analysis
                    ? platformio.analysis.isArduinoFramework
                      ? "bg-[#2ea043]/20 text-[#7ee787]"
                      : "bg-rose-500/20 text-rose-300"
                    : "bg-[#2b2b2b] text-[#cccccc]"
                }`}
              >
                {platformio.analysis
                  ? platformio.analysis.isArduinoFramework
                    ? "Arduino"
                    : "Unsupported"
                  : "platformio.ini"}
              </span>
            </div>

            {platformio.project.environments.length > 0 && (
              <select
                value={pioActiveEnv?.name ?? ""}
                disabled={busyAction !== null}
                onChange={(e) => platformio.onSelectEnv(e.target.value)}
                className="h-7 w-full rounded border border-[#3c3c3c] bg-[#252526] px-2 text-xs text-white outline-none focus:border-[#0078d4] disabled:opacity-50"
                title="Select active PlatformIO [env:*] environment"
              >
                {platformio.project.environments.map((env) => (
                  <option key={env.name} value={env.name}>
                    env:{env.name}
                    {env.board ? ` (${env.board})` : ""}
                  </option>
                ))}
              </select>
            )}

            {pioActiveEnv && (
              <div className="flex flex-col gap-1 text-[11px] text-[#8b949e]">
                <div className="flex items-center justify-between gap-2">
                  <span>Framework</span>
                  <span className="truncate font-mono text-[#cccccc]">
                    {pioActiveEnv.frameworks.join(", ") || "unspecified"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>Board ID</span>
                  <span className="truncate font-mono text-[#cccccc]">
                    {pioActiveEnv.board ?? "unspecified"}
                  </span>
                </div>
                {pioActiveEnv.monitorSpeed !== undefined && (
                  <div className="flex items-center justify-between gap-2">
                    <span>Monitor</span>
                    <span className="font-mono text-[#cccccc]">
                      {pioActiveEnv.monitorSpeed} baud
                    </span>
                  </div>
                )}
                {pioActiveEnv.uploadSpeed !== undefined && (
                  <div className="flex items-center justify-between gap-2">
                    <span>Upload</span>
                    <span className="font-mono text-[#cccccc]">
                      {pioActiveEnv.uploadSpeed} baud
                    </span>
                  </div>
                )}
                {pioActiveEnv.buildFlags.length > 0 && (
                  <div
                    className="flex items-center justify-between gap-2"
                    title={pioActiveEnv.buildFlags.join(" ")}
                  >
                    <span>Build Flags</span>
                    <span className="font-mono text-[#cccccc]">
                      {pioActiveEnv.buildFlags.length} flag
                      {pioActiveEnv.buildFlags.length === 1 ? "" : "s"}
                    </span>
                  </div>
                )}
              </div>
            )}

            {pioDiagnostics.length > 0 && (
              <div className="flex flex-col gap-1.5">
                {pioDiagnostics.map((diag, idx) => (
                  <div
                    key={`${diag.code}:${diag.envName ?? ""}:${idx}`}
                    className={`rounded border px-2 py-1.5 text-[11px] leading-snug ${
                      diag.severity === "error"
                        ? "border-rose-500/30 bg-rose-950/35 text-rose-200"
                        : diag.severity === "warning"
                          ? "border-amber-500/30 bg-amber-950/30 text-amber-200"
                          : "border-[#3c3c3c] bg-[#252526] text-[#cccccc]"
                    }`}
                  >
                    {diag.message}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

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
            {!hasPresetMatch && (
              <option value={boardResolution.fqbn}>
                {customBoardLabel === boardResolution.fqbn
                  ? boardResolution.fqbn
                  : `${customBoardLabel} (${boardResolution.fqbn})`}
              </option>
            )}
            {BOARD_PRESETS.map((preset) => (
              <option key={preset.fqbn} value={preset.fqbn}>
                {preset.name} ({preset.fqbn})
              </option>
            ))}
          </select>

          {platformio ? (
            <div className="flex flex-col gap-1 text-[11px] text-[#8b949e]">
              <div className="flex items-center justify-between gap-2">
                <span>Project</span>
                <span className="truncate font-mono text-[#cccccc]">
                  {platformio.project.projectDir}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>src</span>
                <span className="truncate font-mono text-[#cccccc]">{pioSrcDisplay}</span>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#8b949e]">
              <span>Sketch</span>
              <span className="truncate font-mono text-[#cccccc]">{sketchDir}</span>
            </div>
          )}

          {platformio ? (
            platformio.onResetBoardToPlatformIO && (
              <button
                type="button"
                onClick={platformio.onResetBoardToPlatformIO}
                className="h-7 w-full rounded border border-[#3c3c3c] bg-[#2a2d2e] text-xs font-medium text-[#cccccc] hover:bg-[#373a3d] hover:text-white"
                title="Clear manual preset override and use board from platformio.ini"
              >
                Reset to platformio.ini
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={onSaveSketchYaml}
              className="h-7 w-full rounded border border-[#3c3c3c] bg-[#2a2d2e] text-xs font-medium text-[#cccccc] hover:bg-[#373a3d] hover:text-white"
              title="Write sketch.yaml into active sketch directory"
            >
              Save sketch.yaml
            </button>
          )}
        </section>

        {/* 3. USB & Serial Drivers Card */}
        <section className="flex flex-col gap-2 rounded border border-[#2b2b2b] bg-[#222222] p-2.5">
          <div className="flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-[#8b949e] uppercase">
            <span>USB &amp; Serial Drivers</span>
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
              <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-[#4ec9b0]">
                <span>{boardInfo.portPath}</span>
                <span className="rounded bg-[#252526] px-1.5 py-0.5 text-[10px] text-[#9cdcfe]">
                  {boardInfo.transport === "webusb"
                    ? `Direct USB · ${boardInfo.driverName ?? "usbserial"}`
                    : "Web Serial"}
                </span>
              </div>
              {(identifyUsbBridge(boardInfo.usbInfo) || formatUsbIds(boardInfo.usbInfo)) && (
                <div className="font-mono text-[10.5px] text-[#8b949e]">
                  {[
                    identifyUsbBridge(boardInfo.usbInfo)?.chipName,
                    formatUsbIds(boardInfo.usbInfo),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              )}
            </div>
          ) : (
            <div className="text-[11.5px] text-[#8b949e]">
              {!caps?.canFlashHardware
                ? caps?.serialBlockedReason ?? caps?.usbBlockedReason ?? "USB flashing unavailable."
                : "No board attached. Use Direct USB for driverless CH340 / CP210x / FTDI / PL2303."}
            </div>
          )}

          {boardInfo ? (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={busyAction !== null || isConnectingBoard}
                onClick={onConnectBoard}
                className="h-7 rounded border border-[#2ea043]/40 bg-[#2ea043]/15 text-xs font-medium text-[#7ee787] transition hover:bg-[#2ea043]/25 disabled:opacity-40"
              >
                Disconnect
              </button>
              <button
                type="button"
                onClick={onOpenSerialMonitor}
                className="h-7 rounded border border-[#3c3c3c] bg-[#2a2d2e] text-xs font-medium text-[#cccccc] hover:bg-[#373a3d] hover:text-white"
              >
                Serial Monitor
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={!caps?.canUseWebSerial || busyAction !== null || isConnectingBoard}
                  onClick={onConnectBoard}
                  className="h-7 rounded border border-[#3c3c3c] bg-[#2a2d2e] text-xs font-medium text-[#cccccc] transition hover:bg-[#373a3d] hover:text-white disabled:opacity-40"
                  title={
                    caps?.serialBlockedReason ??
                    "Connect via host OS serial driver (/dev/ttyACM0)"
                  }
                >
                  Web Serial
                </button>
                <button
                  type="button"
                  disabled={!caps?.canUseWebUsb || !isVmReady || busyAction !== null || isConnectingBoard}
                  onClick={onConnectUsb}
                  className="h-7 rounded border border-[#0078d4]/40 bg-[#0078d4]/15 text-xs font-medium text-[#6cb6ff] transition hover:bg-[#0078d4]/25 hover:text-white disabled:opacity-40"
                  title={
                    caps?.usbBlockedReason ??
                    (!isVmReady
                      ? "Wait for unkernel Linux VM to finish booting"
                      : isConnectingBoard
                        ? "Connecting USB board..."
                        : "Pass raw USB device directly to unkernel built-in ch341, cp210x, ftdi_sio, pl2303 drivers (/dev/ttyUSB0)")
                  }
                >
                  {isConnectingBoard ? "Connecting..." : "Direct USB"}
                </button>
              </div>
              <button
                type="button"
                onClick={onOpenSerialMonitor}
                className="h-7 w-full rounded border border-[#3c3c3c] bg-[#2a2d2e] text-xs font-medium text-[#cccccc] hover:bg-[#373a3d] hover:text-white"
              >
                Serial Monitor
              </button>
            </div>
          )}

          <div className="text-[10px] text-[#6e7681]">
            Built-in VM drivers: ch341 · cp210x · ftdi_sio · pl2303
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
