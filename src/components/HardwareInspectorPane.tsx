import { useState, type ReactNode } from "react";
import { FLASH_UNAVAILABLE_REASON } from "../browser/capabilities.ts";
import { identifyUsbBridge, type ConnectedBoardInfo } from "../hardware/device-port-manager.ts";
import { isLinuxDesktop, LINUX_BOARD_ACCESS_URL } from "../hardware/linux-access.ts";
import type { WaitStatusData } from "../kernel/boot-progress.ts";
import type { BrowserCapabilities } from "../kernel/runtime.ts";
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
import { Button, Callout, cx, IconButton, Meter, Select, ViewHeader } from "../ui/primitives.tsx";
import {
  CheckIcon,
  CloseIcon,
  DownloadIcon,
  SettingsIcon,
  StopIcon,
  UploadIcon,
} from "./icons.tsx";
import { WaitStatus } from "./WaitStatus.tsx";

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
  /** Last upload to the current target (Rust: UF2 offered for saving); null when none. */
  uploadState: "ok" | "failed" | null;
  /** Non-null when build tools aren't usable; a full user-facing sentence. */
  vmError: string | null;
  /** Current boot step with real progress/elapsed while the VM starts. */
  bootStatus?: WaitStatusData | null;
  onRetryBoot: () => void;
  onOpenSettings?: () => void;
  platformio?: HardwareInspectorPlatformIOProps | null;
  buildBlockedReason?: string | null;
  /** Why flashing can't work in this browser; shared with the compatibility notice. */
  flashBlockedReason?: string | null;
}

function formatBytesCompact(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

type StepStatus = "todo" | "current" | "done" | "blocked";

const MARKER_STYLES: Record<StepStatus, string> = {
  todo: "border-border-strong text-fg-muted",
  current: "border-accent-fg text-accent-fg",
  done: "border-transparent bg-ok/18 text-ok",
  blocked: "border-err text-err",
};

/** One numbered step: marker column joined to its neighbours by a thin line, title, right-aligned value, optional content. */
function Step({
  n,
  title,
  status,
  value,
  children,
}: {
  n: number;
  title: string;
  status: StepStatus;
  value?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div
      className={cx(
        "relative grid grid-cols-[22px_1fr] gap-x-2.5 px-3.5 py-2.5",
        n > 1 &&
          "before:absolute before:top-[-10px] before:left-[25px] before:h-5 before:border-l before:border-border-strong",
      )}
    >
      <div
        className={cx(
          "relative z-1 grid h-[22px] w-[22px] place-items-center rounded-full border bg-card text-label",
          MARKER_STYLES[status],
        )}
      >
        {status === "done" ? <CheckIcon size={12} /> : n}
      </div>
      <div
        data-pin={n === 1 ? "board" : undefined}
        className="flex min-h-[22px] min-w-0 items-center gap-2 text-ui"
      >
        <span className="font-semibold text-fg-bright">{title}</span>
        {value !== undefined && (
          <span className="ml-auto flex min-w-0 items-center gap-2 text-right text-xs text-fg-muted">
            {value}
          </span>
        )}
      </div>
      {children && <div className="col-start-2 mt-2 flex flex-col gap-2">{children}</div>}
    </div>
  );
}

function LinkButton({ className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        "shrink-0 text-accent-fg hover:underline disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
    />
  );
}

export function HardwareInspectorPane({
  headerTitle,
  onClose,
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
  uploadState,
  vmError,
  bootStatus = null,
  onRetryBoot,
  onOpenSettings,
  platformio,
  buildBlockedReason,
  flashBlockedReason,
}: HardwareInspectorPaneProps) {
  const [changingBoard, setChangingBoard] = useState(false);
  const hasPresetMatch = BOARD_PRESETS.some((preset) => preset.fqbn === boardResolution.fqbn);
  const customBoardLabel = formatBoardLabel(boardResolution.fqbn);
  const boardName = cargoManifest
    ? RP2040_ZERO_BOARD.name
    : (BOARD_PRESETS.find((preset) => preset.fqbn === boardResolution.fqbn)?.name ??
      customBoardLabel);
  const canFlash = Boolean(caps?.canFlashHardware) && !flashBlockedReason;
  const flashReason = flashBlockedReason ?? FLASH_UNAVAILABLE_REASON;
  const bridgeName = boardInfo ? identifyUsbBridge(boardInfo.usbInfo)?.chipName : undefined;
  const transportLabel = boardInfo
    ? boardInfo.transport === "webusb"
      ? `Direct USB · ${boardInfo.driverName ?? "usbserial"}`
      : "Web Serial"
    : "";
  const pioDiagnostics = platformio
    ? [...platformio.project.parseDiagnostics, ...(platformio.analysis?.diagnostics ?? [])]
    : [];
  const pioActiveEnv = platformio?.activeEnv ?? null;
  const pioBlocked =
    pioDiagnostics.some((d) => d.severity === "error") ||
    (platformio?.analysis ? !platformio.analysis.isArduinoFramework : false);

  // Diagnostics stay visible, but only an actual build blocker (e.g. no board override yet) marks the step.
  const boardStatus: StepStatus =
    platformio && pioBlocked && buildBlockedReason ? "blocked" : "done";
  const uploadStatus: StepStatus = vmError
    ? "blocked"
    : uploadState === "failed"
      ? "blocked"
      : uploadState === "ok"
        ? "done"
        : cargoManifest || boardInfo
          ? "current"
          : "todo";
  const uploadLabel = cargoManifest
    ? "Save UF2…"
    : busyAction === "flash"
      ? "Uploading…"
      : "Upload";
  const uploadTitle = buildBlockedReason
    ? buildBlockedReason
    : cargoManifest
      ? "Build firmware and choose where to save the UF2"
      : !canFlash
        ? flashReason
        : boardInfo
          ? `Upload to ${boardInfo.portPath} (Ctrl/⌘+U)`
          : "Upload (Ctrl/⌘+U). Asks for a port first.";

  // Preset picker shown under Change; for PlatformIO it overrides the board from platformio.ini.
  const boardPicker = changingBoard && (
    <>
      <Select
        aria-label="Target board"
        value={boardResolution.fqbn}
        onChange={(e) => onChangeBoard(e.target.value)}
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
      {!platformio && (
        <Button
          className="w-full"
          onClick={onSaveSketchYaml}
          title="Write the board to sketch.yaml"
        >
          Save as sketch default
        </Button>
      )}
    </>
  );
  const boardValue = (
    <>
      <span className="truncate" title={boardResolution.fqbn}>
        {boardName}
      </span>
      <LinkButton onClick={() => setChangingBoard((v) => !v)}>Change</LinkButton>
    </>
  );

  const renderBoardStep = () => {
    if (platformio) {
      return (
        <Step n={1} title="Board" status={boardStatus} value={boardValue}>
          {boardPicker}
          {platformio.project.environments.length > 0 && (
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
          )}
          {pioActiveEnv && (
            <div className="grid grid-cols-[84px_1fr] gap-x-2 gap-y-0.5 text-xs">
              <span className="text-fg-muted">Framework</span>
              <span className="truncate">
                {pioActiveEnv.frameworks.join(", ") || "unspecified"}
              </span>
              <span className="text-fg-muted">Board ID</span>
              <span className="truncate">{pioActiveEnv.board ?? "unspecified"}</span>
              {pioActiveEnv.monitorSpeed !== undefined && (
                <>
                  <span className="text-fg-muted">Monitor baud</span>
                  <span>{pioActiveEnv.monitorSpeed}</span>
                </>
              )}
              {pioActiveEnv.uploadSpeed !== undefined && (
                <>
                  <span className="text-fg-muted">Upload baud</span>
                  <span>{pioActiveEnv.uploadSpeed}</span>
                </>
              )}
              {pioActiveEnv.buildFlags.length > 0 && (
                <>
                  <span className="text-fg-muted">Build flags</span>
                  <span title={pioActiveEnv.buildFlags.join(" ")}>
                    {pioActiveEnv.buildFlags.length}
                  </span>
                </>
              )}
            </div>
          )}
          {pioDiagnostics.map((diag, idx) => (
            <Callout
              key={`${diag.code}:${diag.envName ?? ""}:${idx}`}
              tone={
                diag.severity === "error" ? "err" : diag.severity === "warning" ? "warn" : "neutral"
              }
            >
              {diag.message}
            </Callout>
          ))}
          {platformio.onResetBoardToPlatformIO && (
            <LinkButton
              className="self-start text-xs"
              onClick={platformio.onResetBoardToPlatformIO}
              title="Clear manual preset override and use board from platformio.ini"
            >
              Reset to platformio.ini
            </LinkButton>
          )}
        </Step>
      );
    }
    if (cargoManifest) {
      return (
        <Step
          n={1}
          title="Board"
          status="done"
          value={
            <span className="truncate" title={`${RP2040_RUST_TARGET} · ${cargoManifest}`}>
              {boardName}
            </span>
          }
        />
      );
    }
    return (
      <Step n={1} title="Board" status="done" value={boardValue}>
        {boardPicker}
      </Step>
    );
  };

  const renderPortStep = () => {
    if (cargoManifest) {
      return (
        <Step n={2} title="Bootloader" status="current">
          <p className="text-xs text-fg-muted">
            Hold BOOT while plugging in the board. It shows up as a drive named{" "}
            <span className="font-mono text-fg-bright">RPI-RP2</span>.
          </p>
        </Step>
      );
    }
    if (boardInfo) {
      return (
        <Step
          n={2}
          title="Port"
          status="done"
          value={
            <>
              <span className="truncate font-mono">{boardInfo.portPath}</span>
              <LinkButton
                disabled={busyAction !== null || isConnectingBoard}
                onClick={onConnectBoard}
              >
                Disconnect
              </LinkButton>
            </>
          }
        >
          <div className="text-xs text-fg-muted">
            {[transportLabel, bridgeName].filter(Boolean).join(" · ")}
          </div>
        </Step>
      );
    }
    if (!canFlash) {
      return (
        <Step n={2} title="Port" status="blocked">
          <div className="grid grid-cols-2 gap-1.5">
            <Button disabled title={flashReason}>
              Connect…
            </Button>
            <Button disabled title={flashReason}>
              Without driver…
            </Button>
          </div>
          <p className="text-xs text-fg-muted">{flashReason}</p>
        </Step>
      );
    }
    return (
      <Step n={2} title="Port" status="current">
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            disabled={!caps?.canUseWebSerial || busyAction !== null || isConnectingBoard}
            onClick={onConnectBoard}
            title={caps?.serialBlockedReason ?? "Pick a serial port"}
          >
            Connect…
          </Button>
          <Button
            disabled={!caps?.canUseWebUsb || !isVmReady || busyAction !== null || isConnectingBoard}
            onClick={onConnectUsb}
            title={
              caps?.usbBlockedReason ??
              (!isVmReady
                ? "Available once build tools are ready"
                : "For CH340, CP210x, FTDI and PL2303 boards")
            }
          >
            {isConnectingBoard ? "Connecting…" : "Without driver…"}
          </Button>
        </div>
        {isLinuxDesktop() && (
          <div className="text-xs text-fg-muted">
            Board not showing up on Linux?{" "}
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
      </Step>
    );
  };

  const renderUploadStep = () => (
    <Step
      n={3}
      title={cargoManifest ? "Save firmware" : "Upload"}
      status={uploadStatus}
      value={
        lastBuildSummary ? (
          <span
            className={
              !lastBuildSummary.ok || uploadState === "failed"
                ? "text-err"
                : uploadState === "ok"
                  ? "text-ok"
                  : undefined
            }
          >
            {!lastBuildSummary.ok
              ? "Build failed"
              : uploadState === "failed"
                ? "Upload failed"
                : uploadState === "ok"
                  ? cargoManifest
                    ? "UF2 ready"
                    : "Uploaded"
                  : `Built in ${(lastBuildSummary.durationMs / 1000).toFixed(1)} s`}
          </span>
        ) : undefined
      }
    >
      {vmError ? (
        <Callout tone="err">
          {vmError} <LinkButton onClick={onRetryBoot}>Retry</LinkButton>
        </Callout>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            {busyAction === "build" && onStopBuild ? (
              <Button
                icon={<StopIcon size={11} className="text-err" />}
                disabled={isStoppingBuild}
                data-pin="verify"
                onClick={onStopBuild}
                title="Stop active build"
              >
                {isStoppingBuild ? "Stopping…" : "Stop Build"}
              </Button>
            ) : (
              <Button
                icon={<CheckIcon size={13} className="text-ok" />}
                disabled={!isVmReady || busyAction !== null || Boolean(buildBlockedReason)}
                data-pin="verify"
                onClick={onBuild}
                title={buildBlockedReason ?? "Verify (Ctrl/⌘+Shift+B)"}
              >
                Verify
              </Button>
            )}
            <Button
              variant="primary"
              icon={cargoManifest ? <DownloadIcon size={13} /> : <UploadIcon size={13} />}
              disabled={
                !isVmReady ||
                busyAction !== null ||
                (!cargoManifest && !canFlash) ||
                Boolean(buildBlockedReason)
              }
              onClick={onBuildAndFlash}
              title={uploadTitle}
            >
              {uploadLabel}
            </Button>
          </div>
          {!isVmReady &&
            (bootStatus ? (
              <WaitStatus status={bootStatus} />
            ) : (
              <div className="text-xs text-fg-dim">Starting build tools…</div>
            ))}
          {!cargoManifest && !canFlash && (
            <div className="text-xs text-fg-muted">{flashReason}</div>
          )}
          {cargoManifest && (
            <div className="text-xs text-fg-dim">Save it onto the RPI-RP2 drive.</div>
          )}
          {buildBlockedReason && <Callout tone="warn">{buildBlockedReason}</Callout>}
          {!cargoManifest && memoryUsage && (
            <div className="grid grid-cols-[44px_1fr_auto] items-center gap-x-2 gap-y-1 text-xs">
              <span className="text-fg-muted">Flash</span>
              <Meter percent={memoryUsage.flashPercent} />
              <span className="font-mono text-fg-muted">
                {formatBytesCompact(memoryUsage.flashUsedBytes)} /{" "}
                {formatBytesCompact(memoryUsage.flashMaxBytes)}
              </span>
              {memoryUsage.ramPercent !== undefined &&
                memoryUsage.ramUsedBytes !== undefined &&
                memoryUsage.ramMaxBytes !== undefined && (
                  <>
                    <span className="text-fg-muted">SRAM</span>
                    <Meter percent={memoryUsage.ramPercent} />
                    <span className="font-mono text-fg-muted">
                      {formatBytesCompact(memoryUsage.ramUsedBytes)} /{" "}
                      {formatBytesCompact(memoryUsage.ramMaxBytes)}
                    </span>
                  </>
                )}
            </div>
          )}
        </>
      )}
    </Step>
  );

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

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2.5">
        <div data-pin-steps="" className="pt-1">
          {renderBoardStep()}
          {renderPortStep()}
          {renderUploadStep()}
        </div>
        {boardInfo && !cargoManifest && (
          <div className="mt-2 border-t border-border px-3.5 pt-2.5">
            <Button className="w-full" onClick={onOpenSerialMonitor}>
              Open Serial Monitor
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
