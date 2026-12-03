import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KernelHandle, Pty } from "unkernel/web";
import {
  downloadTextFile,
  indexImportedFolderFiles,
  readImportedSingleFiles,
} from "../fs/imported-files.ts";
import type { ImportedFsMutation } from "../fs/imported-folder-fs.ts";
import {
  clearProjectBoardFqbn,
  ensureDirectoryPermission,
  loadProjectBoardFqbn,
  loadRecentDirectory,
  queryDirectoryPermission,
  saveProjectBoardFqbn,
  saveRecentDirectory,
  type SavedWorkspaceRecord,
} from "../fs/recent-handles.ts";
import { PreviewStarterWorkspace } from "../fs/starter-files.ts";
import {
  clearPersistedImportedWorkspace,
  deletePersistedWorkspacePaths,
  loadOpenTabsSnapshot,
  loadPersistedImportedWorkspace,
  loadWorkspaceSessionHint,
  MAX_RESTORED_TABS,
  putPersistedWorkspaceDir,
  putPersistedWorkspaceFile,
  saveOpenTabsSnapshot,
  savePersistedImportedWorkspace,
  saveWorkspaceSessionHint,
  type WorkspaceSessionHint,
} from "../fs/workspace-persistence.ts";
import {
  MAX_IMPORTED_FILES,
  type EditableWorkspace,
  type WorkspaceBackend,
  type WorkspaceEntry,
} from "../fs/workspace.ts";
import type { ConnectedBoardInfo, DevicePortManager } from "../hardware/device-port-manager.ts";
import {
  formatMemoryMiB,
  loadMachineSettings,
  saveMachineSettings,
  type MachineSettings,
} from "../kernel/machine-settings.ts";
import {
  detectBrowserCapabilities,
  EmbeddedKernelRuntime,
  type BrowserCapabilities,
  type KernelRuntimeState,
} from "../kernel/runtime.ts";
import {
  ArduinoCliAdapter,
  formatSketchYaml,
  parseArduinoMemoryUsage,
  parseCompilerProblems,
  resolveBoardFqbn,
  stageDirForPlatformIO,
  type BoardResolution,
  type CompilerProblem,
  type CompilerProblemRemapOptions,
  type PlatformIOCompileOptions,
} from "../toolchain/arduino-cli.ts";
import {
  analyzePlatformIOEnvironment,
  collectLocalLibraryNames,
  inferPlatformIOConfigPath,
  PlatformIOConfigAccessError,
  readWorkspacePlatformIOProject,
  parsePlatformIOIni,
  resolveWorkspaceContainedPath,
  selectInitialWorkspaceFile,
  type PlatformIOEnvAnalysis,
  type PlatformIOEnvironment,
  type PlatformIOProject,
} from "../toolchain/platformio.ts";
import { ensurePlatformIOLibDeps } from "../toolchain/platformio-libdeps.ts";
import { detectLanguageLabel } from "../editor/languages.ts";
import { BottomDrawer, type BottomTab } from "./BottomDrawer.tsx";
import { FileTreePane, type WorkspaceSearchHit } from "./FileTreePane.tsx";
import { HardwareInspectorPane } from "./HardwareInspectorPane.tsx";
import {
  ChipIcon,
  CloseIcon,
  ErrorCircleIcon,
  fileExtensionBadge,
  FilesIcon,
  FolderOpenIcon,
  PanelBottomIcon,
  PlugIcon,
  RemoteIcon,
  SearchIcon,
  SidebarLeftIcon,
  SidebarRightIcon,
  TerminalIcon,
  UploadIcon,
  WarningIcon,
} from "./icons.tsx";
import { MonacoEditorPane, type EditorTab } from "./MonacoEditorPane.tsx";
import { UnkernelSettingsModal } from "./UnkernelSettingsModal.tsx";

function flattenFiles(entries: readonly WorkspaceEntry[]): string[] {
  const out: string[] = [];
  const walk = (list: readonly WorkspaceEntry[]) => {
    for (const entry of list) {
      if (entry.type === "file") {
        out.push(entry.path);
      } else if (entry.type === "dir" && entry.children) {
        walk(entry.children);
      }
    }
  };
  walk(entries);
  return out;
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

const BINARY_SEARCH_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".pdf",
  ".zip",
  ".gz",
  ".tar",
  ".bin",
  ".elf",
  ".hex",
  ".o",
  ".a",
  ".so",
  ".erofs",
  ".wasm",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
  ".mp3",
  ".mp4",
  ".pyc",
]);

const MAX_SEARCH_FILES = 500;
const MAX_QUICK_OPEN_RESULTS = 100;

function hasBinarySearchExtension(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return false;
  return BINARY_SEARCH_EXTENSIONS.has(lower.slice(dot));
}

function isWorkspaceBackend(ws: EditableWorkspace): ws is WorkspaceBackend {
  return "fs" in ws;
}

class RestoringWorkspacePlaceholder implements EditableWorkspace {
  readonly id: string;
  readonly label: string;
  readonly isLocal = false;

  constructor(id: string, label: string) {
    this.id = id;
    this.label = label;
  }

  async listTree(): Promise<WorkspaceEntry[]> {
    return [];
  }

  async readFileText(): Promise<string> {
    throw new Error("Workspace is restoring...");
  }

  async writeFileText(): Promise<void> {
    throw new Error("Workspace is restoring...");
  }

  async createFile(): Promise<void> {
    throw new Error("Workspace is restoring...");
  }

  async createDir(): Promise<void> {
    throw new Error("Workspace is restoring...");
  }

  async deletePath(): Promise<void> {
    throw new Error("Workspace is restoring...");
  }
}

interface BuildSnapshot {
  fqbn: string;
  sketchPath: string;
  pioProject: PlatformIOProject | null;
  pioEnv: PlatformIOEnvironment | null;
  pioAnalysis: PlatformIOEnvAnalysis | null;
  localLibraryNames?: Set<string>;
  installedLibdepNames?: Set<string>;
  pioCompileOptions?: PlatformIOCompileOptions;
  blockedReason: string | null;
}

function buildPlatformIOCompileOptionsFromEnv(
  pioProject: PlatformIOProject,
  env: PlatformIOEnvironment,
): PlatformIOCompileOptions {
  return {
    envName: env.name,
    projectDir: pioProject.projectDir,
    srcDir: pioProject.platformio.srcDir,
    includeDir: pioProject.platformio.includeDir,
    libDir: pioProject.platformio.libDir,
    libdepsDir: pioProject.platformio.libdepsDir,
    libExtraDirs: env.libExtraDirs,
    localLibDeps: env.localLibDeps,
    buildFlags: env.buildFlags,
    buildSrcFilter: env.buildSrcFilter,
    libIgnore: env.libIgnore,
    uploadSpeed: env.uploadSpeed,
  };
}

function computePlatformIOBlockedReason(
  pioProject: PlatformIOProject | null,
  activePioEnv: PlatformIOEnvironment | null,
  activePioAnalysis: PlatformIOEnvAnalysis | null,
  boardSource: BoardResolution["source"],
): string | null {
  if (!pioProject) return null;
  if (!activePioEnv) {
    return (
      pioProject.parseDiagnostics.find((d) => d.severity === "error")?.message ??
      "No [env:*] environment defined in platformio.ini."
    );
  }
  if (activePioAnalysis) {
    const fatalErrors = activePioAnalysis.diagnostics.filter((d) => d.severity === "error");
    if (fatalErrors.length > 0) {
      const onlyUnsupportedBoard = fatalErrors.every((d) => d.code === "unsupported-board");
      if (!onlyUnsupportedBoard || boardSource !== "saved-preference") {
        return fatalErrors[0]!.message;
      }
    }
  }
  return null;
}

async function readInstalledLibdepNames(
  ws: EditableWorkspace,
  projectDir: string,
  libdepsDir: string,
  envName: string,
): Promise<Set<string>> {
  const out = new Set<string>();
  if (!isWorkspaceBackend(ws)) return out;
  const libdepsRoot = resolveWorkspaceContainedPath(projectDir, libdepsDir);
  if (!libdepsRoot) return out;
  const targetDir = libdepsRoot === "/" ? `/${envName}` : `${libdepsRoot}/${envName}`;
  try {
    const entries = await ws.fs.readdir(targetDir);
    for (const entry of entries) {
      if (entry.type === "dir" && !entry.name.startsWith(".")) {
        out.add(entry.name);
      }
    }
  } catch {
    // .pio/libdeps/<env> does not exist yet
  }
  return out;
}

export function Workbench() {
  const runtimeRef = useRef<EmbeddedKernelRuntime | null>(null);
  const toolchainRef = useRef(new ArduinoCliAdapter());
  const portManagerRef = useRef<DevicePortManager | null>(null);
  const portManagerPromiseRef = useRef<Promise<DevicePortManager> | null>(null);
  const portManagerUnsubsRef = useRef<Array<() => void>>([]);
  const shellPtyRef = useRef<Pty | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const persistGenRef = useRef(0);
  const tabsHydratedForWorkspaceRef = useRef<string | null>(null);
  const initialHintRef = useRef<WorkspaceSessionHint | null | undefined>(undefined);
  if (initialHintRef.current === undefined) {
    initialHintRef.current = loadWorkspaceSessionHint();
  }

  if (!runtimeRef.current) {
    runtimeRef.current = new EmbeddedKernelRuntime();
  }

  const [caps, setCaps] = useState<BrowserCapabilities | null>(null);
  const [runtimeState, setRuntimeState] = useState<KernelRuntimeState>(runtimeRef.current.state);
  const [machineSettings, setMachineSettings] = useState<Partial<MachineSettings> | null>(() =>
    loadMachineSettings(),
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rebootingVm, setRebootingVm] = useState(false);
  const [needsLocalReconnect, setNeedsLocalReconnect] = useState(false);
  const [workspace, setWorkspace] = useState<EditableWorkspace>(() => {
    const hint = initialHintRef.current;
    if (hint?.kind === "imported") {
      return new RestoringWorkspacePlaceholder(hint.id, hint.label);
    }
    return new PreviewStarterWorkspace();
  });
  const workspaceRef = useRef<EditableWorkspace>(workspace);
  workspaceRef.current = workspace;
  const prevWorkspaceRef = useRef<EditableWorkspace | null>(null);

  const [recentRecord, setRecentRecord] = useState<SavedWorkspaceRecord | null>(null);
  const [tree, setTree] = useState<WorkspaceEntry[]>([]);
  const [tabs, setTabs] = useState<EditorTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);

  const [boardInfo, setBoardInfo] = useState<ConnectedBoardInfo | null>(null);
  const [isConnectingBoard, setIsConnectingBoard] = useState(false);
  const [boardResolution, setBoardResolution] = useState<BoardResolution>({
    fqbn: "arduino:avr:uno",
    source: "default",
  });
  const [resolvedBoardKey, setResolvedBoardKey] = useState<string | null>(null);
  const [monitorActive, setMonitorActive] = useState(false);
  const [baudRate, setBaudRate] = useState(115200);

  const [showPrimarySidebar, setShowPrimarySidebar] = useState(true);
  const [sidebarMode, setSidebarMode] = useState<"explorer" | "search">("explorer");
  const [showRightInspector, setShowRightInspector] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true,
  );
  const [showBottomPanel, setShowBottomPanel] = useState(true);
  const [bottomTab, setBottomTab] = useState<BottomTab>("build");

  const [buildLogs, setBuildLogs] = useState("");
  const [lastBuildLog, setLastBuildLog] = useState("");
  const [lastBuildRemap, setLastBuildRemap] = useState<CompilerProblemRemapOptions | undefined>(
    undefined,
  );
  const [lastBuildSummary, setLastBuildSummary] = useState<{
    ok: boolean;
    durationMs: number;
  } | null>(null);
  const [serialLogs, setSerialLogs] = useState("");
  const [shellLogs, setShellLogs] = useState("");
  const [busyAction, setBusyAction] = useState<"build" | "flash" | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [cursorPos, setCursorPos] = useState({ line: 1, column: 1 });
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [pioProject, setPioProject] = useState<PlatformIOProject | null>(null);
  const [configPromptWorkspace, setConfigPromptWorkspace] = useState<EditableWorkspace | null>(null);
  const [configPromptError, setConfigPromptError] = useState<string | null>(null);
  const dismissedConfigPrompt = useRef<EditableWorkspace | null>(null);
  const configDialogRef = useRef<HTMLDialogElement>(null);
  const showConfigPrompt = configPromptWorkspace === workspace;
  const [selectedPioEnv, setSelectedPioEnv] = useState<string | null>(null);
  const [installedLibdepNames, setInstalledLibdepNames] = useState<Set<string>>(() => new Set());
  const [configRevision, setConfigRevision] = useState(0);
  const configRevisionRef = useRef(0);
  configRevisionRef.current = configRevision;
  const appliedMonitorSpeedKeyRef = useRef<string | null>(null);

  const tabsRef = useRef<EditorTab[]>(tabs);
  tabsRef.current = tabs;

  const sketchDir = useMemo(() => inferSketchDirectory(activePath, tree), [activePath, tree]);
  const activePioEnv = useMemo(() => {
    if (!pioProject) return null;
    if (selectedPioEnv) {
      const matched = pioProject.environments.find((env) => env.name === selectedPioEnv);
      if (matched) return matched;
    }
    if (pioProject.defaultEnvName) {
      const fallback = pioProject.environments.find((env) => env.name === pioProject.defaultEnvName);
      if (fallback) return fallback;
    }
    return pioProject.environments[0] ?? null;
  }, [pioProject, selectedPioEnv]);
  const localLibraryNames = useMemo(
    () =>
      pioProject && activePioEnv
        ? collectLocalLibraryNames(
            tree,
            pioProject.projectDir,
            pioProject.platformio.libDir,
            activePioEnv.libExtraDirs,
            activePioEnv.localLibDeps,
          )
        : undefined,
    [tree, pioProject, activePioEnv],
  );
  const activePioAnalysis = useMemo(
    () =>
      activePioEnv
        ? analyzePlatformIOEnvironment(activePioEnv, {
            localLibraryNames,
            installedLibdepNames,
          })
        : null,
    [activePioEnv, localLibraryNames, installedLibdepNames],
  );
  const boardPrefKey = useMemo(
    () =>
      pioProject && activePioEnv
        ? `${workspace.id}:${pioProject.projectDir}:pio:${activePioEnv.name}`
        : `${workspace.id}:${sketchDir}`,
    [workspace.id, pioProject, activePioEnv, sketchDir],
  );
  const boardResolutionTargetKey = `${boardPrefKey}:${configRevision}`;
  const isBoardResolving =
    !(workspace instanceof RestoringWorkspacePlaceholder) &&
    resolvedBoardKey !== boardResolutionTargetKey;
  const buildBlockedReason = useMemo(() => {
    if (isBoardResolving) {
      return "Resolving target board configuration...";
    }
    return computePlatformIOBlockedReason(
      pioProject,
      activePioEnv,
      activePioAnalysis,
      boardResolution.source,
    );
  }, [isBoardResolving, pioProject, activePioEnv, activePioAnalysis, boardResolution.source]);
  const allFilePaths = useMemo(() => flattenFiles(tree), [tree]);
  const quickMatches = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    if (!q) return allFilePaths;
    return allFilePaths.filter((p) => p.toLowerCase().includes(q));
  }, [allFilePaths, quickQuery]);

  const memoryUsage = useMemo(() => parseArduinoMemoryUsage(lastBuildLog), [lastBuildLog]);
  const problems = useMemo(
    () => parseCompilerProblems(lastBuildLog, lastBuildRemap),
    [lastBuildLog, lastBuildRemap],
  );
  const errorCount = useMemo(
    () => problems.filter((p) => p.severity === "error").length,
    [problems],
  );
  const warningCount = useMemo(
    () => problems.filter((p) => p.severity === "warning").length,
    [problems],
  );

  const appendBuildLog = useCallback((text: string) => {
    setBuildLogs((prev) => `${prev}${text}`);
  }, []);

  const refreshTreeAndOpenTabs = useCallback(
    async (ws: EditableWorkspace, changedPaths?: string[]) => {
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
    async (filePath: string, wsOverride?: EditableWorkspace) => {
      const ws = wsOverride ?? workspace;
      const existing = tabsRef.current.find((t) => t.path === filePath);
      if (existing) {
        setActivePath(filePath);
        return;
      }
      try {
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
      } catch (err) {
        setStatusNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [workspace],
  );

  const closeTab = useCallback(
    (filePath: string) => {
      setTabs((prev) => {
        const remaining = prev.filter((t) => t.path !== filePath);
        if (activePath === filePath) {
          setActivePath(remaining[remaining.length - 1]?.path ?? null);
        }
        return remaining;
      });
    },
    [activePath],
  );

  const ensurePortManager = useCallback(async (): Promise<DevicePortManager> => {
    if (portManagerRef.current) return portManagerRef.current;
    if (!portManagerPromiseRef.current) {
      portManagerPromiseRef.current = (async () => {
        const { DevicePortManager: PortManagerCtor } = await import(
          "../hardware/device-port-manager.ts"
        );
        const pm = new PortManagerCtor({
          onLog: (msg) => setBuildLogs((prev) => `${prev}${msg}\n`),
        });
        portManagerRef.current = pm;
        portManagerUnsubsRef.current.push(
          pm.onBoardChange(setBoardInfo),
          pm.onConnectingChange(setIsConnectingBoard),
          pm.onMonitorStateChange(setMonitorActive),
          pm.onMonitorData((chunk) => {
            setSerialLogs((prev) => `${prev}${chunk}`);
          }),
        );
        return pm;
      })();
    }
    return portManagerPromiseRef.current;
  }, []);

  // Sync workspace tree, initial/restored tabs, and filesystem watcher when workspace changes.
  useEffect(() => {
    if (workspace instanceof RestoringWorkspacePlaceholder) {
      return;
    }

    let cancelled = false;
    let unwatch: (() => void) | undefined;
    const prevWs = prevWorkspaceRef.current;
    prevWorkspaceRef.current = workspace;
    const isPreviewUpgrade =
      prevWs instanceof PreviewStarterWorkspace &&
      isWorkspaceBackend(workspace) &&
      workspace.id === prevWs.id;

    if (isPreviewUpgrade) {
      tabsHydratedForWorkspaceRef.current = workspace.id;
    } else {
      tabsHydratedForWorkspaceRef.current = null;
    }

    void (async () => {
      if (!isPreviewUpgrade) {
        setTree([]);
        setTabs([]);
        setActivePath(null);
      }

      const entries = await workspace.listTree();
      if (cancelled) return;
      setTree(entries);

      if (!isPreviewUpgrade) {
        const savedTabs = loadOpenTabsSnapshot();
        const validPaths = new Set(flattenFiles(entries));
        const candidatePaths =
          savedTabs && savedTabs.workspaceId === workspace.id
            ? savedTabs.paths.filter((p) => validPaths.has(p)).slice(0, MAX_RESTORED_TABS)
            : [];

        const restoredTabs: EditorTab[] = [];
        if (candidatePaths.length > 0) {
          const loaded = await Promise.all(
            candidatePaths.map(async (filePath): Promise<EditorTab | null> => {
              try {
                const content = await workspace.readFileText(filePath);
                return {
                  path: filePath,
                  name: filePath.split("/").pop() ?? filePath,
                  content,
                  savedContent: content,
                  externalConflict: false,
                };
              } catch {
                return null;
              }
            }),
          );
          if (cancelled) return;
          for (const tab of loaded) {
            if (tab) restoredTabs.push(tab);
          }
        }

        if (restoredTabs.length > 0) {
          setTabs(restoredTabs);
          const preferredActive =
            savedTabs?.activePath && restoredTabs.some((t) => t.path === savedTabs.activePath)
              ? savedTabs.activePath
              : restoredTabs[restoredTabs.length - 1]!.path;
          setActivePath(preferredActive);
        } else {
          let initialPio: PlatformIOProject | null = null;
          const initialPioPath = inferPlatformIOConfigPath(null, entries);
          if (initialPioPath) {
            try {
              const iniText = await workspace.readFileText(initialPioPath);
              if (cancelled) return;
              initialPio = parsePlatformIOIni(iniText, initialPioPath);
            } catch {
              // Ignore unreadable platformio.ini during initial file selection.
            }
          }
          const initialFile = selectInitialWorkspaceFile(entries, initialPio);
          if (initialFile) {
            await openFile(initialFile, workspace);
            if (cancelled) return;
          }
        }
        tabsHydratedForWorkspaceRef.current = workspace.id;
      }

      if (runtimeRef.current?.vm && isWorkspaceBackend(workspace) && !isPreviewUpgrade) {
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

  // Persist open editor tabs for the active workspace across refreshes.
  useEffect(() => {
    if (workspace instanceof RestoringWorkspacePlaceholder) return;
    if (tabsHydratedForWorkspaceRef.current !== workspace.id) return;
    saveOpenTabsSnapshot({
      workspaceId: workspace.id,
      paths: tabs.map((t) => t.path),
      activePath,
    });
  }, [workspace, tabs, activePath]);

  useEffect(() => {
    const dialog = configDialogRef.current;
    if (!showConfigPrompt || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [showConfigPrompt]);

  // Parse active platformio.ini whenever workspace, active path, tree, or saved config changes.
  useEffect(() => {
    if (workspace instanceof RestoringWorkspacePlaceholder) return;
    let cancelled = false;
    void (async () => {
      try {
        const parsed = await readWorkspacePlatformIOProject(workspace, activePath, tree);
        if (cancelled) return;
        if (!parsed) appliedMonitorSpeedKeyRef.current = null;
        if (parsed) setConfigPromptWorkspace(null);
        setPioProject(parsed);
        setSelectedPioEnv((prev) =>
          prev && parsed?.environments.some((env) => env.name === prev)
            ? prev
            : parsed?.defaultEnvName ?? null,
        );
      } catch (error) {
        if (!cancelled) {
          if (error instanceof PlatformIOConfigAccessError && window.showOpenFilePicker &&
              dismissedConfigPrompt.current !== workspace) {
            setConfigPromptError(null);
            setConfigPromptWorkspace(workspace);
          }
          setPioProject(null);
          setSelectedPioEnv(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspace, activePath, tree, configRevision]);

  // Scan installed libraries in .pio/libdeps/<envName> for diagnostic accuracy.
  useEffect(() => {
    if (workspace instanceof RestoringWorkspacePlaceholder || !pioProject || !activePioEnv) {
      setInstalledLibdepNames(new Set());
      return;
    }
    let cancelled = false;
    void (async () => {
      const names = await readInstalledLibdepNames(
        workspace,
        pioProject.projectDir,
        pioProject.platformio.libdepsDir,
        activePioEnv.name,
      );
      if (!cancelled) {
        setInstalledLibdepNames(names);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspace, pioProject, activePioEnv, configRevision]);

  // Apply PlatformIO monitor_speed when switching projects, environments, or updating platformio.ini.
  useEffect(() => {
    if (!pioProject || !activePioEnv) return;
    const effectiveBaud = activePioEnv.monitorSpeed ?? 9600;
    const key = `${workspace.id}:${pioProject.configPath}:${activePioEnv.name}:${effectiveBaud}`;
    if (appliedMonitorSpeedKeyRef.current === key) return;
    appliedMonitorSpeedKeyRef.current = key;
    setBaudRate(effectiveBaud);
    const pm = portManagerRef.current;
    if (pm?.isMonitorActive) {
      void pm.startMonitor(effectiveBaud).catch((err) => {
        setStatusNotice(
          `Failed to apply monitor_speed (${effectiveBaud} baud): ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }
  }, [workspace.id, pioProject, activePioEnv]);

  // Resolve board FQBN from sketch.yaml / platformio.ini -> IndexedDB preference -> USB VID/PID -> default.
  useEffect(() => {
    if (workspace instanceof RestoringWorkspacePlaceholder) return;
    const targetKey = boardResolutionTargetKey;
    let cancelled = false;
    void (async () => {
      const savedFqbn = await loadProjectBoardFqbn(boardPrefKey).catch(() => null);
      if (cancelled) return;

      if (pioProject && activePioEnv) {
        if (savedFqbn && savedFqbn.trim().length > 0) {
          setBoardResolution({ fqbn: savedFqbn.trim(), source: "saved-preference" });
          setResolvedBoardKey(targetKey);
          return;
        }
        const inferredDefault =
          activePioAnalysis?.boardMapping.family === "esp32" ||
          activePioEnv.platform?.toLowerCase().includes("espressif32")
            ? "esp32:esp32:esp32"
            : "arduino:avr:uno";
        setBoardResolution(
          resolveBoardFqbn({
            platformioFqbn: activePioAnalysis?.boardMapping.fqbn ?? null,
            savedFqbn: null,
            usbInfo: boardInfo?.usbInfo,
            defaultFqbn: inferredDefault,
          }),
        );
        setResolvedBoardKey(targetKey);
        return;
      }

      const yamlCandidates =
        sketchDir === "/" ? ["/sketch.yaml"] : [`${sketchDir}/sketch.yaml`, "/sketch.yaml"];
      let sketchYamlText: string | null = null;
      for (const candidate of yamlCandidates) {
        try {
          sketchYamlText = await workspace.readFileText(candidate);
          break;
        } catch {
          // No sketch.yaml at this path.
        }
      }
      const inferredDefault = sketchDir.toLowerCase().includes("esp32")
        ? "esp32:esp32:esp32"
        : "arduino:avr:uno";

      if (!cancelled) {
        setBoardResolution(
          resolveBoardFqbn({
            sketchYamlText,
            savedFqbn,
            usbInfo: boardInfo?.usbInfo,
            defaultFqbn: inferredDefault,
          }),
        );
        setResolvedBoardKey(targetKey);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    workspace,
    boardPrefKey,
    boardResolutionTargetKey,
    sketchDir,
    pioProject,
    activePioEnv,
    activePioAnalysis,
    boardInfo,
    tree,
    configRevision,
  ]);

  const attachShellPty = useCallback(async (vm: KernelHandle) => {
    shellPtyRef.current = null;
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
  }, []);

  const makeMutationHandler = useCallback((gen: number) => {
    return (mutation: ImportedFsMutation) => {
      if (persistGenRef.current !== gen) return;
      if (mutation.type === "put-file") {
        void putPersistedWorkspaceFile(mutation.path, mutation.data, mutation.mtimeMs).catch(
          () => undefined,
        );
      } else if (mutation.type === "put-dir") {
        void putPersistedWorkspaceDir(mutation.path).catch(() => undefined);
      } else {
        void deletePersistedWorkspacePaths(mutation.paths).catch(() => undefined);
      }
    };
  }, []);

  // Restore last opened workspace + boot unkernel once after first paint.
  useEffect(() => {
    const runtime = runtimeRef.current!;
    const unsubState = runtime.onStateChange(setRuntimeState);

    let active = true;
    const rafId = requestAnimationFrame(() => {
      void (async () => {
        const hint = initialHintRef.current;
        const [portManager, detected, recent, persisted] = await Promise.all([
          ensurePortManager(),
          detectBrowserCapabilities(),
          loadRecentDirectory().catch(() => null),
          hint?.kind === "imported"
            ? loadPersistedImportedWorkspace().catch(() => null)
            : Promise.resolve(null),
        ]);
        if (!active) return;
        setCaps(detected);
        setRecentRecord(recent);

        let bootWorkspace: WorkspaceBackend | null = null;
        const currentWs = workspaceRef.current;
        if (isWorkspaceBackend(currentWs)) {
          bootWorkspace = currentWs;
        } else if (
          hint?.kind === "imported" &&
          persisted &&
          (persisted.files.size > 0 || persisted.dirs.length > 0)
        ) {
          persistGenRef.current += 1;
          const gen = persistGenRef.current;
          const { ImportedFolderFs } = await import("../fs/imported-folder-fs.ts");
          if (!active) return;
          if (!isWorkspaceBackend(workspaceRef.current)) {
            const restored = new ImportedFolderFs({
              id: persisted.id,
              label: persisted.label,
              files: persisted.files,
              dirs: persisted.dirs,
              onMutation: makeMutationHandler(gen),
            });
            setWorkspace(restored);
            bootWorkspace = restored;
            if (persisted.omittedLargeCount > 0) {
              setStatusNotice(
                `Restored "${persisted.label}" (${persisted.files.size} files; ${persisted.omittedLargeCount} oversized files omitted from browser cache).`,
              );
            }
          } else {
            bootWorkspace = workspaceRef.current;
          }
        } else if (hint?.kind === "local" && recent) {
          const perm = await queryDirectoryPermission(recent.handle, "readwrite");
          if (!active) return;
          if (perm === "granted") {
            const { LocalDirectoryFs } = await import("../fs/local-directory-fs.ts");
            if (!active) return;
            if (!isWorkspaceBackend(workspaceRef.current)) {
              const localWs = new LocalDirectoryFs(recent.handle, { platformIOConfig: recent.platformIOConfig });
              setWorkspace(localWs);
              bootWorkspace = localWs;
            } else {
              bootWorkspace = workspaceRef.current;
            }
          } else {
            setNeedsLocalReconnect(true);
          }
        } else if (hint?.kind === "imported") {
          saveWorkspaceSessionHint({ kind: "starter" });
        }

        if (!bootWorkspace && detected.support.ok) {
          const { StarterWorkspaceBackend } = await import("../fs/starter-project.ts");
          if (!active) return;
          if (!isWorkspaceBackend(workspaceRef.current)) {
            const snapshot =
              currentWs instanceof PreviewStarterWorkspace ? currentWs.snapshotFiles() : undefined;
            const realStarter = new StarterWorkspaceBackend(snapshot);
            setWorkspace(realStarter);
            bootWorkspace = realStarter;
          } else {
            bootWorkspace = workspaceRef.current;
          }
        } else if (
          !bootWorkspace &&
          !detected.support.ok &&
          workspaceRef.current instanceof RestoringWorkspacePlaceholder
        ) {
          setWorkspace(new PreviewStarterWorkspace());
        }

        if (!detected.support.ok || !bootWorkspace) return;

        try {
          const vm = await runtime.boot(bootWorkspace, detected, loadMachineSettings());
          if (!active) return;
          const latestWs = workspaceRef.current;
          if (latestWs !== bootWorkspace && isWorkspaceBackend(latestWs)) {
            await runtime.mountWorkspace(latestWs);
            if (!active) return;
          }
          portManager.bindKernel(vm);
          await attachShellPty(vm);
        } catch (err) {
          appendBuildLog(`\n[boot error] ${err instanceof Error ? err.message : String(err)}\n`);
        }
      })();
    });

    return () => {
      active = false;
      cancelAnimationFrame(rafId);
      unsubState();
      for (const unsub of portManagerUnsubsRef.current) {
        unsub();
      }
      portManagerUnsubsRef.current = [];
      portManagerRef.current?.unbindKernel();
    };
    // Boot once on mount with initial workspace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleApplyMachineSettings = async (next: MachineSettings) => {
    saveMachineSettings(next);
    setMachineSettings(next);
    setSettingsOpen(false);
    const runtime = runtimeRef.current;
    if (!runtime) return;

    setRebootingVm(true);
    try {
      const detected = caps ?? (await detectBrowserCapabilities());
      if (!caps) setCaps(detected);
      if (!detected.support.ok) return;

      let ws: WorkspaceBackend;
      const currentWs = workspaceRef.current;
      if (isWorkspaceBackend(currentWs)) {
        ws = currentWs;
      } else {
        const { StarterWorkspaceBackend } = await import("../fs/starter-project.ts");
        const snapshot =
          currentWs instanceof PreviewStarterWorkspace ? currentWs.snapshotFiles() : undefined;
        ws = new StarterWorkspaceBackend(snapshot);
        setWorkspace(ws);
      }

      const pm = await ensurePortManager();
      pm.unbindKernel();
      shellPtyRef.current = null;
      setShellLogs((prev) =>
        `${prev}\n[embed-ide] Rebooting unkernel (${next.cpus} CPUs, ${formatMemoryMiB(next.memoryMiB)}, JIT ${next.jit ? "on" : "off"}, worker ${next.worker ? "on" : "off"})...\n`,
      );

      const vm = await runtime.reboot(ws, detected, next);
      pm.bindKernel(vm);
      await attachShellPty(vm);
      setStatusNotice(
        `Rebooted unkernel: ${runtime.state.cpus} vCPU · ${formatMemoryMiB(runtime.state.memoryMiB)}`,
      );
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setRebootingVm(false);
    }
  };

  const handleImportFolderFiles = async (fileList: readonly File[]) => {
    try {
      const { rootName, files, skippedCount, truncatedCount } = indexImportedFolderFiles(fileList);
      if (files.size === 0) {
        setStatusNotice(
          skippedCount > 0
            ? `Selected folder contained no usable files (${skippedCount} ignored).`
            : "Selected folder contained no readable files.",
        );
        return;
      }
      const { ImportedFolderFs } = await import("../fs/imported-folder-fs.ts");
      persistGenRef.current += 1;
      const gen = persistGenRef.current;
      const id = `imported:${Date.now()}`;

      const persistImport = () => savePersistedImportedWorkspace(
        { id, label: rootName, files },
        () => persistGenRef.current !== gen,
      );

      if (workspace.isLocal) {
        // The running shell can hold the old mount open. Boot on the imported copy.
        await persistImport();
        if (persistGenRef.current !== gen) return;
        saveWorkspaceSessionHint({ kind: "imported", id, label: rootName });
        window.location.reload();
        return;
      }

      saveWorkspaceSessionHint({ kind: "imported", id, label: rootName });
      setNeedsLocalReconnect(false);
      setWorkspace(new ImportedFolderFs({
        id,
        label: rootName,
        files,
        onMutation: makeMutationHandler(gen),
      }));
      void persistImport().catch(() => undefined);

      const details: string[] = [`${files.size} files`];
      if (skippedCount > 0) details.push(`${skippedCount} ignored`);
      if (truncatedCount > 0) {
        details.push(`${truncatedCount} omitted beyond ${MAX_IMPORTED_FILES.toLocaleString()} limit`);
      }
      setStatusNotice(
        `Opened folder "${rootName}" (${details.join(", ")}). Saved in browser across refreshes; use Download to export edits.`,
      );
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportFiles = async (files: FileList | readonly File[]) => {
    try {
      const imported = await readImportedSingleFiles(files, sketchDir);
      if (imported.size === 0) return;
      for (const [filePath, text] of imported.entries()) {
        await workspace.writeFileText(filePath, text);
      }
      const paths = [...imported.keys()];
      await refreshTreeAndOpenTabs(workspace, paths);
      if (paths[0]) {
        await openFile(paths[0]);
      }
      setStatusNotice(`Imported ${paths.length} file${paths.length === 1 ? "" : "s"} into ${sketchDir}`);
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenLocalFolder = async () => {
    if (typeof window === "undefined" || typeof window.showDirectoryPicker !== "function") {
      folderInputRef.current?.click();
      return;
    }
    try {
      const [handle, { LocalDirectoryFs }] = await Promise.all([
        window.showDirectoryPicker({ mode: "readwrite" }),
        import("../fs/local-directory-fs.ts"),
      ]);
      persistGenRef.current += 1;
      saveWorkspaceSessionHint({ kind: "local", name: handle.name });
      setNeedsLocalReconnect(false);
      void clearPersistedImportedWorkspace().catch(() => undefined);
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

  const dismissConfigPrompt = () => {
    dismissedConfigPrompt.current = workspace;
    setConfigPromptWorkspace(null);
  };

  const handleLinkPlatformIOConfig = async () => {
    if (!workspace.isLocal || !recentRecord || !window.showOpenFilePicker) return;
    setConfigPromptError(null);
    try {
      const [[handle], { LocalDirectoryFs }] = await Promise.all([
        window.showOpenFilePicker(),
        import("../fs/local-directory-fs.ts"),
      ]);
      if (!handle || !(workspace instanceof LocalDirectoryFs) || workspaceRef.current !== workspace) return;
      const platformIOConfig = await workspace.linkPlatformIOConfig(handle);
      configRevisionRef.current += 1;
      setConfigRevision(configRevisionRef.current);
      await refreshTreeAndOpenTabs(workspace);
      await saveRecentDirectory(recentRecord.handle, platformIOConfig);
      setRecentRecord({ ...recentRecord, platformIOConfig });
      setConfigPromptWorkspace(null);
      setStatusNotice(`Linked ${platformIOConfig.path} in the mounted folder.`);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      const message = error instanceof Error ? error.message : String(error);
      if (showConfigPrompt) setConfigPromptError(message);
      else setStatusNotice(message);
    }
  };

  const handleReconnectRecent = async () => {
    if (!recentRecord) return;
    const [granted, { LocalDirectoryFs }] = await Promise.all([
      ensureDirectoryPermission(recentRecord.handle, "readwrite"),
      import("../fs/local-directory-fs.ts"),
    ]);
    if (!granted) {
      setStatusNotice(`Permission denied for folder "${recentRecord.name}".`);
      return;
    }
    persistGenRef.current += 1;
    saveWorkspaceSessionHint({ kind: "local", name: recentRecord.name });
    setNeedsLocalReconnect(false);
    void clearPersistedImportedWorkspace().catch(() => undefined);
    setWorkspace(new LocalDirectoryFs(recentRecord.handle, { platformIOConfig: recentRecord.platformIOConfig }));
    setStatusNotice(null);
  };

  const handleSwitchToStarter = async () => {
    persistGenRef.current += 1;
    saveWorkspaceSessionHint({ kind: "starter" });
    setNeedsLocalReconnect(false);
    void clearPersistedImportedWorkspace().catch(() => undefined);
    const { StarterWorkspaceBackend } = await import("../fs/starter-project.ts");
    setWorkspace(new StarterWorkspaceBackend());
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
    const baseName = filePath.split("/").pop()?.toLowerCase();
    if (baseName === "platformio.ini" || baseName === "sketch.yaml") {
      configRevisionRef.current += 1;
      setConfigRevision(configRevisionRef.current);
    }
  };

  const handleSaveAllDirty = useCallback(async (): Promise<number> => {
    let touchedConfig = false;
    for (const tab of tabsRef.current) {
      if (tab.content !== tab.savedContent) {
        await workspace.writeFileText(tab.path, tab.content);
        const baseName = tab.path.split("/").pop()?.toLowerCase();
        if (baseName === "platformio.ini" || baseName === "sketch.yaml") {
          touchedConfig = true;
        }
        setTabs((prev) =>
          prev.map((t) =>
            t.path === tab.path ? { ...t, savedContent: t.content, externalConflict: false } : t,
          ),
        );
      }
    }
    if (touchedConfig) {
      configRevisionRef.current += 1;
      setConfigRevision(configRevisionRef.current);
    }
    return configRevisionRef.current;
  }, [workspace]);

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
    setResolvedBoardKey(boardResolutionTargetKey);
    await saveProjectBoardFqbn(boardPrefKey, fqbn);
  };

  const handleResetBoardToPlatformIO = useCallback(async () => {
    await clearProjectBoardFqbn(boardPrefKey);
    const inferredDefault =
      activePioAnalysis?.boardMapping.family === "esp32" ||
      activePioEnv?.platform?.toLowerCase().includes("espressif32")
        ? "esp32:esp32:esp32"
        : "arduino:avr:uno";
    setBoardResolution(
      resolveBoardFqbn({
        platformioFqbn: activePioAnalysis?.boardMapping.fqbn ?? null,
        savedFqbn: null,
        usbInfo: boardInfo?.usbInfo,
        defaultFqbn: inferredDefault,
      }),
    );
    setResolvedBoardKey(boardResolutionTargetKey);
  }, [boardPrefKey, boardResolutionTargetKey, activePioAnalysis, activePioEnv, boardInfo]);

  const handleSaveSketchYaml = async () => {
    const yamlPath = sketchDir === "/" ? "/sketch.yaml" : `${sketchDir}/sketch.yaml`;
    const content = formatSketchYaml(boardResolution.fqbn);
    await workspace.writeFileText(yamlPath, content);
    await refreshTreeAndOpenTabs(workspace, [yamlPath]);
    setBoardResolution({ fqbn: boardResolution.fqbn, source: "sketch.yaml" });
    setStatusNotice(`Saved ${yamlPath} (${boardResolution.fqbn})`);
  };

  const handleConnectBoard = async () => {
    const pm = await ensurePortManager();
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

  const handleConnectUsb = async () => {
    const pm = await ensurePortManager();
    if (boardInfo) {
      await pm.disconnectPort();
      return;
    }
    try {
      await pm.requestAndConnectUsbDevice();
      setStatusNotice(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setStatusNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const resolveFreshBuildSnapshot = useCallback(
    async (nextRevision: number): Promise<BuildSnapshot> => {
      const freshPio = await readWorkspacePlatformIOProject(workspace, activePath, tree);
      const currentSketchDir = inferSketchDirectory(activePath, tree);
      const liveUsbInfo = portManagerRef.current?.board?.usbInfo ?? boardInfo?.usbInfo;

      if (freshPio) {
        setPioProject(freshPio);

        const freshEnv =
          (selectedPioEnv
            ? freshPio.environments.find((env) => env.name === selectedPioEnv)
            : null) ??
          (freshPio.defaultEnvName
            ? freshPio.environments.find((env) => env.name === freshPio.defaultEnvName)
            : null) ??
          freshPio.environments[0] ??
          null;

        const freshPrefKey = freshEnv
          ? `${workspace.id}:${freshPio.projectDir}:pio:${freshEnv.name}`
          : `${workspace.id}:${currentSketchDir}`;

        const [savedFqbn, freshInstalledLibdeps] = await Promise.all([
          loadProjectBoardFqbn(freshPrefKey).catch(() => null),
          freshEnv
            ? readInstalledLibdepNames(
                workspace,
                freshPio.projectDir,
                freshPio.platformio.libdepsDir,
                freshEnv.name,
              )
            : Promise.resolve(new Set<string>()),
        ]);

        setInstalledLibdepNames(freshInstalledLibdeps);

        const freshLocalLibs = freshEnv
          ? collectLocalLibraryNames(
              tree,
              freshPio.projectDir,
              freshPio.platformio.libDir,
              freshEnv.libExtraDirs,
              freshEnv.localLibDeps,
            )
          : undefined;
        const freshAnalysis = freshEnv
          ? analyzePlatformIOEnvironment(freshEnv, {
              localLibraryNames: freshLocalLibs,
              installedLibdepNames: freshInstalledLibdeps,
            })
          : null;

        const inferredDefault =
          freshAnalysis?.boardMapping.family === "esp32" ||
          freshEnv?.platform?.toLowerCase().includes("espressif32")
            ? "esp32:esp32:esp32"
            : "arduino:avr:uno";

        const freshBoard =
          savedFqbn && savedFqbn.trim().length > 0
            ? { fqbn: savedFqbn.trim(), source: "saved-preference" as const }
            : resolveBoardFqbn({
                platformioFqbn: freshAnalysis?.boardMapping.fqbn ?? null,
                savedFqbn: null,
                usbInfo: liveUsbInfo,
                defaultFqbn: inferredDefault,
              });

        setBoardResolution(freshBoard);
        setResolvedBoardKey(`${freshPrefKey}:${nextRevision}`);

        const blockedReason = computePlatformIOBlockedReason(
          freshPio,
          freshEnv,
          freshAnalysis,
          freshBoard.source,
        );

        return {
          fqbn: freshBoard.fqbn,
          sketchPath: freshPio.projectDir,
          pioProject: freshPio,
          pioEnv: freshEnv,
          pioAnalysis: freshAnalysis,
          localLibraryNames: freshLocalLibs,
          installedLibdepNames: freshInstalledLibdeps,
          ...(freshEnv
            ? { pioCompileOptions: buildPlatformIOCompileOptionsFromEnv(freshPio, freshEnv) }
            : {}),
          blockedReason,
        };
      }

      const freshPrefKey = `${workspace.id}:${currentSketchDir}`;
      const savedFqbn = await loadProjectBoardFqbn(freshPrefKey).catch(() => null);
      const yamlCandidates =
        currentSketchDir === "/"
          ? ["/sketch.yaml"]
          : [`${currentSketchDir}/sketch.yaml`, "/sketch.yaml"];
      let sketchYamlText: string | null = null;
      for (const candidate of yamlCandidates) {
        try {
          sketchYamlText = await workspace.readFileText(candidate);
          break;
        } catch {
          // No sketch.yaml at this path.
        }
      }
      const inferredDefault = currentSketchDir.toLowerCase().includes("esp32")
        ? "esp32:esp32:esp32"
        : "arduino:avr:uno";
      const freshBoard = resolveBoardFqbn({
        sketchYamlText,
        savedFqbn,
        usbInfo: liveUsbInfo,
        defaultFqbn: inferredDefault,
      });

      setBoardResolution(freshBoard);
      setResolvedBoardKey(`${freshPrefKey}:${nextRevision}`);

      return {
        fqbn: freshBoard.fqbn,
        sketchPath: currentSketchDir,
        pioProject: null,
        pioEnv: null,
        pioAnalysis: null,
        blockedReason: null,
      };
    },
    [activePath, boardInfo?.usbInfo, selectedPioEnv, tree, workspace],
  );

  const executeBuild = useCallback(
    async (options?: {
      keepBusyOnSuccess?: boolean;
    }): Promise<{ ok: boolean; snapshot: BuildSnapshot | null }> => {
      const vm = runtimeRef.current?.vm;
      if (!vm) return { ok: false, snapshot: null };

      setBusyAction("build");
      setShowBottomPanel(true);
      setBottomTab("build");
      setLastBuildLog("");
      setLastBuildSummary(null);

      let ok = false;
      let snapshot: BuildSnapshot | null = null;
      try {
        const nextRevision = await handleSaveAllDirty();
        snapshot = await resolveFreshBuildSnapshot(nextRevision);
        if (snapshot.blockedReason) {
          appendBuildLog(`\n[embed-ide] Cannot build: ${snapshot.blockedReason}\n`);
          setLastBuildSummary({ ok: false, durationMs: 0 });
          return { ok: false, snapshot };
        }

        const buildBaseRemap = (
          snap: BuildSnapshot,
          opts: PlatformIOCompileOptions,
        ): CompilerProblemRemapOptions | undefined => {
          if (!snap.pioProject) return undefined;
          return {
            stageDir: stageDirForPlatformIO(workspace.id, snap.fqbn, opts.envName),
            projectDir: snap.pioProject.projectDir,
            srcDir: snap.pioProject.platformio.srcDir,
            includeDir: snap.pioProject.platformio.includeDir,
            libDir: snap.pioProject.platformio.libDir,
            libdepsDir: snap.pioProject.platformio.libdepsDir,
            envName: opts.envName,
            libExtraDirs: opts.libExtraDirs,
            localLibDeps: opts.localLibDeps,
          };
        };

        if (snapshot.pioProject && snapshot.pioCompileOptions && snapshot.pioEnv) {
          let cachedLibDirs: string[] = [];
          if (snapshot.pioEnv.libDeps.length > 0) {
            const resolvedLibs = await ensurePlatformIOLibDeps(vm, {
              libDeps: snapshot.pioEnv.libDeps,
              boardFamily: snapshot.pioAnalysis?.boardMapping.family ?? null,
              localLibraryNames: snapshot.localLibraryNames,
              installedLibdepNames: snapshot.installedLibdepNames,
              localLibDeps: snapshot.pioEnv.localLibDeps,
              onLog: appendBuildLog,
            });
            cachedLibDirs = resolvedLibs.cachedLibDirs;
            if (resolvedLibs.unresolvedDeps.length > 0) {
              appendBuildLog(
                `[embed-ide] Note: Could not auto-resolve external lib_deps (${resolvedLibs.unresolvedDeps.join(", ")}). Vendor under lib/ or install into ${snapshot.pioProject.platformio.libdepsDir}/${snapshot.pioEnv.name}/.\n`,
              );
            }
          }

          const compileOptionsWithLibs: PlatformIOCompileOptions = {
            ...snapshot.pioCompileOptions,
            ...(cachedLibDirs.length > 0 ? { cachedLibDirs } : {}),
          };
          snapshot = { ...snapshot, pioCompileOptions: compileOptionsWithLibs };

          setLastBuildRemap(buildBaseRemap(snapshot, compileOptionsWithLibs));
          appendBuildLog(
            `\n=== Building PlatformIO [env:${compileOptionsWithLibs.envName}] (${snapshot.fqbn}) ===\n`,
          );
        } else {
          setLastBuildRemap(undefined);
          appendBuildLog(`\n=== Building ${snapshot.sketchPath} (${snapshot.fqbn}) ===\n`);
        }

        let latestOutput = "";
        const outcome = await toolchainRef.current.compile(vm, {
          projectKey: workspace.id,
          sketchPath: snapshot.sketchPath,
          fqbn: snapshot.fqbn,
          cpus: runtimeState.cpus,
          platformio: snapshot.pioCompileOptions,
          onLog: (chunk) => {
            latestOutput += chunk;
            setLastBuildLog(latestOutput);
            appendBuildLog(chunk);
          },
        });

        const baseRemap =
          snapshot.pioCompileOptions ? buildBaseRemap(snapshot, snapshot.pioCompileOptions) : undefined;
        if (outcome.stagedFileMap || outcome.hasRealSketchIno !== undefined) {
          setLastBuildRemap({
            ...baseRemap,
            hasRealSketchIno: outcome.hasRealSketchIno,
            stagedFileMap: outcome.stagedFileMap,
          });
        }

        ok = outcome.exitCode === 0;
        setLastBuildSummary({
          ok,
          durationMs: outcome.durationMs,
        });
        appendBuildLog(
          `\n[embed-ide] Build ${ok ? "SUCCEEDED" : `FAILED (exit ${outcome.exitCode})`} in ${(outcome.durationMs / 1000).toFixed(1)}s\n`,
        );
        return { ok, snapshot };
      } catch (error) {
        appendBuildLog(`\n[embed-ide] Cannot build: ${error instanceof Error ? error.message : String(error)}\n`);
        setLastBuildSummary({ ok: false, durationMs: 0 });
        return { ok: false, snapshot };
      } finally {
        if (!(ok && options?.keepBusyOnSuccess)) {
          setBusyAction(null);
        }
      }
    },
    [
      appendBuildLog,
      handleSaveAllDirty,
      resolveFreshBuildSnapshot,
      runtimeState.cpus,
      workspace.id,
    ],
  );

  const handleBuild = useCallback(async (): Promise<boolean> => {
    if (buildBlockedReason) {
      setShowBottomPanel(true);
      setBottomTab("build");
      appendBuildLog(`\n[embed-ide] Cannot build: ${buildBlockedReason}\n`);
      setLastBuildSummary({ ok: false, durationMs: 0 });
      return false;
    }
    const result = await executeBuild();
    return result.ok;
  }, [appendBuildLog, buildBlockedReason, executeBuild]);

  const handleBuildAndFlash = async () => {
    const vm = runtimeRef.current?.vm;
    if (!vm) return;
    if (buildBlockedReason) {
      setShowBottomPanel(true);
      setBottomTab("build");
      appendBuildLog(`\n[embed-ide] Cannot flash: ${buildBlockedReason}\n`);
      return;
    }
    const pm = await ensurePortManager();

    if (!pm.board) {
      try {
        if (caps?.canUseWebSerial) {
          await pm.requestAndConnectPort();
        } else if (caps?.canUseWebUsb) {
          await pm.requestAndConnectUsbDevice();
        } else {
          await pm.requestAndConnectPort();
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setStatusNotice(err instanceof Error ? err.message : String(err));
        return;
      }
    }

    const targetBoard = pm.board;
    if (!targetBoard) return;
    const expectedConnectionId = targetBoard.connectionId;

    const buildResult = await executeBuild({ keepBusyOnSuccess: true });
    if (!buildResult.ok || !buildResult.snapshot) return;

    setBusyAction("flash");
    setShowBottomPanel(true);
    setBottomTab("build");
    try {
      if (!pm.board || pm.board.connectionId !== expectedConnectionId) {
        appendBuildLog(
          "\n[embed-ide] Flash aborted: connected board changed or disconnected during build.\n",
        );
        return;
      }

      const snap = buildResult.snapshot;
      await pm.withExclusivePort(
        async (portPath) => {
          appendBuildLog(`\n=== Flashing ${snap.fqbn} over ${portPath} ===\n`);
          const outcome = await toolchainRef.current.upload(vm, {
            projectKey: workspace.id,
            sketchPath: snap.sketchPath,
            fqbn: snap.fqbn,
            port: portPath,
            platformio: snap.pioCompileOptions,
            onLog: appendBuildLog,
          });
          appendBuildLog(
            `\n[embed-ide] Flash ${outcome.exitCode === 0 ? "SUCCEEDED" : `FAILED (exit ${outcome.exitCode})`} in ${(outcome.durationMs / 1000).toFixed(1)}s\n`,
          );
        },
        { expectedConnectionId },
      );
    } catch (err) {
      appendBuildLog(
        `\n[embed-ide] Flash failed: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleMonitor = async () => {
    const pm = await ensurePortManager();
    setShowBottomPanel(true);
    setBottomTab("serial");
    try {
      if (pm.isMonitorActive) {
        await pm.stopMonitor();
      } else {
        await pm.startMonitor(baudRate);
      }
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleChangeBaudRate = async (nextBaud: number) => {
    setBaudRate(nextBaud);
    const pm = portManagerRef.current;
    if (pm?.isMonitorActive) {
      try {
        await pm.startMonitor(nextBaud);
      } catch (err) {
        setStatusNotice(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const handleSearchWorkspace = useCallback(
    async (query: string): Promise<WorkspaceSearchHit[]> => {
      const needle = query.toLowerCase();
      const hits: WorkspaceSearchHit[] = [];
      let scanned = 0;
      for (const filePath of allFilePaths) {
        if (hasBinarySearchExtension(filePath)) continue;
        if (scanned >= MAX_SEARCH_FILES) break;
        scanned += 1;
        try {
          const text = await workspace.readFileText(filePath);
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length; i += 1) {
            if (lines[i]!.toLowerCase().includes(needle)) {
              hits.push({ path: filePath, line: i + 1, text: lines[i]! });
              if (hits.length >= 50) return hits;
            }
          }
        } catch {
          // Skip binary, oversized, or unreadable files.
        }
      }
      return hits;
    },
    [allFilePaths, workspace],
  );

  const handleSelectProblem = useCallback(
    (problem: CompilerProblem) => {
      if (allFilePaths.includes(problem.file)) {
        void openFile(problem.file);
      } else {
        setStatusNotice(`Outside workspace: ${problem.file}:${problem.line}`);
      }
    },
    [allFilePaths, openFile],
  );

  const isVmReady = runtimeState.status === "ready";
  const isBusy = busyAction !== null;

  // Global VS Code keyboard shortcuts.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape" && quickOpen) {
        e.preventDefault();
        setQuickOpen(false);
        return;
      }
      if (!mod) return;
      const lower = e.key.toLowerCase();
      if (lower === "b" && e.altKey) {
        e.preventDefault();
        setShowRightInspector((v) => !v);
      } else if (lower === "b" && e.shiftKey) {
        e.preventDefault();
        if (isVmReady && !isBusy && !buildBlockedReason) void handleBuild();
      } else if (lower === "b" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setShowPrimarySidebar((v) => !v);
      } else if (lower === "j" && !e.shiftKey) {
        e.preventDefault();
        setShowBottomPanel((v) => !v);
      } else if (lower === "p" && !e.shiftKey) {
        e.preventDefault();
        setQuickQuery("");
        setQuickOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [buildBlockedReason, handleBuild, isBusy, isVmReady, quickOpen]);

  const activeFileName = activePath ? activePath.split("/").pop() ?? activePath : "No file";

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#181818] text-[#cccccc]">
      {/* 35px VS Code Dark Modern Title Bar */}
      <header className="grid h-[35px] shrink-0 grid-cols-[1fr_minmax(220px,440px)_1fr] items-center gap-2 border-b border-[#2b2b2b] bg-[#181818] px-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="flex items-center gap-1.5 pr-1 text-xs font-semibold text-white">
            <ChipIcon size={15} className="text-[#3794ff]" />
            <span>embed-ide</span>
          </span>

          <button
            type="button"
            onClick={() => void handleOpenLocalFolder()}
            className="inline-flex h-6 items-center gap-1 rounded px-2 text-xs text-[#cccccc] hover:bg-[#2a2d2e] hover:text-white"
            title={
              caps?.hasDirectoryPicker
                ? "Mount a local project folder (live disk sync)"
                : "Import a project folder from your computer"
            }
          >
            <FolderOpenIcon size={13} />
            <span>Open Folder</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-6 items-center gap-1 rounded px-2 text-xs text-[#cccccc] hover:bg-[#2a2d2e] hover:text-white"
            title="Import one or more files from your computer into the workspace"
          >
            <UploadIcon size={13} />
            <span className="hidden sm:inline">Open File</span>
          </button>

          {workspace.isLocal && typeof window.showOpenFilePicker === "function" && (
            <button
              type="button"
              onClick={() => void handleLinkPlatformIOConfig()}
              className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded px-2 text-xs text-[#cccccc] hover:bg-[#2a2d2e] hover:text-white"
            >
              Link platformio.ini
            </button>
          )}

          {recentRecord && !workspace.isLocal && !needsLocalReconnect && (
            <button
              type="button"
              onClick={() => void handleReconnectRecent()}
              className="h-6 truncate rounded border border-[#0078d4]/40 bg-[#0078d4]/15 px-2 text-xs text-[#6cb6ff] hover:bg-[#0078d4]/25"
            >
              Reconnect {recentRecord.name}
            </button>
          )}

          {(workspace.isLocal || workspace.id.startsWith("imported:")) && (
            <button
              type="button"
              onClick={() => void handleSwitchToStarter()}
              className="h-6 rounded border border-[#3c3c3c] bg-[#222222] px-2 text-xs text-[#cccccc] hover:bg-[#2a2d2e]"
            >
              Starter
            </button>
          )}
        </div>

        {/* Centered Command Center */}
        <button
          type="button"
          onClick={() => {
            setQuickQuery("");
            setQuickOpen(true);
          }}
          className="flex h-6 w-full items-center justify-center gap-2 rounded-md border border-[#3c3c3c] bg-[#222222] px-3 text-xs text-[#8b949e] hover:border-[#0078d4] hover:bg-[#272727] hover:text-[#cccccc]"
          title="Quick Open File (Ctrl/⌘+P)"
        >
          <SearchIcon size={12} />
          <span className="truncate">
            {workspace.label} — <strong className="font-medium text-[#cccccc]">{activeFileName}</strong>
          </span>
          <kbd className="rounded border border-[#3c3c3c] px-1 font-mono text-[10px] text-[#8b949e]">
            ⌘P
          </kbd>
        </button>

        {/* Right VM Telemetry + Layout Toggles */}
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="flex h-6 items-center gap-1.5 rounded border border-[#2b2b2b] bg-[#222526] px-2 text-[11px] text-[#cccccc] transition hover:border-[#0078d4] hover:bg-[#2a2d2e] hover:text-white"
            title="Configure unkernel VM settings (CPUs, Memory, JIT)"
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                runtimeState.status === "ready"
                  ? "bg-[#3fb950]"
                  : runtimeState.status === "error"
                    ? "bg-rose-500"
                    : "animate-pulse bg-amber-400"
              }`}
            />
            <span className="truncate">
              {runtimeState.status === "ready"
                ? `Debian ${runtimeState.cpus}x · ${formatMemoryMiB(runtimeState.memoryMiB)}`
                : runtimeState.stageLabel}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowPrimarySidebar((v) => !v)}
            className={`grid h-6 w-6 place-items-center rounded transition ${
              showPrimarySidebar
                ? "bg-[#2a2d2e] text-white"
                : "text-[#8b949e] hover:bg-[#2a2d2e] hover:text-white"
            }`}
            title="Toggle Primary Sidebar (Ctrl/⌘+B)"
          >
            <SidebarLeftIcon size={15} />
          </button>

          <button
            type="button"
            onClick={() => setShowBottomPanel((v) => !v)}
            className={`grid h-6 w-6 place-items-center rounded transition ${
              showBottomPanel
                ? "bg-[#2a2d2e] text-white"
                : "text-[#8b949e] hover:bg-[#2a2d2e] hover:text-white"
            }`}
            title="Toggle Bottom Panel (Ctrl/⌘+J)"
          >
            <PanelBottomIcon size={15} />
          </button>

          <button
            type="button"
            onClick={() => setShowRightInspector((v) => !v)}
            className={`grid h-6 w-6 place-items-center rounded transition ${
              showRightInspector
                ? "bg-[#2a2d2e] text-white"
                : "text-[#8b949e] hover:bg-[#2a2d2e] hover:text-white"
            }`}
            title="Toggle Hardware Inspector (Ctrl/⌘+Alt+B)"
          >
            <SidebarRightIcon size={15} />
          </button>
        </div>
      </header>

      {needsLocalReconnect && recentRecord && !workspace.isLocal && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#0078d4]/30 bg-[#0d2844] px-3 py-1.5 text-xs text-[#d0e7ff]">
          <span>
            Local folder <strong className="font-semibold text-white">{recentRecord.name}</strong>{" "}
            needs permission to remount after refresh.
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void handleReconnectRecent()}
              className="rounded bg-[#0078d4] px-2.5 py-0.5 font-medium text-white hover:bg-[#1c8ae6]"
            >
              Reconnect {recentRecord.name}
            </button>
            <button
              type="button"
              onClick={() => void handleSwitchToStarter()}
              className="rounded border border-[#3c3c3c] bg-[#222222] px-2 py-0.5 text-[#cccccc] hover:bg-[#2a2d2e]"
            >
              Use Starter
            </button>
          </div>
        </div>
      )}

      {caps && (!caps.support.ok || !caps.canFlashHardware || caps.serialBlockedReason) && (
        <div className="shrink-0 border-b border-amber-500/25 bg-[#2b2416] px-3 py-1 text-[11.5px] text-amber-200">
          {!caps.support.ok ? (
            <span>
              Unsupported browser for unkernel Wasm JSPI ({caps.support.problems.join(", ")}). Use
              Chrome/Edge 137+, Firefox 153+, or Safari 27+.
            </span>
          ) : caps.canUseWebUsb && caps.serialBlockedReason ? (
            <span>
              Edit, compile &amp; Direct USB (WebUSB) active. Web Serial disabled ({caps.serialBlockedReason}). Use Direct USB for CH340/CP210x/FTDI/PL2303 boards.
            </span>
          ) : (
            <span>
              Edit &amp; compile active. USB flashing disabled (
              {caps.serialBlockedReason ?? caps.usbBlockedReason ?? "unsupported browser"}). Use
              desktop Chromium over HTTPS or localhost for USB flashing.
            </span>
          )}
        </div>
      )}

      {statusNotice && (
        <div className="flex shrink-0 items-center justify-between border-b border-[#2b2b2b] bg-[#222222] px-3 py-1 text-xs text-[#cccccc]">
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-[#8b949e] hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Middle Dual-Sidebar Workbench */}
      <div className="flex min-h-0 flex-1">
        {/* 48px VS Code Activity Bar */}
        <nav
          aria-label="Activity Bar"
          className="flex w-[48px] shrink-0 flex-col items-center justify-between border-r border-[#2b2b2b] bg-[#181818] py-1"
        >
          <div className="flex w-full flex-col">
            <button
              type="button"
              onClick={() => {
                if (showPrimarySidebar && sidebarMode === "explorer") {
                  setShowPrimarySidebar(false);
                } else {
                  setSidebarMode("explorer");
                  setShowPrimarySidebar(true);
                }
              }}
              className={`relative grid h-[46px] w-[48px] place-items-center transition ${
                showPrimarySidebar && sidebarMode === "explorer"
                  ? "text-white before:absolute before:top-1.5 before:bottom-1.5 before:left-0 before:w-[2px] before:bg-[#0078d4]"
                  : "text-[#7d8590] hover:text-white"
              }`}
              title="Explorer"
            >
              <FilesIcon size={20} />
            </button>

            <button
              type="button"
              onClick={() => {
                if (showPrimarySidebar && sidebarMode === "search") {
                  setShowPrimarySidebar(false);
                } else {
                  setSidebarMode("search");
                  setShowPrimarySidebar(true);
                }
              }}
              className={`relative grid h-[46px] w-[48px] place-items-center transition ${
                showPrimarySidebar && sidebarMode === "search"
                  ? "text-white before:absolute before:top-1.5 before:bottom-1.5 before:left-0 before:w-[2px] before:bg-[#0078d4]"
                  : "text-[#7d8590] hover:text-white"
              }`}
              title="Search Workspace"
            >
              <SearchIcon size={19} />
            </button>

            <button
              type="button"
              onClick={() => setShowRightInspector((v) => !v)}
              className={`relative grid h-[46px] w-[48px] place-items-center transition ${
                showRightInspector ? "text-white" : "text-[#7d8590] hover:text-white"
              }`}
              title="Toggle Hardware Inspector (Right Sidebar)"
            >
              <ChipIcon size={20} />
              {boardInfo && (
                <span className="absolute right-1.5 bottom-1.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-[#0078d4] px-1 text-[9px] font-bold text-white">
                  1
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setShowBottomPanel(true);
                setBottomTab("serial");
              }}
              className={`relative grid h-[46px] w-[48px] place-items-center transition ${
                showBottomPanel && bottomTab === "serial"
                  ? "text-white"
                  : "text-[#7d8590] hover:text-white"
              }`}
              title="Open Serial Monitor"
            >
              <PlugIcon size={20} />
              {monitorActive && (
                <span className="absolute top-2.5 right-2.5 h-2 w-2 rounded-full bg-[#3fb950]" />
              )}
            </button>
          </div>

          <div className="flex w-full flex-col">
            <button
              type="button"
              onClick={() => {
                setShowBottomPanel(true);
                setBottomTab("shell");
              }}
              className={`grid h-[46px] w-[48px] place-items-center transition ${
                showBottomPanel && bottomTab === "shell"
                  ? "text-white"
                  : "text-[#7d8590] hover:text-white"
              }`}
              title="Open Linux Shell"
            >
              <TerminalIcon size={20} />
            </button>
          </div>
        </nav>

        {/* Left Primary Sidebar */}
        {showPrimarySidebar && (
          <FileTreePane
            mode={sidebarMode}
            workspaceId={workspace.id}
            workspaceKind={
              workspace.isLocal
                ? "local"
                : workspace.id.startsWith("imported:")
                  ? "imported"
                  : "starter"
            }
            workspaceLabel={workspace.label}
            entries={tree}
            openTabs={tabs}
            activePath={activePath}
            hasDirectoryPicker={Boolean(caps?.hasDirectoryPicker)}
            onOpenFolder={() => void handleOpenLocalFolder()}
            onImportFilesClick={() => fileInputRef.current?.click()}
            onDropFiles={(files) => void handleImportFiles(files)}
            onSelectFile={(p) => void openFile(p)}
            onCloseTab={closeTab}
            onCreateFile={async (newPath) => {
              await workspace.createFile(newPath, "");
              await refreshTreeAndOpenTabs(workspace, [newPath]);
              await openFile(newPath);
            }}
            onRefresh={() => void refreshTreeAndOpenTabs(workspace)}
            onSearchWorkspace={handleSearchWorkspace}
          />
        )}

        {/* Center Editor + Resizable Bottom Drawer */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">
            <MonacoEditorPane
              tabs={tabs}
              activePath={activePath}
              workspaceLabel={workspace.label}
              onSelectTab={setActivePath}
              onCloseTab={closeTab}
              onChangeContent={(filePath, value) => {
                setTabs((prev) =>
                  prev.map((t) => (t.path === filePath ? { ...t, content: value } : t)),
                );
              }}
              onSaveFile={(filePath) => void handleSaveFile(filePath)}
              onResolveConflict={(filePath, action) => void handleResolveConflict(filePath, action)}
              onCursorChange={setCursorPos}
              canBuild={isVmReady && !buildBlockedReason}
              canFlash={isVmReady && Boolean(caps?.canFlashHardware) && !buildBlockedReason}
              busyAction={busyAction}
              onBuild={() => void handleBuild()}
              onBuildAndFlash={() => void handleBuildAndFlash()}
              onDownloadFile={
                !workspace.isLocal
                  ? (tab) => downloadTextFile(tab.name, tab.content)
                  : undefined
              }
            />
          </div>

          {showBottomPanel && (
            <BottomDrawer
              activeTab={bottomTab}
              onSelectTab={setBottomTab}
              onClosePanel={() => setShowBottomPanel(false)}
              buildLogs={buildLogs}
              onClearBuildLogs={() => {
                setBuildLogs("");
                setLastBuildLog("");
              }}
              serialLogs={serialLogs}
              serialMonitorActive={monitorActive}
              serialBaudRate={baudRate}
              boardConnected={boardInfo !== null}
              boardPortPath={boardInfo?.portPath ?? null}
              onChangeBaudRate={(b) => void handleChangeBaudRate(b)}
              onToggleMonitor={() => void handleToggleMonitor()}
              onSendSerial={(text) =>
                ensurePortManager().then((pm) => pm.sendMonitorInput(text))
              }
              onClearSerialLogs={() => setSerialLogs("")}
              shellLogs={shellLogs}
              shellReady={shellPtyRef.current !== null && isVmReady}
              onSendShellCommand={(cmd) => {
                shellPtyRef.current?.write(`${cmd}\n`);
              }}
              onClearShellLogs={() => setShellLogs("")}
              problems={problems}
              onSelectProblem={handleSelectProblem}
            />
          )}
        </div>

        {/* Right Secondary Sidebar: Hardware Inspector */}
        {showRightInspector && (
          <HardwareInspectorPane
            onClose={() => setShowRightInspector(false)}
            sketchDir={sketchDir}
            boardResolution={boardResolution}
            onChangeBoard={(fqbn) => void handleChangeBoard(fqbn)}
            onSaveSketchYaml={() => void handleSaveSketchYaml()}
            caps={caps}
            boardInfo={boardInfo}
            onConnectBoard={() => void handleConnectBoard()}
            onConnectUsb={() => void handleConnectUsb()}
            onOpenSerialMonitor={() => {
              setShowBottomPanel(true);
              setBottomTab("serial");
            }}
            isVmReady={isVmReady}
            isConnectingBoard={isConnectingBoard}
            busyAction={busyAction}
            onBuild={() => void handleBuild()}
            onBuildAndFlash={() => void handleBuildAndFlash()}
            memoryUsage={memoryUsage}
            lastBuildSummary={lastBuildSummary}
            runtimeState={runtimeState}
            onOpenShell={() => {
              setShowBottomPanel(true);
              setBottomTab("shell");
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            platformio={
              pioProject
                ? {
                    project: pioProject,
                    activeEnv: activePioEnv,
                    analysis: activePioAnalysis,
                    onSelectEnv: setSelectedPioEnv,
                    ...(boardResolution.source === "saved-preference"
                      ? { onResetBoardToPlatformIO: () => void handleResetBoardToPlatformIO() }
                      : {}),
                  }
                : null
            }
            buildBlockedReason={buildBlockedReason}
          />
        )}
      </div>

      {/* 22px VS Code Status Bar */}
      <footer className="flex h-[22px] shrink-0 items-center justify-between border-t border-[#2b2b2b] bg-[#181818] pr-2 text-[11px] text-[#cccccc]">
        <div className="flex h-full items-center">
          <button
            type="button"
            onClick={() => {
              setShowBottomPanel(true);
              setBottomTab("shell");
            }}
            className="flex h-full items-center gap-1.5 bg-[#0078d4] px-2.5 font-medium text-white hover:bg-[#1c8ae6]"
            title={runtimeState.errorMessage ?? runtimeState.stageLabel}
          >
            <RemoteIcon size={12} />
            <span>
              {runtimeState.status === "ready"
                ? `unkernel arm64 (${runtimeState.cpus}x)`
                : runtimeState.stageLabel}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSidebarMode("explorer");
              setShowPrimarySidebar(true);
            }}
            className="flex h-full items-center px-2 hover:bg-[#2a2d2e]"
            title={
              pioProject && activePioEnv
                ? `Active PlatformIO environment (${pioProject.configPath})`
                : "Active sketch directory"
            }
          >
            ⑂ {pioProject && activePioEnv ? `env:${activePioEnv.name}` : sketchDir}
          </button>

          <button
            type="button"
            onClick={() => {
              setShowBottomPanel(true);
              setBottomTab("problems");
            }}
            className="flex h-full items-center gap-2 px-2 hover:bg-[#2a2d2e]"
            title="Show Compiler Problems"
          >
            <span className="inline-flex items-center gap-1">
              <ErrorCircleIcon size={12} className={errorCount > 0 ? "text-rose-400" : ""} />
              <span>{errorCount}</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <WarningIcon size={12} className={warningCount > 0 ? "text-amber-400" : ""} />
              <span>{warningCount}</span>
            </span>
          </button>

          {lastBuildSummary && (
            <button
              type="button"
              onClick={() => {
                setShowBottomPanel(true);
                setBottomTab("build");
              }}
              className={`hidden h-full items-center px-2 hover:bg-[#2a2d2e] sm:flex ${
                lastBuildSummary.ok ? "text-[#4ec9b0]" : "text-rose-400"
              }`}
            >
              {lastBuildSummary.ok ? "✓ Built" : "✗ Failed"}{" "}
              {(lastBuildSummary.durationMs / 1000).toFixed(1)}s
            </button>
          )}
        </div>

        <div className="flex h-full items-center">
          <button
            type="button"
            onClick={() => setShowRightInspector((v) => !v)}
            className="flex h-full items-center px-2 hover:bg-[#2a2d2e]"
            title="Toggle Hardware Inspector"
          >
            {"{ }"} {boardResolution.fqbn}
          </button>

          <button
            type="button"
            disabled={!caps?.canFlashHardware || busyAction !== null || isConnectingBoard}
            onClick={() =>
              void (!boardInfo && !caps?.canUseWebSerial && caps?.canUseWebUsb
                ? handleConnectUsb()
                : handleConnectBoard())
            }
            className="hidden h-full items-center px-2 hover:bg-[#2a2d2e] disabled:opacity-40 md:flex"
            title="Connect or disconnect board (Web Serial / Direct USB)"
          >
            {boardInfo ? `USB: ${boardInfo.portPath}` : "USB: Connect"}
          </button>

          <span className="hidden px-2 md:inline">
            Ln {cursorPos.line}, Col {cursorPos.column}
          </span>
          <span className="hidden px-2 lg:inline">Spaces: 2</span>
          <span className="hidden px-2 lg:inline">UTF-8</span>
          <span className="px-2">{detectLanguageLabel(activePath)}</span>
        </div>
      </footer>

      {/* Quick Open Overlay (Ctrl/⌘+P) */}
      {quickOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-14"
          onClick={() => setQuickOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-md border border-[#3c3c3c] bg-[#202020] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-[#2b2b2b] px-3 py-2">
              <SearchIcon size={14} className="text-[#8b949e]" />
              <input
                autoFocus
                type="text"
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && quickMatches[0]) {
                    void openFile(quickMatches[0]);
                    setQuickOpen(false);
                  } else if (e.key === "Escape") {
                    setQuickOpen(false);
                  }
                }}
                placeholder="Go to file by name..."
                className="flex-1 bg-transparent text-xs text-white outline-none"
              />
              <button
                type="button"
                onClick={() => setQuickOpen(false)}
                className="rounded p-0.5 text-[#8b949e] hover:text-white"
              >
                <CloseIcon size={13} />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto py-1">
              {quickMatches.length === 0 ? (
                <div className="px-3 py-2 text-xs text-[#8b949e]">No matching files</div>
              ) : (
                <>
                  {quickMatches.slice(0, MAX_QUICK_OPEN_RESULTS).map((p) => {
                    const name = p.split("/").pop() ?? p;
                    const badge = fileExtensionBadge(name);
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => {
                          void openFile(p);
                          setQuickOpen(false);
                        }}
                        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-[#04395e] hover:text-white"
                      >
                        <span className="flex items-center gap-2 truncate">
                          <span
                            className={`rounded px-1 py-0.5 font-mono text-[9px] font-bold leading-none ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          <span className="truncate font-medium">{name}</span>
                        </span>
                        <span className="truncate font-mono text-[11px] text-[#8b949e]">{p}</span>
                      </button>
                    );
                  })}
                  {quickMatches.length > MAX_QUICK_OPEN_RESULTS && (
                    <div className="border-t border-[#2b2b2b] px-3 py-1.5 text-[11px] text-[#8b949e]">
                      Showing first {MAX_QUICK_OPEN_RESULTS} of {quickMatches.length} matching files
                      — refine your query
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Hidden inputs for universal local folder & file import across all browsers */}
      <input
        ref={(el) => {
          folderInputRef.current = el;
          if (el) el.setAttribute("webkitdirectory", "");
        }}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = "";
          if (picked.length > 0) {
            void handleImportFolderFiles(picked);
          }
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = "";
          if (picked.length > 0) {
            void handleImportFiles(picked);
          }
        }}
      />

      <dialog
        ref={configDialogRef}
        aria-labelledby="platformio-config-title"
        onCancel={(event) => {
          event.preventDefault();
          dismissConfigPrompt();
        }}
        className="m-auto w-[min(26rem,calc(100%-2rem))] rounded-lg border border-[#3c3c3c] bg-[#252526] p-5 text-[#cccccc] shadow-xl backdrop:bg-black/60"
      >
        <h2 id="platformio-config-title" className="text-base font-semibold text-white">
          Link PlatformIO config
        </h2>
        <p className="mt-2 text-sm">
          The browser blocked the check for platformio.ini. If this is a PlatformIO project,
          select its original config file to keep working in the mounted folder.
        </p>
        {configPromptError && (
          <p role="alert" className="mt-3 text-sm text-[#f48771]">{configPromptError}</p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={dismissConfigPrompt} className="rounded px-3 py-1.5 text-sm hover:bg-[#3c3c3c]">
            Later
          </button>
          <button
            type="button"
            onClick={() => void handleLinkPlatformIOConfig()}
            className="rounded bg-[#0078d4] px-3 py-1.5 text-sm font-medium text-white hover:bg-[#026ec1]"
          >
            Select platformio.ini
          </button>
        </div>
      </dialog>

      <UnkernelSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        currentSettings={machineSettings}
        runtimeState={runtimeState}
        caps={caps}
        busy={isBusy || rebootingVm}
        onApplyAndReboot={(next) => void handleApplyMachineSettings(next)}
      />
    </div>
  );
}
