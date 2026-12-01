import { useEffect, useRef, useState } from "react";
import type { CompilerProblem } from "../toolchain/arduino-cli.ts";
import { CloseIcon, ErrorCircleIcon, MaximizeIcon, TrashIcon, WarningIcon } from "./icons.tsx";

export type BottomTab = "build" | "serial" | "shell" | "problems";

interface BottomDrawerProps {
  activeTab: BottomTab;
  onSelectTab: (tab: BottomTab) => void;
  onClosePanel: () => void;
  buildLogs: string;
  onClearBuildLogs: () => void;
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
  onClearBuildLogs,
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

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = maximized ? 420 : height;
    setMaximized(false);

    const onMove = (moveEvt: MouseEvent) => {
      const next = Math.min(520, Math.max(120, startHeight + (startY - moveEvt.clientY)));
      setHeight(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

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

  return (
    <section
      style={{ height: `${effectiveHeight}px` }}
      className="relative flex shrink-0 flex-col border-t border-[#2b2b2b] bg-[#181818]"
    >
      {/* Top 4px drag resize sash */}
      <div
        onMouseDown={startResize}
        className="h-1 w-full shrink-0 cursor-ns-resize transition hover:bg-[#0078d4]"
        title="Drag to resize bottom panel"
      />

      {/* 34px VS Code Panel Header */}
      <div className="flex h-[34px] shrink-0 items-center justify-between border-b border-[#2b2b2b] px-3">
        <div className="flex h-full items-center gap-4">
          {(
            [
              ["build", "BUILD OUTPUT"],
              ["serial", "SERIAL MONITOR"],
              ["shell", "LINUX SHELL"],
              ["problems", "PROBLEMS"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              className={`flex h-full items-center gap-1.5 border-b-2 text-[11px] font-medium tracking-wider transition ${
                activeTab === id
                  ? "border-[#0078d4] text-white"
                  : "border-transparent text-[#8b949e] hover:text-[#cccccc]"
              }`}
            >
              <span>{label}</span>
              {id === "serial" && serialMonitorActive && (
                <span className="h-1.5 w-1.5 rounded-full bg-[#3fb950]" />
              )}
              {id === "problems" && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none font-semibold ${
                    problems.some((p) => p.severity === "error")
                      ? "bg-rose-500/20 text-rose-300"
                      : "bg-[#2b2b2b] text-[#cccccc]"
                  }`}
                >
                  {problems.length}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 text-xs">
          {activeTab === "serial" && (
            <>
              <select
                value={serialBaudRate}
                onChange={(e) => onChangeBaudRate(Number(e.target.value))}
                className="h-6 rounded border border-[#3c3c3c] bg-[#252526] px-2 text-xs text-[#cccccc] outline-none focus:border-[#0078d4]"
              >
                {baudOptions.map((baud) => (
                  <option key={baud} value={baud}>
                    {baud} baud
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!boardConnected}
                onClick={onToggleMonitor}
                className={`h-6 rounded px-2 text-xs font-medium transition disabled:opacity-40 ${
                  serialMonitorActive
                    ? "bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                    : "bg-[#0078d4] text-white hover:bg-[#1c8ae6]"
                }`}
              >
                {serialMonitorActive ? "Pause Monitor" : "Start Monitor"}
              </button>
            </>
          )}

          {activeTab !== "problems" && (
            <button
              type="button"
              onClick={
                activeTab === "build"
                  ? onClearBuildLogs
                  : activeTab === "serial"
                    ? onClearSerialLogs
                    : onClearShellLogs
              }
              className="rounded p-1 text-[#8b949e] hover:bg-[#2a2d2e] hover:text-white"
              title="Clear Output"
            >
              <TrashIcon size={13} />
            </button>
          )}

          <button
            type="button"
            onClick={() => setMaximized((v) => !v)}
            className="rounded p-1 text-[#8b949e] hover:bg-[#2a2d2e] hover:text-white"
            title={maximized ? "Restore Panel Size" : "Maximize Panel Size"}
          >
            <MaximizeIcon size={14} className={maximized ? "rotate-180 transition-transform" : "transition-transform"} />
          </button>

          <button
            type="button"
            onClick={onClosePanel}
            className="rounded p-1 text-[#8b949e] hover:bg-[#2a2d2e] hover:text-white"
            title="Close Panel (⌘J)"
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </div>

      {activeTab === "build" && (
        <pre className="min-h-0 flex-1 overflow-auto px-3.5 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[#d4d4d4] select-text">
          {buildLogs || "Click Verify or Build & Flash to compile inside unkernel Linux."}
          <div ref={buildEndRef} />
        </pre>
      )}

      {activeTab === "serial" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <pre className="min-h-0 flex-1 overflow-auto px-3.5 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[#9cdcfe] select-text">
            {serialLogs ||
              (boardConnected
                ? `Board attached on ${boardPortPath ?? "/dev/ttyACM0"}. Click Start Monitor to stream serial output.`
                : "Connect an Arduino or ESP32 board over Web Serial or Direct USB to use the Serial Monitor.")}
            <div ref={serialEndRef} />
          </pre>
          <form
            onSubmit={(e) => void submitSerial(e)}
            className="flex items-center gap-2 border-t border-[#2b2b2b] bg-[#1a1a1a] px-3 py-1.5"
          >
            <input
              type="text"
              disabled={!boardConnected}
              value={serialInput}
              onChange={(e) => setSerialInput(e.target.value)}
              placeholder={`Send line to ${boardPortPath ?? "/dev/ttyACM0"}...`}
              className="h-6 flex-1 rounded border border-[#3c3c3c] bg-[#252526] px-2.5 font-mono text-xs text-white outline-none focus:border-[#0078d4] disabled:opacity-40"
            />
            <button
              type="submit"
              disabled={!boardConnected || !serialInput}
              className="h-6 rounded border border-[#3c3c3c] bg-[#2a2d2e] px-3 text-xs font-medium text-[#cccccc] hover:bg-[#373a3d] hover:text-white disabled:opacity-40"
            >
              Send
            </button>
          </form>
        </div>
      )}

      {activeTab === "shell" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <pre className="min-h-0 flex-1 overflow-auto px-3.5 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[#d4d4d4] select-text">
            {shellLogs || "Booting Debian arm64 shell inside unkernel..."}
            <div ref={shellEndRef} />
          </pre>
          <form
            onSubmit={submitShell}
            className="flex items-center gap-2 border-t border-[#2b2b2b] bg-[#1a1a1a] px-3 py-1.5"
          >
            <span className="font-mono text-xs text-[#4ec9b0]">user@unkernel:/workspace$</span>
            <input
              type="text"
              disabled={!shellReady}
              value={shellInput}
              onChange={(e) => setShellInput(e.target.value)}
              placeholder="Run command (e.g. uname -a, ls /workspace, arduino-cli version)..."
              className="h-6 flex-1 rounded border border-[#3c3c3c] bg-[#252526] px-2.5 font-mono text-xs text-white outline-none focus:border-[#0078d4] disabled:opacity-40"
            />
            <button
              type="submit"
              disabled={!shellReady || !shellInput.trim()}
              className="h-6 rounded border border-[#3c3c3c] bg-[#2a2d2e] px-3 text-xs font-medium text-[#cccccc] hover:bg-[#373a3d] hover:text-white disabled:opacity-40"
            >
              Run
            </button>
          </form>
        </div>
      )}

      {activeTab === "problems" && (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 text-xs">
          {problems.length === 0 ? (
            <div className="py-2 text-[#8b949e]">
              No problems have been detected in the workspace.
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {problems.map((p, idx) => (
                <button
                  key={`${p.file}:${p.line}:${idx}`}
                  type="button"
                  onClick={() => onSelectProblem(p)}
                  className="flex items-start gap-2 rounded px-2 py-1 text-left hover:bg-[#2a2d2e]"
                >
                  {p.severity === "error" ? (
                    <ErrorCircleIcon size={14} className="mt-0.5 shrink-0 text-rose-400" />
                  ) : (
                    <WarningIcon size={14} className="mt-0.5 shrink-0 text-amber-400" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[#cccccc]">{p.message}</div>
                    <div className="font-mono text-[11px] text-[#8b949e]">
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
    </section>
  );
}
