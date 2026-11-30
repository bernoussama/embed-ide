import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Pty } from "unkernel/web";
import { LocalDirectoryFs } from "../fs/local-directory-fs.ts";
import {
  ensureDirectoryPermission,
  loadProjectBoardFqbn,
  loadRecentDirectory,
  saveProjectBoardFqbn,
  saveRecentDirectory,
  type SavedWorkspaceRecord,
} from "../fs/recent-handles.ts";
import { StarterWorkspaceBackend } from "../fs/starter-project.ts";
import type { WorkspaceBackend, WorkspaceEntry } from "../fs/workspace.ts";
import { DevicePortManager, type ConnectedBoardInfo } from "../hardware/device-port-manager.ts";
import {
  detectBrowserCapabilities,
  EmbeddedKernelRuntime,
  type BrowserCapabilities,
  type KernelRuntimeState,
} from "../kernel/runtime.ts";
import {
  ArduinoCliAdapter,
  BOARD_PRESETS,
  formatSketchYaml,
  resolveBoardFqbn,
  type BoardResolution,
} from "../toolchain/arduino-cli.ts";
import { BottomDrawer, type BottomTab } from "./BottomDrawer.tsx";
import { FileTreePane } from "./FileTreePane.tsx";
import { MonacoEditorPane, type EditorTab } from "./MonacoEditorPane.tsx";

function findFirstFile(entries: readonly WorkspaceEntry[], preferredExt: string): string | null {
  for (const entry of entries) {
    if (entry.type === "file" && entry.name.endsWith(preferredExt)) return entry.path;
  }
  for (const entry of entries) {
    if (entry.type === "dir" && entry.children) {
      const nested = findFirstFile(entry.children, preferredExt);
      if (nested) return nested;
    }
  }
  return null;
}

function collectSketchDirectories(entries: readonly WorkspaceEntry[]): string[] {
  const dirs = new Set<string>();
  const walk = (list: readonly WorkspaceEntry[], parentDir: string) => {
    for (const entry of list) {
      if (entry.type === "file" && entry.name.endsWith(".ino")) {
        dirs.add(parentDir);
      } else if (entry.type === "dir" && entry.children) {
        walk(entry.children, entry.path);
      }
    }
  };
  walk(entries, "/");
  return [...dirs];
}

export function inferSketchDirectory(
  activeFilePath: string | null,
  entries: readonly WorkspaceEntry[],
): string {
  const sketchDirs = collectSketchDirectories(entries);
  if (activeFilePath) {
    for (const dir of sketchDirs) {
      if (dir === "/" && !activeFilePath.slice(1).includes("/")) return "/";
      if (dir !== "/" && activeFilePath.startsWith(`${dir}/`)) return dir;
    }
  }
  return sketchDirs[0] ?? "/";
}

function stripTerminalAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
}

export function Workbench() {
  const runtimeRef = useRef<EmbeddedKernelRuntime | null>(null);
  const toolchainRef = useRef(new ArduinoCliAdapter());
  const portManagerRef = useRef<DevicePortManager | null>(null);
  const shellPtyRef = useRef<Pty | null>(null);

  if (!runtimeRef.current) {
    runtimeRef.current = new EmbeddedKernelRuntime();
  }
  if (!portManagerRef.current) {
    portManagerRef.current = new DevicePortManager({
      onLog: (msg) => setBuildLogs((prev) => `${prev}${msg}\n`),
    });
  }

  const [caps, setCaps] = useState<BrowserCapabilities | null>(null);
  const [runtimeState, setRuntimeState] = useState<KernelRuntimeState>(runtimeRef.current.state);
  const [workspace, setWorkspace] = useState<WorkspaceBackend>(() => new StarterWorkspaceBackend());
  const [recentRecord, setRecentRecord] = useState<SavedWorkspaceRecord | null>(null);
  const [tree, setTree] = useState<WorkspaceEntry[]>([]);
  const [tabs, setTabs] = useState<EditorTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);

  const [boardInfo, setBoardInfo] = useState<ConnectedBoardInfo | null>(null);
  const [boardResolution, setBoardResolution] = useState<BoardResolution>({
    fqbn: BOARD_PRESETS[0]!.fqbn,
    source: "default",
  });
  const [monitorActive, setMonitorActive] = useState(false);
  const [baudRate, setBaudRate] = useState(115200);

  const [bottomTab, setBottomTab] = useState<BottomTab>("build");
  const [buildLogs, setBuildLogs] = useState("");
  const [serialLogs, setSerialLogs] = useState("");
  const [shellLogs, setShellLogs] = useState("");
  const [busyAction, setBusyAction] = useState<"build" | "flash" | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const tabsRef = useRef<EditorTab[]>(tabs);
  tabsRef.current = tabs;

  const sketchDir = useMemo(() => inferSketchDirectory(activePath, tree), [activePath, tree]);

  const appendBuildLog = useCallback((text: string) => {
    setBuildLogs((prev) => `${prev}${text}`);
  }, []);

  const refreshTreeAndOpenTabs = useCallback(
    async (ws: WorkspaceBackend, changedPaths?: string[]) => {
      const nextTree = await ws.listTree();
      setTree(nextTree);

      const currentTabs = tabsRef.current;
      if (currentTabs.length === 0) return;

      const updated = await Promise.all(
        currentTabs.map(async (tab) => {
          if (changedPaths && !changedPaths.includes("/") && !changedPaths.includes(tab.path)) {
            return tab;
          }
          try {
            const diskText = await ws.readFileText(tab.path);
            if (diskText === tab.savedContent) return tab;
            const isDirty = tab.content !== tab.savedContent;
            if (!isDirty) {
              return {
                ...tab,
                content: diskText,
                savedContent: diskText,
                externalConflict: false,
              };
            }
            return { ...tab, externalConflict: true };
          } catch {
            return tab;
          }
        }),
      );
      setTabs(updated);
    },
    [],
  );

  const openFile = useCallback(
    async (filePath: string, wsOverride?: WorkspaceBackend) => {
      const ws = wsOverride ?? workspace;
      const existing = tabsRef.current.find((t) => t.path === filePath);
      if (existing) {
        setActivePath(filePath);
        return;
      }
      const content = await ws.readFileText(filePath);
      const name = filePath.split("/").pop() ?? filePath;
      setTabs((prev) => [
        ...prev,
        {
          path: filePath,
          name,
          content,
          savedContent: content,
          externalConflict: false,
        },
      ]);
      setActivePath(filePath);
    },
    [workspace],
  );

  // Sync workspace tree, initial open file, and filesystem watcher when workspace changes.
  useEffect(() => {
    let cancelled = false;
    let unwatch: (() => void) | undefined;

    void (async () => {
      const entries = await workspace.listTree();
      if (cancelled) return;
      setTree(entries);
      setTabs([]);
      setActivePath(null);

      const initialFile =
        findFirstFile(entries, ".ino") ?? findFirstFile(entries, ".cpp") ?? findFirstFile(entries, ".md");
      if (initialFile) {
        await openFile(initialFile, workspace);
      }

      if (runtimeRef.current?.vm) {
        await runtimeRef.current.mountWorkspace(workspace);
      }

      if (workspace.watch) {
        unwatch = workspace.watch((paths) => {
          void refreshTreeAndOpenTabs(workspace, paths);
        });
      }
    })();

    return () => {
      cancelled = true;
      unwatch?.();
    };
  }, [workspace, openFile, refreshTreeAndOpenTabs]);

  // Resolve board FQBN from sketch.yaml -> IndexedDB preference -> USB VID/PID -> default.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const yamlCandidates = sketchDir === "/" ? ["/sketch.yaml"] : [`${sketchDir}/sketch.yaml`, "/sketch.yaml"];
      let sketchYamlText: string | null = null;
      for (const candidate of yamlCandidates) {
        try {
          sketchYamlText = await workspace.readFileText(candidate);
          break;
        } catch {
          // No sketch.yaml at this path.
        }
      }
      const projectPrefKey = `${workspace.id}:${sketchDir}`;
      const savedFqbn = await loadProjectBoardFqbn(projectPrefKey).catch(() => null);
      const inferredDefault =
        sketchDir.toLowerCase().includes("esp32") ? "esp32:esp32:esp32" : "arduino:avr:uno";

      if (!cancelled) {
        setBoardResolution(
          resolveBoardFqbn({
            sketchYamlText,
            savedFqbn,
            usbInfo: boardInfo?.usbInfo,
            defaultFqbn: inferredDefault,
          }),
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspace, sketchDir, boardInfo, tree]);

  // Boot unkernel once on mount.
  useEffect(() => {
    const runtime = runtimeRef.current!;
    const portManager = portManagerRef.current!;

    const unsubState = runtime.onStateChange(setRuntimeState);
    const unsubBoard = portManager.onBoardChange(setBoardInfo);
    const unsubMonState = portManager.onMonitorStateChange(setMonitorActive);
    const unsubMonData = portManager.onMonitorData((chunk) => {
      setSerialLogs((prev) => `${prev}${chunk}`);
    });

    let active = true;
    void (async () => {
      const [detected, recent] = await Promise.all([
        detectBrowserCapabilities(),
        loadRecentDirectory().catch(() => null),
      ]);
      if (!active) return;
      setCaps(detected);
      setRecentRecord(recent);

      if (!detected.support.ok) return;

      try {
        const vm = await runtime.boot(workspace, detected);
        if (!active) return;
        portManager.bindKernel(vm);

        const pty = await vm.spawn(
          "bash",
          ["-lc", "cd /workspace && export PATH=/opt/toolchains/bin:$PATH && exec bash -i"],
          { cols: 100, rows: 24 },
        );
        shellPtyRef.current = pty;
        const dec = new TextDecoder();
        void (async () => {
          const reader = pty.output.getReader();
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              const chunk = stripTerminalAnsi(dec.decode(value, { stream: true }));
              if (chunk) setShellLogs((prev) => `${prev}${chunk}`);
            }
          } catch {
            // PTY closed on shutdown.
          } finally {
            reader.releaseLock();
          }
        })();
      } catch (err) {
        appendBuildLog(`\n[boot error] ${err instanceof Error ? err.message : String(err)}\n`);
      }
    })();

    return () => {
      active = false;
      unsubState();
      unsubBoard();
      unsubMonState();
      unsubMonData();
      portManager.unbindKernel();
    };
    // Boot once on mount with initial workspace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleOpenLocalFolder = async () => {
    if (!window.showDirectoryPicker) return;
    try {
      const handle = await window.showDirectoryPicker({ mode: "readwrite" });
      await saveRecentDirectory(handle);
      setRecentRecord({
        id: "last-workspace",
        name: handle.name,
        handle,
        updatedAt: Date.now(),
      });
      setWorkspace(new LocalDirectoryFs(handle));
      setStatusNotice(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setStatusNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleReconnectRecent = async () => {
    if (!recentRecord) return;
    const granted = await ensureDirectoryPermission(recentRecord.handle, "readwrite");
    if (!granted) {
      setStatusNotice(`Permission denied for folder "${recentRecord.name}".`);
      return;
    }
    setWorkspace(new LocalDirectoryFs(recentRecord.handle));
    setStatusNotice(null);
  };

  const handleSaveFile = async (filePath: string) => {
    const tab = tabsRef.current.find((t) => t.path === filePath);
    if (!tab) return;
    await workspace.writeFileText(filePath, tab.content);
    setTabs((prev) =>
      prev.map((t) =>
        t.path === filePath ? { ...t, savedContent: t.content, externalConflict: false } : t,
      ),
    );
  };

  const handleSaveAllDirty = async () => {
    for (const tab of tabsRef.current) {
      if (tab.content !== tab.savedContent) {
        await handleSaveFile(tab.path);
      }
    }
  };

  const handleResolveConflict = async (filePath: string, action: "reload" | "keep") => {
    if (action === "keep") {
      setTabs((prev) =>
        prev.map((t) => (t.path === filePath ? { ...t, externalConflict: false } : t)),
      );
      return;
    }
    const diskText = await workspace.readFileText(filePath);
    setTabs((prev) =>
      prev.map((t) =>
        t.path === filePath
          ? { ...t, content: diskText, savedContent: diskText, externalConflict: false }
          : t,
      ),
    );
  };

  const handleChangeBoard = async (fqbn: string) => {
    setBoardResolution({ fqbn, source: "saved-preference" });
    await saveProjectBoardFqbn(`${workspace.id}:${sketchDir}`, fqbn);
  };

  const handleSaveSketchYaml = async () => {
    const yamlPath = sketchDir === "/" ? "/sketch.yaml" : `${sketchDir}/sketch.yaml`;
    const content = formatSketchYaml(boardResolution.fqbn);
    await workspace.writeFileText(yamlPath, content);
    await refreshTreeAndOpenTabs(workspace, [yamlPath]);
    setBoardResolution({ fqbn: boardResolution.fqbn, source: "sketch.yaml" });
    setStatusNotice(`Saved ${yamlPath} (${boardResolution.fqbn})`);
  };

  const handleConnectBoard = async () => {
    const pm = portManagerRef.current!;
    if (boardInfo) {
      await pm.disconnectPort();
      return;
    }
    try {
      await pm.requestAndConnectPort();
      setStatusNotice(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setStatusNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleBuild = async (): Promise<boolean> => {
    const vm = runtimeRef.current?.vm;
    if (!vm) return false;
    setBusyAction("build");
    setBottomTab("build");
    await handleSaveAllDirty();
    appendBuildLog(
      `\n=== Building ${sketchDir} (${boardResolution.fqbn}) ===\n`,
    );
    try {
      const outcome = await toolchainRef.current.compile(vm, {
        projectKey: workspace.id,
        sketchPath: sketchDir,
        fqbn: boardResolution.fqbn,
        cpus: runtimeState.cpus,
        onLog: appendBuildLog,
      });
      appendBuildLog(
        `\n[embed-ide] Build ${outcome.exitCode === 0 ? "SUCCEEDED" : `FAILED (exit ${outcome.exitCode})`} in ${(outcome.durationMs / 1000).toFixed(1)}s\n`,
      );
      return outcome.exitCode === 0;
    } finally {
      setBusyAction(null);
    }
  };

  const handleBuildAndFlash = async () => {
    const vm = runtimeRef.current?.vm;
    const pm = portManagerRef.current!;
    if (!vm) return;

    if (!pm.board) {
      try {
        await pm.requestAndConnectPort();
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setStatusNotice(err instanceof Error ? err.message : String(err));
        return;
      }
    }

    const compiled = await handleBuild();
    if (!compiled) return;

    setBusyAction("flash");
    setBottomTab("build");
    appendBuildLog(`\n=== Flashing ${boardResolution.fqbn} over /dev/ttyACM0 ===\n`);
    try {
      await pm.withExclusivePort(async (portPath) => {
        const outcome = await toolchainRef.current.upload(vm, {
          projectKey: workspace.id,
          sketchPath: sketchDir,
          fqbn: boardResolution.fqbn,
          port: portPath,
          onLog: appendBuildLog,
        });
        appendBuildLog(
          `\n[embed-ide] Flash ${outcome.exitCode === 0 ? "SUCCEEDED" : `FAILED (exit ${outcome.exitCode})`} in ${(outcome.durationMs / 1000).toFixed(1)}s\n`,
        );
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleMonitor = async () => {
    const pm = portManagerRef.current!;
    setBottomTab("serial");
    if (pm.isMonitorActive) {
      await pm.stopMonitor();
    } else {
      await pm.startMonitor(baudRate);
    }
  };

  const handleChangeBaudRate = async (nextBaud: number) => {
    setBaudRate(nextBaud);
    const pm = portManagerRef.current!;
    if (pm.isMonitorActive) {
      await pm.startMonitor(nextBaud);
    }
  };

  const isVmReady = runtimeState.status === "ready";
  const isBusy = busyAction !== null;

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-900/90 px-3">
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm font-bold tracking-tight text-emerald-400">
            embed-ide
          </span>

          <button
            type="button"
            disabled={!caps?.hasDirectoryPicker}
            onClick={() => void handleOpenLocalFolder()}
            className="rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-700 disabled:opacity-40"
            title={
              caps?.hasDirectoryPicker
                ? "Mount a local project folder"
                : "Requires desktop Chromium File System Access API"
            }
          >
            Open Folder
          </button>

          {recentRecord && !workspace.isLocal && (
            <button
              type="button"
              onClick={() => void handleReconnectRecent()}
              className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-200 hover:bg-emerald-500/20"
            >
              Reconnect {recentRecord.name}
            </button>
          )}

          {workspace.isLocal && (
            <button
              type="button"
              onClick={() => setWorkspace(new StarterWorkspaceBackend())}
              className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
            >
              Starter
            </button>
          )}

          <span className="hidden rounded bg-zinc-800/80 px-2 py-0.5 font-mono text-[11px] text-zinc-400 md:inline">
            sketch: {sketchDir}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1">
            <select
              value={boardResolution.fqbn}
              onChange={(e) => void handleChangeBoard(e.target.value)}
              className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
            >
              {BOARD_PRESETS.map((preset) => (
                <option key={preset.fqbn} value={preset.fqbn}>
                  {preset.name} ({preset.fqbn})
                </option>
              ))}
            </select>
            <span
              className="hidden rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400 lg:inline"
              title="Board selection source"
            >
              {boardResolution.source}
            </span>
            <button
              type="button"
              onClick={() => void handleSaveSketchYaml()}
              className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
              title="Write sketch.yaml into the active sketch directory"
            >
              Save sketch.yaml
            </button>
          </div>

          <button
            type="button"
            disabled={!caps?.canFlashHardware}
            onClick={() => void handleConnectBoard()}
            className={`rounded border px-2.5 py-1 text-xs font-medium transition disabled:opacity-40 ${
              boardInfo
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                : "border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
            }`}
            title={
              caps?.serialBlockedReason
                ? `Web Serial unavailable: ${caps.serialBlockedReason}`
                : "Connect board over Web Serial"
            }
          >
            {boardInfo ? `Board: ${boardInfo.label}` : "Connect Board"}
          </button>

          <button
            type="button"
            disabled={!isVmReady || isBusy}
            onClick={() => void handleBuild()}
            className="rounded bg-zinc-800 px-3 py-1 text-xs font-semibold text-zinc-100 hover:bg-zinc-700 disabled:opacity-40"
          >
            {busyAction === "build" ? "Building..." : "Build"}
          </button>

          <button
            type="button"
            disabled={!isVmReady || isBusy || !caps?.canFlashHardware}
            onClick={() => void handleBuildAndFlash()}
            className="rounded bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            {busyAction === "flash" ? "Flashing..." : "Build & Flash"}
          </button>

          <div
            className="flex items-center gap-1.5 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-300"
            title={runtimeState.errorMessage ?? runtimeState.stageLabel}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                runtimeState.status === "ready"
                  ? "bg-emerald-400"
                  : runtimeState.status === "error"
                    ? "bg-rose-500"
                    : "animate-pulse bg-amber-400"
              }`}
            />
            <span>
              {runtimeState.status === "ready"
                ? `Linux ${runtimeState.cpus}x · ${runtimeState.memoryMiB}M`
                : runtimeState.stageLabel}
            </span>
          </div>
        </div>
      </header>

      {caps && (!caps.support.ok || caps.serialBlockedReason || !caps.hasDirectoryPicker) && (
        <div className="border-b border-amber-500/30 bg-amber-950/40 px-4 py-1.5 text-xs text-amber-200">
          {!caps.support.ok ? (
            <span>
              Unsupported browser for unkernel Wasm JSPI ({caps.support.problems.join(", ")}). Use
              Chrome/Edge 137+, Firefox 153+, or Safari 27+.
            </span>
          ) : (
            <span>
              Edit &amp; compile active.{" "}
              {caps.serialBlockedReason ? `Web Serial disabled (${caps.serialBlockedReason}). ` : ""}
              {!caps.hasDirectoryPicker
                ? "Local folder picker unavailable (using starter project). "
                : ""}
              Use desktop Chromium for full folder mounting &amp; USB flashing.
            </span>
          )}
        </div>
      )}

      {statusNotice && (
        <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900 px-4 py-1 text-xs text-zinc-300">
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-zinc-400 hover:text-zinc-100"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-[240px_1fr]">
        <FileTreePane
          workspaceLabel={workspace.label}
          isLocal={workspace.isLocal}
          entries={tree}
          activePath={activePath}
          onSelectFile={(p) => void openFile(p)}
          onCreateFile={async (newPath) => {
            await workspace.createFile(newPath, "");
            await refreshTreeAndOpenTabs(workspace, [newPath]);
            await openFile(newPath);
          }}
          onRefresh={() => void refreshTreeAndOpenTabs(workspace)}
        />

        <MonacoEditorPane
          tabs={tabs}
          activePath={activePath}
          onSelectTab={setActivePath}
          onCloseTab={(filePath) => {
            setTabs((prev) => {
              const remaining = prev.filter((t) => t.path !== filePath);
              if (activePath === filePath) {
                setActivePath(remaining[remaining.length - 1]?.path ?? null);
              }
              return remaining;
            });
          }}
          onChangeContent={(filePath, value) => {
            setTabs((prev) =>
              prev.map((t) => (t.path === filePath ? { ...t, content: value } : t)),
            );
          }}
          onSaveFile={(filePath) => void handleSaveFile(filePath)}
          onResolveConflict={(filePath, action) => void handleResolveConflict(filePath, action)}
        />
      </div>

      <BottomDrawer
        activeTab={bottomTab}
        onSelectTab={setBottomTab}
        buildLogs={buildLogs}
        onClearBuildLogs={() => setBuildLogs("")}
        serialLogs={serialLogs}
        serialMonitorActive={monitorActive}
        serialBaudRate={baudRate}
        boardConnected={boardInfo !== null}
        onChangeBaudRate={(b) => void handleChangeBaudRate(b)}
        onToggleMonitor={() => void handleToggleMonitor()}
        onSendSerial={(text) => portManagerRef.current!.sendMonitorInput(text)}
        onClearSerialLogs={() => setSerialLogs("")}
        shellLogs={shellLogs}
        shellReady={shellPtyRef.current !== null && isVmReady}
        onSendShellCommand={(cmd) => {
          shellPtyRef.current?.write(`${cmd}\n`);
        }}
        onClearShellLogs={() => setShellLogs("")}
      />
    </div>
  );
}
