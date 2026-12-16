import { useEffect, useRef, useState } from "react";
import type { WaitStatusData } from "../kernel/boot-progress.ts";
import type { CompilerProblem } from "../toolchain/arduino-cli.ts";
import {
  CloseIcon,
  ErrorCircleIcon,
  MaximizeIcon,
  StopIcon,
  TrashIcon,
  WarningIcon,
} from "./icons.tsx";
import {
  Badge,
  Button,
  IconButton,
  Panel,
  ResizeSash,
  Select,
  StatusDot,
  TextInput,
  cx,
} from "../ui/primitives.tsx";
import { WaitStatus } from "./WaitStatus.tsx";

export type BottomTab = "build" | "serial" | "shell" | "problems";

interface BottomDrawerProps {
  activeTab: BottomTab;
  onSelectTab: (tab: BottomTab) => void;
  /** Omit to fill the parent (mobile) instead of a resizable, closable drawer. */
  onClosePanel?: () => void;
  buildLogs: string;
  /** Shown when there are no build logs yet (e.g. the current VM boot step). */
  buildPlaceholder: string;
  /** Live boot/build step with real numbers where measurable; shown while waiting. */
  buildWaitStatus?: WaitStatusData | null;
  onClearBuildLogs: () => void;
  isBuilding?: boolean;
  isStoppingBuild?: boolean;
  onStopBuild?: () => void;
  onFindLibrary?: () => void;
  /** Offered after a successful AVR build. */
  onRunInSimulator?: () => void;
  /** Where Serial Monitor traffic goes: a connected board, or the in-browser AVR simulator. */
  serialSource: "board" | "simulator";
  serialLogs: string;
  serialMonitorActive: boolean;
  serialBaudRate: number;
  boardConnected: boolean;
  boardPortPath?: string | null;
  onChangeBaudRate: (baud: number) => void;
  onToggleMonitor: () => void;
  onSendSerial: (text: string) => Promise<void>;
  onClearSerialLogs: () => void;
  shellLogs: string;
  shellReady: boolean;
  onSendShellCommand: (cmd: string) => void;
  onClearShellLogs: () => void;
  problems: readonly CompilerProblem[];
  onSelectProblem: (problem: CompilerProblem) => void;
}

const BAUD_OPTIONS = [9600, 57600, 115200, 460800, 921600];

export function BottomDrawer({
  activeTab,
  onSelectTab,
  onClosePanel,
  buildLogs,
  buildPlaceholder,
  buildWaitStatus = null,
  onClearBuildLogs,
  isBuilding = false,
  isStoppingBuild = false,
  onStopBuild,
  onFindLibrary,
  onRunInSimulator,
  serialSource,
  serialLogs,
  serialMonitorActive,
  serialBaudRate,
  boardConnected,
  boardPortPath,
  onChangeBaudRate,
  onToggleMonitor,
  onSendSerial,
  onClearSerialLogs,
  shellLogs,
  shellReady,
  onSendShellCommand,
  onClearShellLogs,
  problems,
  onSelectProblem,
}: BottomDrawerProps) {
  const [height, setHeight] = useState(224);
  const [maximized, setMaximized] = useState(false);
  const [serialInput, setSerialInput] = useState("");
  const [shellInput, setShellInput] = useState("");
  const buildEndRef = useRef<HTMLDivElement | null>(null);
  const serialEndRef = useRef<HTMLDivElement | null>(null);
  const shellEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activeTab === "build") buildEndRef.current?.scrollIntoView({ block: "end" });
  }, [buildLogs, activeTab]);

  useEffect(() => {
    if (activeTab === "serial") serialEndRef.current?.scrollIntoView({ block: "end" });
  }, [serialLogs, activeTab]);

  useEffect(() => {
    if (activeTab === "shell") shellEndRef.current?.scrollIntoView({ block: "end" });
  }, [shellLogs, activeTab]);

  const submitSerial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serialInput) return;
    const payload = serialInput.endsWith("\n") ? serialInput : `${serialInput}\n`;
    setSerialInput("");
    await onSendSerial(payload);
  };

  const submitShell = (e: React.FormEvent) => {
    e.preventDefault();
    if (!shellInput.trim()) return;
    onSendShellCommand(shellInput);
    setShellInput("");
  };

  const effectiveHeight = maximized ? 420 : height;
  const baudOptions = BAUD_OPTIONS.includes(serialBaudRate)
    ? BAUD_OPTIONS
    : [...BAUD_OPTIONS, serialBaudRate].sort((a, b) => a - b);

  const clearActive =
    activeTab === "build"
      ? onClearBuildLogs
      : activeTab === "serial"
        ? onClearSerialLogs
        : onClearShellLogs;

  const logClass =
    "min-h-0 flex-1 overflow-auto px-3.5 py-1.5 font-mono text-[13px] leading-[19px] whitespace-pre-wrap text-fg select-text";
  const inputBarClass = "flex items-center gap-2 border-t border-border px-3 py-1.5";

  return (
    <Panel
      style={onClosePanel ? { height: `${effectiveHeight}px` } : undefined}
      className={onClosePanel ? "relative shrink-0" : "min-h-0 flex-1"}
    >
      {onClosePanel && (
        <ResizeSash
          edge="top"
          size={effectiveHeight}
          min={120}
          max={520}
          onResize={(next) => {
            setMaximized(false);
            setHeight(next);
          }}
          title="Drag to resize bottom panel"
        />
      )}

      {/* Panel tab row */}
      <div className="flex h-[35px] shrink-0 items-center justify-between gap-1 pr-2 pl-2">
        <div className="flex h-full min-w-0 items-center gap-1 overflow-x-auto">
          {(
            [
              ["build", "Build Output"],
              ["serial", "Serial Monitor"],
              ["shell", "Linux Shell"],
              ["problems", "Problems"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              className={cx(
                "relative flex h-full shrink-0 items-center gap-1.5 px-2.5 text-ui whitespace-nowrap transition-colors",
                activeTab === id ? "text-fg-bright" : "text-fg-muted hover:text-fg",
              )}
            >
              <span>{label}</span>
              {id === "serial" && serialMonitorActive && <StatusDot tone="ok" />}
              {id === "problems" && (
                <Badge tone={problems.some((p) => p.severity === "error") ? "err" : "neutral"}>
                  {problems.length}
                </Badge>
              )}
              {activeTab === id && (
                <span className="absolute inset-x-2.5 bottom-1 h-px bg-fg-bright" />
              )}
            </button>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {activeTab === "build" && isBuilding && onStopBuild && (
            <Button
              variant="secondary"
              icon={<StopIcon size={11} className="text-err" />}
              disabled={isStoppingBuild}
              onClick={onStopBuild}
              className="h-6"
            >
              {isStoppingBuild ? "Stopping…" : "Stop Build"}
            </Button>
          )}

          {activeTab === "serial" && serialSource === "simulator" && (
            <span
              className="hidden h-5 items-center md:flex gap-1.5 rounded-full bg-accent/20 px-2 font-mono text-xs text-accent-fg"
              title="Serial output comes from the in-browser simulator, not a connected board"
            >
              <StatusDot tone="ok" />
              Simulator · UART0
            </span>
          )}

          {activeTab === "serial" && serialSource === "board" && (
            <>
              {boardConnected && (
                <span
                  className="flex h-5 items-center gap-1.5 rounded-full bg-white/8 px-2 font-mono text-xs text-fg-muted"
                  title="Connected serial port"
                >
                  <StatusDot tone="ok" />
                  {boardPortPath ?? "/dev/ttyACM0"}
                </span>
              )}
              <Select
                value={serialBaudRate}
                onChange={(e) => onChangeBaudRate(Number(e.target.value))}
                className="h-6 w-auto"
              >
                {baudOptions.map((baud) => (
                  <option key={baud} value={baud}>
                    {baud} baud
                  </option>
                ))}
              </Select>
              <Button
                variant={serialMonitorActive ? "secondary" : "primary"}
                disabled={!boardConnected}
                onClick={onToggleMonitor}
                className="h-6"
              >
                {serialMonitorActive ? "Pause Monitor" : "Start Monitor"}
              </Button>
            </>
          )}

          {activeTab !== "problems" && (
            <IconButton label="Clear Output" onClick={clearActive}>
              <TrashIcon size={13} />
            </IconButton>
          )}

          {onClosePanel && (
            <>
              <IconButton
                label={maximized ? "Restore Panel Size" : "Maximize Panel Size"}
                onClick={() => setMaximized((v) => !v)}
              >
                <MaximizeIcon
                  size={14}
                  className={maximized ? "rotate-180 transition-transform" : "transition-transform"}
                />
              </IconButton>
              <IconButton label="Close Panel (⌘J)" onClick={onClosePanel}>
                <CloseIcon size={14} />
              </IconButton>
            </>
          )}
        </div>
      </div>

      {activeTab === "build" && (
        <div className="flex min-h-0 flex-1 flex-col">
          {isBuilding && buildWaitStatus && buildLogs && (
            <div className="shrink-0 border-b border-border px-3.5 py-1.5">
              <WaitStatus status={buildWaitStatus} />
            </div>
          )}
          {!buildLogs && buildWaitStatus ? (
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto px-3.5 py-2">
              <WaitStatus status={buildWaitStatus} />
              <p className="text-xs text-fg-muted">{buildPlaceholder}</p>
            </div>
          ) : (
            <pre className={logClass}>
              {buildLogs || buildPlaceholder}
              <div ref={buildEndRef} />
            </pre>
          )}
          {(onFindLibrary || onRunInSimulator) && (
            <div className="flex shrink-0 justify-end gap-1 border-t border-border px-2 py-1">
              {onRunInSimulator && (
                <Button
                  data-pin="run-build"
                  variant="ghost"
                  className="h-6"
                  onClick={onRunInSimulator}
                >
                  Run in Simulator
                </Button>
              )}
              {onFindLibrary && (
                <Button variant="ghost" className="h-6" onClick={onFindLibrary}>
                  Find library
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === "serial" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <pre className={logClass}>
            {serialLogs ||
              (serialSource === "simulator"
                ? "Simulator running. Serial output from the sketch appears here."
                : boardConnected
                  ? `Board attached on ${boardPortPath ?? "/dev/ttyACM0"}. Click Start Monitor to stream serial output.`
                  : "Connect an Arduino or ESP32 board over Web Serial or Direct USB to use the Serial Monitor.")}
            <div ref={serialEndRef} />
          </pre>
          <form onSubmit={(e) => void submitSerial(e)} className={inputBarClass}>
            <TextInput
              type="text"
              disabled={!boardConnected && serialSource === "board"}
              value={serialInput}
              onChange={(e) => setSerialInput(e.target.value)}
              placeholder={
                serialSource === "simulator"
                  ? "Send line to simulator..."
                  : `Send line to ${boardPortPath ?? "/dev/ttyACM0"}...`
              }
              className="h-6 flex-1 font-mono text-xs disabled:opacity-40"
            />
            <Button
              type="submit"
              disabled={(!boardConnected && serialSource === "board") || !serialInput}
              className="h-6"
            >
              Send
            </Button>
          </form>
        </div>
      )}

      {activeTab === "shell" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <pre className={logClass}>
            {shellLogs || "Booting Debian arm64 shell inside unkernel..."}
            <div ref={shellEndRef} />
          </pre>
          <form onSubmit={submitShell} className={inputBarClass}>
            <span className="font-mono text-xs text-lang-ino">user@unkernel:/workspace$</span>
            <TextInput
              type="text"
              disabled={!shellReady}
              value={shellInput}
              onChange={(e) => setShellInput(e.target.value)}
              placeholder="Run command (e.g. uname -a, ls /workspace, arduino-cli version)..."
              className="h-6 flex-1 font-mono text-xs disabled:opacity-40"
            />
            <Button type="submit" disabled={!shellReady || !shellInput.trim()} className="h-6">
              Run
            </Button>
          </form>
        </div>
      )}

      {activeTab === "problems" && (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5 text-ui">
          {problems.length === 0 ? (
            <div className="px-2 py-2 text-fg-muted">
              No problems have been detected in the workspace.
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {problems.map((p, idx) => (
                <button
                  key={`${p.file}:${p.line}:${idx}`}
                  type="button"
                  onClick={() => onSelectProblem(p)}
                  className="flex items-start gap-2 rounded-ctl px-2 py-1 text-left hover:bg-hover"
                >
                  {p.severity === "error" ? (
                    <ErrorCircleIcon size={14} className="mt-0.5 shrink-0 text-err" />
                  ) : (
                    <WarningIcon size={14} className="mt-0.5 shrink-0 text-warn" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-fg">{p.message}</div>
                    <div className="font-mono text-[11px] text-fg-muted">
                      {p.file}:{p.line}
                      {p.column ? `:${p.column}` : ""}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
