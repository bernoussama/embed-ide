import type { ReactNode } from "react";
import {
  identifyUsbBridge,
  type ConnectedBoardInfo,
} from "../hardware/device-port-manager.ts";
import { isLinuxDesktop, LINUX_BOARD_ACCESS_URL } from "../hardware/linux-access.ts";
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
import { RP2040_RUST_TARGET, RP2040_ZERO_BOARD } from "../toolchain/rp2040-rust.ts";
import {
  Badge,
  Button,
  Callout,
  IconButton,
  Meter,
  PropertyRow,
  Section,
  Select,
  StatTile,
  StatusDot,
  ViewHeader,
  type Tone,
} from "../ui/primitives.tsx";
import { ChipIcon, CheckIcon, CloseIcon, PlayIcon, SettingsIcon, StopIcon } from "./icons.tsx";

export interface HardwareInspectorPlatformIOProps {
  project: PlatformIOProject;
  activeEnv: PlatformIOEnvironment | null;
  analysis: PlatformIOEnvAnalysis | null;
  onSelectEnv: (envName: string) => void;
  onResetBoardToPlatformIO?: () => void;
}

interface HardwareInspectorPaneProps {
  /** Replaces the "Hardware" header title, e.g. with the right sidebar tabs. */
  headerTitle?: ReactNode;
  onClose: () => void;
  sketchDir: string;
  cargoManifest?: string | null;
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
  isStoppingBuild?: boolean;
  onBuild: () => void;
  onStopBuild?: () => void;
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
  headerTitle,
  onClose,
  sketchDir,
  cargoManifest,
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
  isStoppingBuild = false,
  onBuild,
  onStopBuild,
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
  const boardName = cargoManifest ? RP2040_ZERO_BOARD.name :
    BOARD_PRESETS.find((preset) => preset.fqbn === boardResolution.fqbn)?.name ??
    customBoardLabel;
  const canFlash = Boolean(caps?.canFlashHardware);
  const bridgeName = boardInfo ? identifyUsbBridge(boardInfo.usbInfo)?.chipName : undefined;
  const usbIds = boardInfo ? formatUsbIds(boardInfo.usbInfo) : null;
  const transportLabel = boardInfo
    ? boardInfo.transport === "webusb"
      ? `Direct USB · ${boardInfo.driverName ?? "usbserial"}`
      : "Web Serial"
    : "";
  const connectionTone: Tone = !canFlash ? "warn" : boardInfo ? "ok" : "neutral";
  const connectionLabel = !canFlash ? "Unavailable" : boardInfo ? "Attached" : "Disconnected";
  const vmTone: Tone =
    runtimeState.status === "ready" ? "ok" : runtimeState.status === "error" ? "err" : "warn";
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
    <div className="flex h-full min-h-0 flex-col">
      <ViewHeader
        title={headerTitle ?? "Hardware"}
        actions={
          <>
            {onOpenSettings && (
              <IconButton label="Settings" onClick={onOpenSettings}>
                <SettingsIcon size={14} />
              </IconButton>
            )}
            <IconButton label="Close Hardware Inspector (Ctrl/⌘+Alt+B)" onClick={onClose}>
              <CloseIcon size={13} />
            </IconButton>
          </>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pb-2.5">
        <div className="flex items-center gap-3 px-3.5">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-accent/12 text-accent">
            <ChipIcon size={26} />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-fg-bright">{boardName}</div>
            <div className="truncate font-mono text-xs text-fg-muted">
              {cargoManifest ? RP2040_RUST_TARGET : boardResolution.fqbn}
              {platformio && pioActiveEnv ? ` · env:${pioActiveEnv.name}` : ""}
            </div>
          </div>
        </div>

        {!cargoManifest && <div className="flex items-center gap-2 px-3">
          <Select
            value={boardResolution.fqbn}
            onChange={(e) => onChangeBoard(e.target.value)}
            className="min-w-0 flex-1"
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
          </Select>
          <Badge tone="accent">{boardResolution.source}</Badge>
        </div>}

        <div className="flex gap-1.5 px-3">
          {busyAction === "build" && onStopBuild ? (
            <Button
              variant="secondary"
              className="flex-1"
              icon={<StopIcon size={11} className="text-err" />}
              disabled={isStoppingBuild}
              onClick={onStopBuild}
              title="Stop active build"
            >
              {isStoppingBuild ? "Stopping…" : "Stop Build"}
            </Button>
          ) : (
            <Button
              variant="secondary"
              className="flex-1"
              icon={<CheckIcon size={13} className="text-ok" />}
              disabled={!isVmReady || busyAction !== null || Boolean(buildBlockedReason)}
              onClick={onBuild}
              title={buildBlockedReason ?? "Verify (Ctrl/⌘+Shift+B)"}
            >
              Verify
            </Button>
          )}
          <Button
            variant="primary"
            className="flex-1"
            icon={<PlayIcon size={11} />}
            disabled={!isVmReady || busyAction !== null || (!cargoManifest && !canFlash) || Boolean(buildBlockedReason)}
            onClick={onBuildAndFlash}
            title={
              buildBlockedReason
                ? buildBlockedReason
                : cargoManifest
                  ? "Build firmware and choose where to save the UF2"
                  : !canFlash
                  ? `USB flashing unavailable: ${caps?.serialBlockedReason ?? caps?.usbBlockedReason ?? "unsupported browser"}`
                  : "Compile and flash connected board"
            }
          >
            {busyAction === "flash" ? "Flashing…" : "Build & Flash"}
          </Button>
        </div>

        {cargoManifest && (
          <p className="px-3 text-xs text-fg-muted">
            Hold BOOT while plugging in the board to open the RPI-RP2 drive.
          </p>
        )}

        <div className="grid grid-cols-2 gap-1.5 px-3">
          {!cargoManifest && <StatTile
            label="Flash"
            value={memoryUsage ? `${memoryUsage.flashPercent}%` : "—"}
            detail={
              memoryUsage
                ? `${formatBytesCompact(memoryUsage.flashUsedBytes)} / ${formatBytesCompact(memoryUsage.flashMaxBytes)}`
                : "Not built"
            }
          >
            {memoryUsage && <Meter percent={memoryUsage.flashPercent} />}
          </StatTile>}
          {!cargoManifest && <StatTile
            label="SRAM"
            value={memoryUsage?.ramPercent !== undefined ? `${memoryUsage.ramPercent}%` : "—"}
            detail={
              memoryUsage?.ramUsedBytes !== undefined && memoryUsage.ramMaxBytes !== undefined
                ? `${formatBytesCompact(memoryUsage.ramUsedBytes)} / ${formatBytesCompact(memoryUsage.ramMaxBytes)}`
                : "Not built"
            }
          >
            {memoryUsage?.ramPercent !== undefined && <Meter percent={memoryUsage.ramPercent} />}
          </StatTile>}
          <StatTile
            label="Port"
            value={
              boardInfo ? (
                <span className="flex items-center gap-1.5">
                  <StatusDot tone="ok" />
                  <span className="truncate font-mono text-sm">{boardInfo.portPath}</span>
                </span>
              ) : (
                "None"
              )
            }
            detail={
              boardInfo
                ? [transportLabel, bridgeName].filter(Boolean).join(" · ")
                : canFlash
                  ? "Not connected"
                  : "USB unavailable"
            }
          />
          <StatTile
            label="Last build"
            value={lastBuildSummary ? `${(lastBuildSummary.durationMs / 1000).toFixed(1)} s` : "—"}
            valueClassName={
              lastBuildSummary ? (lastBuildSummary.ok ? "text-ok" : "text-err") : undefined
            }
            detail={lastBuildSummary ? (lastBuildSummary.ok ? "passed" : "failed") : "Not built"}
          />
        </div>

        <div>
          <Section title="Connection" meta={<Badge tone={connectionTone}>{connectionLabel}</Badge>}>
            <div className="flex flex-col gap-2">
              {boardInfo ? (
                <div className="flex flex-col gap-0.5 px-3 text-ui">
                  <div className="font-medium text-fg-bright">{boardInfo.label}</div>
                  {usbIds && <div className="font-mono text-xs text-fg-muted">{usbIds}</div>}
                </div>
              ) : (
                <div className="px-3 text-xs text-fg-muted">
                  {!canFlash
                    ? (caps?.serialBlockedReason ?? caps?.usbBlockedReason ?? "USB flashing unavailable.")
                    : "No board attached. Use Direct USB for driverless CH340 / CP210x / FTDI / PL2303."}
                </div>
              )}

              <div className="flex flex-col gap-1.5 px-3">
                {boardInfo ? (
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      disabled={busyAction !== null || isConnectingBoard}
                      onClick={onConnectBoard}
                    >
                      Disconnect
                    </Button>
                    <Button onClick={onOpenSerialMonitor}>Serial Monitor</Button>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-1.5">
                      <Button
                        disabled={!caps?.canUseWebSerial || busyAction !== null || isConnectingBoard}
                        onClick={onConnectBoard}
                        title={
                          caps?.serialBlockedReason ??
                          "Connect via host OS serial driver (/dev/ttyACM0)"
                        }
                      >
                        Web Serial
                      </Button>
                      <Button
                        disabled={
                          !caps?.canUseWebUsb || !isVmReady || busyAction !== null || isConnectingBoard
                        }
                        onClick={onConnectUsb}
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
                      </Button>
                    </div>
                    <Button onClick={onOpenSerialMonitor}>Serial Monitor</Button>
                  </>
                )}
              </div>

              <div className="px-3 text-[11px] text-fg-dim">
                Built-in VM drivers: ch341 · cp210x · ftdi_sio · pl2303
              </div>

              {!boardInfo && canFlash && isLinuxDesktop() && (
                <div className="px-3 text-xs text-fg-muted">
                  On Linux, the browser needs a one-time permission to open USB boards.{" "}
                  <a
                    className="text-accent-fg hover:underline"
                    href={LINUX_BOARD_ACCESS_URL}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Set up board access
                  </a>
                </div>
              )}
            </div>
          </Section>

          {cargoManifest ? (
            <Section title="Rust">
              <PropertyRow label="Manifest" value={cargoManifest} />
            </Section>
          ) : platformio ? (
            <Section
              title="PlatformIO"
              meta={
                <Badge
                  tone={
                    platformio.analysis
                      ? platformio.analysis.isArduinoFramework
                        ? "ok"
                        : "err"
                      : "neutral"
                  }
                >
                  {platformio.analysis
                    ? platformio.analysis.isArduinoFramework
                      ? "Arduino"
                      : "Unsupported"
                    : "platformio.ini"}
                </Badge>
              }
            >
              <div className="flex flex-col gap-2">
                {platformio.project.environments.length > 0 && (
                  <div className="px-3">
                    <Select
                      value={pioActiveEnv?.name ?? ""}
                      disabled={busyAction !== null}
                      onChange={(e) => platformio.onSelectEnv(e.target.value)}
                      title="Select active PlatformIO [env:*] environment"
                    >
                      {platformio.project.environments.map((env) => (
                        <option key={env.name} value={env.name}>
                          env:{env.name}
                          {env.board ? ` (${env.board})` : ""}
                        </option>
                      ))}
                    </Select>
                  </div>
                )}

                <div>
                  {pioActiveEnv && (
                    <>
                      <PropertyRow
                        label="Framework"
                        value={pioActiveEnv.frameworks.join(", ") || "unspecified"}
                      />
                      <PropertyRow label="Board ID" value={pioActiveEnv.board ?? "unspecified"} />
                      {pioActiveEnv.monitorSpeed !== undefined && (
                        <PropertyRow label="Monitor" value={`${pioActiveEnv.monitorSpeed} baud`} />
                      )}
                      {pioActiveEnv.uploadSpeed !== undefined && (
                        <PropertyRow label="Upload" value={`${pioActiveEnv.uploadSpeed} baud`} />
                      )}
                      {pioActiveEnv.buildFlags.length > 0 && (
                        <PropertyRow
                          label="Build Flags"
                          title={pioActiveEnv.buildFlags.join(" ")}
                          value={`${pioActiveEnv.buildFlags.length} flag${pioActiveEnv.buildFlags.length === 1 ? "" : "s"}`}
                        />
                      )}
                    </>
                  )}
                  <PropertyRow label="Project" value={platformio.project.projectDir} />
                  <PropertyRow label="src" value={pioSrcDisplay} />
                </div>

                {pioDiagnostics.length > 0 && (
                  <div className="flex flex-col gap-1.5 px-3">
                    {pioDiagnostics.map((diag, idx) => (
                      <Callout
                        key={`${diag.code}:${diag.envName ?? ""}:${idx}`}
                        tone={
                          diag.severity === "error"
                            ? "err"
                            : diag.severity === "warning"
                              ? "warn"
                              : "neutral"
                        }
                      >
                        {diag.message}
                      </Callout>
                    ))}
                  </div>
                )}

                {platformio.onResetBoardToPlatformIO && (
                  <div className="px-3">
                    <Button
                      className="w-full"
                      onClick={platformio.onResetBoardToPlatformIO}
                      title="Clear manual preset override and use board from platformio.ini"
                    >
                      Reset to platformio.ini
                    </Button>
                  </div>
                )}
              </div>
            </Section>
          ) : (
            <Section title="Sketch">
              <div className="flex flex-col gap-2">
                <PropertyRow label="Sketch" value={sketchDir} />
                <div className="px-3">
                  <Button
                    className="w-full"
                    onClick={onSaveSketchYaml}
                    title="Write sketch.yaml into active sketch directory"
                  >
                    Save sketch.yaml
                  </Button>
                </div>
              </div>
            </Section>
          )}

          <Section
            title="Linux VM"
            defaultOpen={false}
            meta={
              <>
                <StatusDot tone={vmTone} pulse={vmTone === "warn"} />
                <span>{runtimeState.status}</span>
              </>
            }
          >
            <div className="flex flex-col gap-2">
              <div>
                {runtimeState.status === "ready" ? (
                  <>
                    <PropertyRow label="vCPU" value={runtimeState.cpus} />
                    <PropertyRow label="Memory" value={formatMemoryMiB(runtimeState.memoryMiB)} />
                    <PropertyRow label="Storage" value={storageMode} />
                    <PropertyRow label="Toolchains" value="/opt/toolchains (EROFS)" />
                  </>
                ) : (
                  <div className="px-3 text-xs text-fg-muted">{runtimeState.stageLabel}</div>
                )}
              </div>
              <div className="flex gap-1.5 px-3">
                <Button className="flex-1" onClick={onOpenShell}>
                  Open Shell
                </Button>
                {onOpenSettings && (
                  <Button className="flex-1" onClick={onOpenSettings}>
                    Settings
                  </Button>
                )}
              </div>
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}
