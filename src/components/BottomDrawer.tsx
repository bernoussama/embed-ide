import { useEffect, useRef, useState } from "react";

export type BottomTab = "build" | "serial" | "shell";

interface BottomDrawerProps {
  activeTab: BottomTab;
  onSelectTab: (tab: BottomTab) => void;
  buildLogs: string;
  onClearBuildLogs: () => void;
  serialLogs: string;
  serialMonitorActive: boolean;
  serialBaudRate: number;
  boardConnected: boolean;
  onChangeBaudRate: (baud: number) => void;
  onToggleMonitor: () => void;
  onSendSerial: (text: string) => Promise<void>;
  onClearSerialLogs: () => void;
  shellLogs: string;
  shellReady: boolean;
  onSendShellCommand: (cmd: string) => void;
  onClearShellLogs: () => void;
}

const BAUD_OPTIONS = [9600, 57600, 115200, 460800, 921600];

export function BottomDrawer({
  activeTab,
  onSelectTab,
  buildLogs,
  onClearBuildLogs,
  serialLogs,
  serialMonitorActive,
  serialBaudRate,
  boardConnected,
  onChangeBaudRate,
  onToggleMonitor,
  onSendSerial,
  onClearSerialLogs,
  shellLogs,
  shellReady,
  onSendShellCommand,
  onClearShellLogs,
}: BottomDrawerProps) {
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

  return (
    <section className="flex h-64 shrink-0 flex-col border-t border-zinc-800 bg-zinc-950">
      <div className="flex h-9 items-center justify-between border-b border-zinc-800 bg-zinc-900/70 px-3">
        <div className="flex items-center gap-1">
          {(
            [
              ["build", "Build Output"],
              ["serial", "Serial Monitor"],
              ["shell", "Linux Shell"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                activeTab === id
                  ? "bg-zinc-800 text-zinc-100"
                  : "text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200"
              }`}
            >
              {label}
              {id === "serial" && serialMonitorActive && (
                <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />
              )}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          {activeTab === "build" && (
            <button
              type="button"
              onClick={onClearBuildLogs}
              className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
            >
              Clear
            </button>
          )}

          {activeTab === "serial" && (
            <>
              <select
                value={serialBaudRate}
                onChange={(e) => onChangeBaudRate(Number(e.target.value))}
                className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-xs text-zinc-200"
              >
                {BAUD_OPTIONS.map((baud) => (
                  <option key={baud} value={baud}>
                    {baud} baud
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!boardConnected}
                onClick={onToggleMonitor}
                className={`rounded px-2 py-0.5 font-medium transition disabled:opacity-40 ${
                  serialMonitorActive
                    ? "bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                    : "bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
                }`}
              >
                {serialMonitorActive ? "Pause Monitor" : "Start Monitor"}
              </button>
              <button
                type="button"
                onClick={onClearSerialLogs}
                className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
              >
                Clear
              </button>
            </>
          )}

          {activeTab === "shell" && (
            <button
              type="button"
              onClick={onClearShellLogs}
              className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {activeTab === "build" && (
        <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-zinc-300">
          {buildLogs || "Click Build or Build & Flash to compile inside unkernel Linux."}
          <div ref={buildEndRef} />
        </pre>
      )}

      {activeTab === "serial" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-emerald-200/90">
            {serialLogs ||
              (boardConnected
                ? "Board attached on /dev/ttyACM0. Click Start Monitor to stream serial output."
                : "Connect an Arduino or ESP32 board over USB Web Serial to use the Serial Monitor.")}
            <div ref={serialEndRef} />
          </pre>
          <form
            onSubmit={(e) => void submitSerial(e)}
            className="flex items-center gap-2 border-t border-zinc-800 px-3 py-1.5"
          >
            <input
              type="text"
              disabled={!boardConnected}
              value={serialInput}
              onChange={(e) => setSerialInput(e.target.value)}
              placeholder="Send line to /dev/ttyACM0..."
              className="flex-1 rounded border border-zinc-800 bg-zinc-900 px-2.5 py-1 font-mono text-xs text-zinc-100 outline-none focus:border-emerald-500 disabled:opacity-40"
            />
            <button
              type="submit"
              disabled={!boardConnected || !serialInput}
              className="rounded bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
            >
              Send
            </button>
          </form>
        </div>
      )}

      {activeTab === "shell" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-zinc-300">
            {shellLogs || "Booting Debian arm64 shell inside unkernel..."}
            <div ref={shellEndRef} />
          </pre>
          <form
            onSubmit={submitShell}
            className="flex items-center gap-2 border-t border-zinc-800 px-3 py-1.5"
          >
            <span className="font-mono text-xs text-emerald-400">user@unkernel:~$</span>
            <input
              type="text"
              disabled={!shellReady}
              value={shellInput}
              onChange={(e) => setShellInput(e.target.value)}
              placeholder="Run command (e.g. uname -a, ls /workspace, arduino-cli version)..."
              className="flex-1 rounded border border-zinc-800 bg-zinc-900 px-2.5 py-1 font-mono text-xs text-zinc-100 outline-none focus:border-emerald-500 disabled:opacity-40"
            />
            <button
              type="submit"
              disabled={!shellReady || !shellInput.trim()}
              className="rounded bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
            >
              Run
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
