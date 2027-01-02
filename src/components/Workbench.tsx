import { DocumentConflict, DocumentSession } from "../editor/document-session.ts";
import {
  useSyncExternalStore,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { KernelHandle, Pty } from "unkernel/web";
import {
  downloadTextFile,
  indexImportedFolderFiles,
  readImportedSingleFiles,
} from "../fs/imported-files.ts";
import type { ImportedFsMutation } from "../fs/imported-folder-fs.ts";
import { createNewProjectFiles } from "../fs/new-project.ts";
import {
  createShareUrl,
  decodeShareProject,
  isShareableFilePath,
  parseShareHash,
  type SharedFile,
} from "../fs/share-link.ts";
import {
  createBlankSketchFiles,
  START_OPTIONS,
  shouldShowStartScreen,
  type StartOption,
} from "../fs/start-options.ts";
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
import { EXAMPLE_LIBRARIES, missingExampleLibraries } from "../fs/example-libraries.ts";
import { PreviewStarterWorkspace, STARTER_WORKSPACE_ID } from "../fs/starter-files.ts";
import type { IssueReportInput } from "../feedback/issue-report.ts";
import { normalizeBoardId, trackEvent, trackEventOnce } from "../telemetry/umami.ts";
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
  browserNoticeKind,
  detectClientCapabilities,
  flashBlockedReason,
} from "../browser/capabilities.ts";
import { describeWaitStatus, type WaitStatusData } from "../kernel/boot-progress.ts";
import { isBuildAbortError } from "../kernel/build-abort.ts";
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
  BOARD_PRESETS,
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
import { findMissingLibrary } from "../toolchain/library-suggestions.ts";
import { installArduinoLibrary, type LibrarySearchResult } from "../toolchain/library-manager.ts";
import { upsertPlatformIOLibrary } from "../toolchain/platformio-library-config.ts";
import { buildRp2040Rust, findCargoManifest, RP2040_ZERO_BOARD } from "../toolchain/rp2040-rust.ts";
import { detectLanguageLabel } from "../editor/languages.ts";
import { shellQuote } from "../lsp/paths.ts";
import { readBuiltHex } from "../simulator/build-hex.ts";
import { findPrebuiltExample } from "../simulator/prebuilt.ts";
import { usePrebuiltExample } from "../simulator/use-prebuilt-example.ts";
import { useSimulator } from "../simulator/use-simulator.ts";
import { useWorkspaceDiagram } from "../simulator/use-workspace-diagram.ts";
import { BottomDrawer, type BottomTab } from "./BottomDrawer.tsx";
import { BrowserNotice, UnsupportedBrowserPage } from "./BrowserNotice.tsx";
import { GitHubStarButton } from "./GitHubStarButton";
import { FileTreePane, type WorkspaceSearchHit } from "./FileTreePane.tsx";
import { Pin } from "./Pin.tsx";
import { PinCompanion, PinGuide, PinOffer, usePinGuide } from "./PinGuide.tsx";
import { HardwareInspectorPane } from "./HardwareInspectorPane.tsx";
import {
  CheckIcon,
  ChipIcon,
  CloseIcon,
  ErrorCircleIcon,
  fileExtensionBadge,
  FilesIcon,
  FolderOpenIcon,
  LibraryIcon,
  PanelBottomIcon,
  PlayIcon,
  PlugIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  ShareIcon,
  SidebarLeftIcon,
  SidebarRightIcon,
  UploadIcon,
  WarningIcon,
} from "./icons.tsx";
import { MonacoEditorPane, type EditorTab } from "./MonacoEditorPane.tsx";
import { SimulatorExamplesPage } from "./SimulatorExamplesPage.tsx";
import { SimulatorPane } from "./SimulatorPane.tsx";
import {
  MobileWorkbench,
  isNarrowScreen,
  useIsNarrow,
  type MobileTab,
} from "./MobileWorkbench.tsx";
import { LibraryManagerDialog, NewProjectDialog, SaveUf2Dialog } from "./ProjectDialogs.tsx";
import { ReportIssueDialog } from "./ReportIssueDialog.tsx";
import { StartScreen, type RecentProject } from "./StartScreen.tsx";
import { UnkernelSettingsModal } from "./UnkernelSettingsModal.tsx";
import { useElapsedMs, WaitStatus } from "./WaitStatus.tsx";
import {
  Badge,
  Button,
  cx,
  HeaderTabs,
  IconButton,
  Panel,
  ResizeSash,
  StatusDot,
} from "../ui/primitives.tsx";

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

function describeSharedProject(files: readonly SharedFile[]): {
  sketchPath: string | null;
  sketchDir: string;
  sketchName: string;
  hasDiagram: boolean;
} {
  const sketchFile = files
    .filter((file) => file.path.toLowerCase().endsWith(".ino"))
    .sort((a, b) => {
      const depthDiff = a.path.split("/").length - b.path.split("/").length;
      return depthDiff !== 0 ? depthDiff : a.path.localeCompare(b.path);
    })[0];
  const hasDiagram = files.some(
    (file) => (file.path.split("/").pop() ?? "").toLowerCase() === "diagram.json",
  );
  if (!sketchFile) {
    return { sketchPath: null, sketchDir: "/", sketchName: "Shared project", hasDiagram };
  }
  const sketchPath = `/${sketchFile.path}`;
  const slash = sketchPath.lastIndexOf("/");
  const sketchDir = slash <= 0 ? "/" : sketchPath.slice(0, slash);
  const fileName = sketchFile.path.split("/").pop() ?? sketchFile.path;
  const sketchName = fileName.replace(/\.ino$/i, "") || "Shared project";
  return { sketchPath, sketchDir, sketchName, hasDiagram };
}

function stripTerminalAnsi(text: string): string {
  // oxlint-disable-next-line no-control-regex -- strips ANSI escape sequences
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

async function installedLibraryDirs(workspace: EditableWorkspace): Promise<string[]> {
  const libraryRoot = (await workspace.listTree()).find((entry) => entry.path === "/libraries");
  return (
    libraryRoot?.children?.filter((entry) => entry.type === "dir").map((entry) => entry.name) ?? []
  );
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

/** The example Pin's tour runs on: it says "Looks like you want to blink an LED". */
const PIN_TOUR_OPTION_ID = "blink-avr";

export function Workbench() {
  const runtimeRef = useRef<EmbeddedKernelRuntime | null>(null);
  const toolchainRef = useRef(new ArduinoCliAdapter());
  const portManagerRef = useRef<DevicePortManager | null>(null);
  const portManagerPromiseRef = useRef<Promise<DevicePortManager> | null>(null);
  const portManagerUnsubsRef = useRef<Array<() => void>>([]);
  const shellPtyRef = useRef<Pty | null>(null);
  const workspaceMountQueue = useRef<Promise<void>>(Promise.resolve());
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const persistGenRef = useRef(0);
  const tabsHydratedForWorkspaceRef = useRef<string | null>(null);
  const initialHintRef = useRef<WorkspaceSessionHint | null | undefined>(undefined);
  if (initialHintRef.current === undefined) {
    initialHintRef.current = loadWorkspaceSessionHint();
  }
  const sharedBoardRef = useRef<{ workspaceId: string; fqbn: string } | null>(null);

  if (!runtimeRef.current) {
    runtimeRef.current = new EmbeddedKernelRuntime();
  }

  const [caps, setCaps] = useState<BrowserCapabilities | null>(null);
  const [clientCaps] = useState(detectClientCapabilities);
  const [showSimulatorExamples, setShowSimulatorExamples] = useState(false);
  const flashReason = flashBlockedReason(clientCaps);
  const canFlashHardware = Boolean(caps?.canFlashHardware) && !flashReason;
  const [runtimeState, setRuntimeState] = useState<KernelRuntimeState>(runtimeRef.current.state);
  const [mountedWorkspace, setMountedWorkspace] = useState<WorkspaceBackend | null>(null);
  const [machineSettings, setMachineSettings] = useState<Partial<MachineSettings> | null>(() =>
    loadMachineSettings(),
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reportContext, setReportContext] = useState<IssueReportInput | null>(null);
  const [rebootingVm, setRebootingVm] = useState(false);
  const vmBootStartedAtRef = useRef<number | null>(null);
  const vmBootStageRef = useRef("");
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

  // The VM keeps booting behind the start screen; opening any project leaves it.
  // Share links open straight into the shared project.
  const [showStart, setShowStart] = useState(
    () =>
      parseShareHash(window.location.hash) === null &&
      shouldShowStartScreen(initialHintRef.current ?? null),
  );
  // Example path whose tour starts once its board resolves (set by Pin's offer).
  const [pendingTour, setPendingTour] = useState<string | null>(null);
  // Lets the start screen offer "back to the examples" only after someone has used them.
  const [visitedWorkbench, setVisitedWorkbench] = useState(!showStart);
  useEffect(() => {
    if (!showStart) setVisitedWorkbench(true);
  }, [showStart]);
  const [recentRecord, setRecentRecord] = useState<SavedWorkspaceRecord | null>(null);
  const [tree, setTree] = useState<WorkspaceEntry[]>([]);
  const documents = useMemo(
    () => new DocumentSession(workspace, () => workspaceRef.current === workspace),
    [workspace],
  );
  const tabs = useSyncExternalStore(documents.subscribe, documents.snapshot);
  const previousDocuments = useRef(documents);
  // One-time note that edits to the in-memory examples are lost on reload.
  const [examplesNote, setExamplesNote] = useState<"off" | "on" | "dismissed">("off");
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
  const [primarySidebarWidth, setPrimarySidebarWidth] = useState(264);
  const [rightInspectorWidth, setRightInspectorWidth] = useState(320);
  const [rightTab, setRightTab] = useState<"hardware" | "simulator">("hardware");
  const bodyRef = useRef<HTMLDivElement>(null);
  const [bottomTab, setBottomTab] = useState<BottomTab>("build");
  const isNarrow = useIsNarrow();
  const [mobileTab, setMobileTab] = useState<MobileTab>("code");
  // On phones the build VM boots on the first Verify / Run instead of on load.
  const deferredBootRef = useRef<(() => void) | null>(null);
  const [vmDeferred, setVmDeferred] = useState(false);
  const [pendingMobileAction, setPendingMobileAction] = useState<"build" | "run" | null>(null);

  const [buildLogs, setBuildLogs] = useState("");
  const [lastBuildWorkspace, setLastBuildWorkspace] = useState<EditableWorkspace | null>(null);
  const [lastBuildLog, setLastBuildLog] = useState("");
  const [lastBuildRemap, setLastBuildRemap] = useState<CompilerProblemRemapOptions | undefined>(
    undefined,
  );
  // Result of the last upload (Rust: UF2 offered for saving), tagged with the target it went to. Reset by the next build.
  const [uploadResult, setUploadResult] = useState<{ ok: boolean; target: string } | null>(null);
  const pin = usePinGuide();
  const uploadTargetRef = useRef("");
  const rebootInFlightRef = useRef(false);
  const [lastBuildSummary, setLastBuildSummary] = useState<{
    ok: boolean;
    durationMs: number;
    target: string;
  } | null>(null);
  const [serialLogs, setSerialLogs] = useState("");
  const [shellLogs, setShellLogs] = useState("");
  const [busyAction, setBusyAction] = useState<"build" | "flash" | null>(null);
  const [buildStartedAt, setBuildStartedAt] = useState<number | null>(null);
  const [stoppingBuild, setStoppingBuild] = useState(false);
  const buildAbortControllerRef = useRef<AbortController | null>(null);
  const bootElapsedMs = useElapsedMs(
    runtimeState.status === "booting" ? runtimeState.stageStartedAt : null,
  );
  const buildElapsedMs = useElapsedMs(busyAction === "build" ? buildStartedAt : null);
  const [firmwareToSave, setFirmwareToSave] = useState<{ filename: string; blob: Blob } | null>(
    null,
  );
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [pendingShareOpen, setPendingShareOpen] = useState<{
    workspaceId: string;
    sketchPath: string | null;
    hasDiagram: boolean;
  } | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const shareResetTimerRef = useRef<number | null>(null);
  const [projectDialog, setProjectDialog] = useState<"new" | "libraries" | null>(null);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [cursorPos, setCursorPos] = useState({ line: 1, column: 1 });
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [pioProject, setPioProject] = useState<PlatformIOProject | null>(null);
  const [configPromptWorkspace, setConfigPromptWorkspace] = useState<EditableWorkspace | null>(
    null,
  );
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

  const sketchDir = useMemo(() => inferSketchDirectory(activePath, tree), [activePath, tree]);
  const activePioEnv = useMemo(() => {
    if (!pioProject) return null;
    if (selectedPioEnv) {
      const matched = pioProject.environments.find((env) => env.name === selectedPioEnv);
      if (matched) return matched;
    }
    if (pioProject.defaultEnvName) {
      const fallback = pioProject.environments.find(
        (env) => env.name === pioProject.defaultEnvName,
      );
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
  const cppProject = useMemo(() => {
    const includeDirs: string[] = [];
    const libraryRoots: string[] = [];
    const add = (list: string[], path: string | null | undefined) => {
      if (!path || list.includes(path)) return;
      list.push(path);
    };
    if (pioProject) {
      const projectDir = pioProject.projectDir;
      add(includeDirs, resolveWorkspaceContainedPath(projectDir, pioProject.platformio.includeDir));
      add(includeDirs, resolveWorkspaceContainedPath(projectDir, pioProject.platformio.srcDir));
      add(libraryRoots, resolveWorkspaceContainedPath(projectDir, pioProject.platformio.libDir));
      add(libraryRoots, projectDir === "/" ? "/libraries" : `${projectDir}/libraries`);
      if (activePioEnv) {
        for (const extra of activePioEnv.libExtraDirs) {
          add(libraryRoots, resolveWorkspaceContainedPath(projectDir, extra));
        }
        for (const dep of activePioEnv.localLibDeps) {
          add(libraryRoots, resolveWorkspaceContainedPath(projectDir, dep.path));
        }
        const libdepsRoot = resolveWorkspaceContainedPath(
          projectDir,
          pioProject.platformio.libdepsDir,
        );
        if (libdepsRoot) {
          add(
            libraryRoots,
            libdepsRoot === "/" ? `/${activePioEnv.name}` : `${libdepsRoot}/${activePioEnv.name}`,
          );
        }
      }
    }
    if (sketchDir) {
      add(includeDirs, sketchDir);
      add(libraryRoots, sketchDir === "/" ? "/libraries" : `${sketchDir}/libraries`);
    }
    return {
      cacheKey: `${workspace.id}:${pioProject?.projectDir ?? sketchDir}:${activePioEnv?.name ?? ""}`,
      includeDirs,
      libraryRoots,
    };
  }, [workspace.id, pioProject, activePioEnv, sketchDir]);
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
  const allFilePaths = useMemo(() => flattenFiles(tree), [tree]);
  const cargoManifest = pioProject ? null : findCargoManifest(activePath, allFilePaths);
  const currentVm = runtimeRef.current?.vm;
  const targetPath = cargoManifest ?? pioProject?.projectDir ?? sketchDir;
  const identity = useMemo(
    () => ({
      workspace,
      vm: currentVm,
      path: targetPath,
      env: activePioEnv?.name,
      fqbn: boardResolution.fqbn,
    }),
    [workspace, currentVm, targetPath, activePioEnv?.name, boardResolution.fqbn],
  );
  const simulationIdentityRef = useRef(identity);
  simulationIdentityRef.current = identity;
  const [lastBuild, setLastBuildArtifact] = useState<{
    identity: typeof identity;
    hex: string;
  } | null>(null);
  const simulatableBuild = lastBuild?.identity === identity ? lastBuild : null;
  const prebuiltProgram = usePrebuiltExample({
    workspace,
    paths: allFilePaths,
    tabs,
    sketchDir,
    fqbn: boardResolution.fqbn,
  });
  // The simulator runs without the VM, so a program survives the VM starting and the examples
  // workspace being replaced by its mountable version.
  const simulatedWorkspace = workspace.id === STARTER_WORKSPACE_ID ? workspace.id : workspace;
  const simulator = useSimulator(
    (text) => setSerialLogs((prev) => `${prev}${text}`),
    (name) => {
      if (!isNarrow) pin.complete();
      setSerialLogs(
        (prev) => `${prev}${prev && !prev.endsWith("\n") ? "\n" : ""}--- Simulator: ${name} ---\n`,
      );
      setShowBottomPanel(true);
      setBottomTab("serial");
    },
  );
  useEffect(() => {
    setLastBuildArtifact(null);
  }, [identity]);
  useEffect(() => {
    simulator.unload();
  }, [simulatedWorkspace, targetPath, activePioEnv?.name, boardResolution.fqbn, simulator.unload]);
  const rightTabs = (
    <HeaderTabs
      tabs={
        [
          ["hardware", "Hardware"],
          [
            "simulator",
            "Simulator",
            <Badge tone="warn" title="Still in development: expect missing parts and bugs.">
              Alpha
            </Badge>,
          ],
        ] as const
      }
      value={rightTab}
      onChange={setRightTab}
    />
  );
  const simulatorDiagram = useWorkspaceDiagram(
    documents,
    allFilePaths,
    sketchDir,
    simulator.loaded ||
      (isNarrow ? mobileTab === "simulator" : showRightInspector && rightTab === "simulator"),
    simulatableBuild,
    (path) => void refreshTreeAndOpenTabs(workspace, [path]),
  );
  // Identifies what an upload goes to, so a result is only shown for the same target.
  const uploadTarget = [
    workspace.id,
    cargoManifest ?? sketchDir,
    boardResolution.fqbn,
    activePioEnv?.name ?? "",
  ].join("|");
  uploadTargetRef.current = uploadTarget;
  const uploadState =
    uploadResult && uploadResult.target === uploadTarget
      ? uploadResult.ok
        ? "ok"
        : "failed"
      : null;
  const buildBlockedReason = useMemo(() => {
    if (cargoManifest) return null;
    if (isBoardResolving) {
      return "Resolving target board configuration...";
    }
    return computePlatformIOBlockedReason(
      pioProject,
      activePioEnv,
      activePioAnalysis,
      boardResolution.source,
    );
  }, [
    cargoManifest,
    isBoardResolving,
    pioProject,
    activePioEnv,
    activePioAnalysis,
    boardResolution.source,
  ]);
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
  const arduinoLibraries =
    tree
      .find((entry) => entry.path === "/libraries")
      ?.children?.filter((entry) => entry.type === "dir" && !entry.name.startsWith("."))
      .map((entry) => entry.name) ?? [];
  const missingLibrary =
    lastBuildWorkspace === workspace && lastBuildSummary?.ok === false
      ? findMissingLibrary(problems, activePioEnv?.libDeps ?? arduinoLibraries, allFilePaths)
      : null;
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
      if (workspaceRef.current !== ws || ws !== workspace) return;
      setTree(nextTree);
      await documents.refresh(changedPaths).catch((error) => {
        if (workspaceRef.current === ws) setStatusNotice(String(error));
      });
    },
    [documents, workspace],
  );

  const readGuestText = async (filePath: string): Promise<string | null> => {
    const vm = runtimeRef.current?.vm;
    if (!vm || !filePath.startsWith("/") || filePath.includes("\n") || filePath.includes("\0"))
      return null;
    const result = await vm.exec("bash", ["-lc", `cat ${shellQuote(filePath)}`], {
      maxBuffer: 2 * 1024 * 1024,
    });
    if (result.exitCode !== 0) return null;
    return result.stdout;
  };

  const openFile = useCallback(
    async (filePath: string, wsOverride?: EditableWorkspace) => {
      const ws = wsOverride ?? workspace;
      const existing = documents.tabs.find((t) => t.path === filePath);
      if (existing) {
        setActivePath(filePath);
        return;
      }
      try {
        let content: string;
        try {
          content = await documents.read(filePath);
        } catch (err) {
          const guest = await readGuestText(filePath);
          if (guest == null) throw err;
          content = guest;
        }
        if (workspaceRef.current !== ws) return;
        documents.open(filePath, content);
        setActivePath(filePath);
      } catch (err) {
        setStatusNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [workspace, documents],
  );
  const openFileRef = useRef(openFile);
  openFileRef.current = openFile;

  // Finish opening a shared link once its new workspace tree is loaded.
  useEffect(() => {
    if (!pendingShareOpen || workspace.id !== pendingShareOpen.workspaceId) return;
    if (workspace instanceof RestoringWorkspacePlaceholder) return;
    if (pendingShareOpen.sketchPath && !allFilePaths.includes(pendingShareOpen.sketchPath)) {
      return;
    }
    if (pendingShareOpen.sketchPath) {
      void openFile(pendingShareOpen.sketchPath, workspace);
    }
    if (pendingShareOpen.hasDiagram) {
      setShowRightInspector(true);
      setRightTab("simulator");
      setMobileTab("simulator");
    }
    setPendingShareOpen(null);
  }, [pendingShareOpen, workspace, allFilePaths, openFile]);

  useEffect(() => {
    return () => {
      if (shareResetTimerRef.current !== null) {
        window.clearTimeout(shareResetTimerRef.current);
      }
    };
  }, []);

  const getSourceAccess = useCallback(
    () => ({
      async readText(path: string) {
        try {
          return await workspaceRef.current.readFileText(path);
        } catch {
          return readGuestText(path);
        }
      },
      async listDir(path: string) {
        const current = workspaceRef.current;
        if (!isWorkspaceBackend(current)) return [];
        try {
          const entries = await current.fs.readdir(path);
          return entries.map((entry) => ({
            name: entry.name,
            type: entry.type === "dir" ? ("dir" as const) : ("file" as const),
          }));
        } catch {
          return [];
        }
      },
      openFile(path: string) {
        return openFileRef.current(path);
      },
    }),
    [],
  );

  const closeTab = useCallback(
    (filePath: string) => {
      documents.close(filePath);
      if (activePath === filePath) setActivePath(documents.tabs.at(-1)?.path ?? null);
    },
    [activePath, documents],
  );

  const ensurePortManager = useCallback(async (): Promise<DevicePortManager> => {
    if (portManagerRef.current) return portManagerRef.current;
    if (!portManagerPromiseRef.current) {
      portManagerPromiseRef.current = (async () => {
        const { DevicePortManager: PortManagerCtor } =
          await import("../hardware/device-port-manager.ts");
        const pm = new PortManagerCtor({
          onMonitorError: setStatusNotice,
          onLog: (msg) => setBuildLogs((prev) => `${prev}${msg}\n`),
        });
        portManagerRef.current = pm;
        portManagerUnsubsRef.current.push(
          pm.onBoardChange((board) => {
            setBoardInfo(board);
            if (board) {
              trackEventOnce("board_connected", {
                method: board.transport === "webusb" ? "usb" : "serial",
              });
            }
          }),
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

    const previous = previousDocuments.current;
    previousDocuments.current = documents;
    if (isPreviewUpgrade) {
      for (const tab of previous.tabs) {
        documents.open(tab.path, tab.savedContent);
        documents.edit(tab.path, tab.content);
      }
      tabsHydratedForWorkspaceRef.current = workspace.id;
    } else {
      tabsHydratedForWorkspaceRef.current = null;
    }

    void (async () => {
      if (!isPreviewUpgrade) {
        setTree([]);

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
          for (const tab of restoredTabs) documents.open(tab.path, tab.content);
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
            : (parsed?.defaultEnvName ?? null),
        );
      } catch (error) {
        if (!cancelled) {
          if (
            error instanceof PlatformIOConfigAccessError &&
            window.showOpenFilePicker &&
            dismissedConfigPrompt.current !== workspace
          ) {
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
      const loadedFqbn = await loadProjectBoardFqbn(boardPrefKey).catch(() => null);
      if (cancelled) return;
      const savedFqbn =
        loadedFqbn ??
        (sharedBoardRef.current?.workspaceId === workspace.id ? sharedBoardRef.current.fqbn : null);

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

  const mountWorkspace = useCallback(
    (next: WorkspaceBackend) => {
      const runtime = runtimeRef.current!;
      const vm = runtime.vm;
      const mount = workspaceMountQueue.current.then(async () => {
        if (!vm || runtime.vm !== vm || workspaceRef.current !== next) return;

        // The shell starts in /workspace and keeps the old mount busy until it exits.
        const shell = shellPtyRef.current;
        shellPtyRef.current = null;
        await shell?.close();
        await runtime.mountWorkspace(next);
        setMountedWorkspace(next);
        if (workspaceRef.current === next) await attachShellPty(vm);
      });
      workspaceMountQueue.current = mount.catch((error) => {
        if (workspaceRef.current !== next) return;
        const message = `Could not mount workspace: ${error instanceof Error ? error.message : String(error)}`;
        setStatusNotice(message);
        appendBuildLog(`\n[embed-ide] ${message}\n`);
      });
      return workspaceMountQueue.current;
    },
    [appendBuildLog, attachShellPty],
  );

  useEffect(() => {
    if (runtimeRef.current?.state.status === "ready" && isWorkspaceBackend(workspace)) {
      void mountWorkspace(workspace);
    }
  }, [mountWorkspace, workspace]);

  const makeMutationHandler = useCallback((id: string) => {
    return (mutation: ImportedFsMutation) => {
      if (workspaceRef.current.id !== id) return;
      if (mutation.type === "put-file") {
        void putPersistedWorkspaceFile(id, mutation.path, mutation.data, mutation.mtimeMs).catch(
          (err) => setStatusNotice(`Browser cache failed: ${String(err)}`),
        );
      } else if (mutation.type === "put-dir") {
        void putPersistedWorkspaceDir(id, mutation.path).catch((err) =>
          setStatusNotice(`Browser cache failed: ${String(err)}`),
        );
      } else {
        void deletePersistedWorkspacePaths(id, mutation.paths).catch((err) =>
          setStatusNotice(`Browser cache failed: ${String(err)}`),
        );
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
        const shareFragment = parseShareHash(window.location.hash);
        let sharedProject: Awaited<ReturnType<typeof decodeShareProject>> | null = null;
        if (shareFragment !== null) {
          try {
            sharedProject = await decodeShareProject(shareFragment);
          } catch (error) {
            if (!active) return;
            setStatusNotice(
              error instanceof Error ? error.message : "This share link is invalid or damaged.",
            );
          }
          if (!active) return;
          if (window.location.hash.startsWith("#share=")) {
            window.history.replaceState(
              null,
              "",
              `${window.location.pathname}${window.location.search}`,
            );
          }
        }

        const hint = initialHintRef.current;
        const [portManager, detected, recent, persisted] = await Promise.all([
          ensurePortManager(),
          detectBrowserCapabilities(),
          loadRecentDirectory().catch(() => null),
          hint?.kind === "imported"
            ? loadPersistedImportedWorkspace().catch((err) => {
                setStatusNotice(`Browser cache restore failed: ${String(err)}`);
                return null;
              })
            : Promise.resolve(null),
        ]);
        if (!active) return;
        setCaps(detected);
        setRecentRecord(recent);

        let bootWorkspace: WorkspaceBackend | null = null;
        const currentWs = workspaceRef.current;
        if (sharedProject) {
          const { MemoryWorkspaceBackend } = await import("../fs/starter-project.ts");
          if (!active) return;
          const { sketchPath, sketchDir, sketchName, hasDiagram } = describeSharedProject(
            sharedProject.files,
          );
          const id = `shared:${crypto.randomUUID()}`;
          const files = new Map(sharedProject.files.map((file) => [`/${file.path}`, file.content]));
          sharedBoardRef.current = { workspaceId: id, fqbn: sharedProject.board };
          await saveProjectBoardFqbn(`${id}:${sketchDir}`, sharedProject.board).catch(
            () => undefined,
          );
          if (!active) return;
          const sharedWorkspace = new MemoryWorkspaceBackend({ id, label: sketchName, files });
          setWorkspace(sharedWorkspace);
          setBoardResolution({ fqbn: sharedProject.board, source: "saved-preference" });
          setPendingShareOpen({ workspaceId: id, sketchPath, hasDiagram });
          setStatusNotice(`Opened shared project "${sketchName}".`);
          bootWorkspace = sharedWorkspace;
        } else if (isWorkspaceBackend(currentWs)) {
          bootWorkspace = currentWs;
        } else if (hint?.kind === "imported" && persisted) {
          // IndexedDB can commit just before the page closes and leave the hint behind.
          if (persisted.id !== hint.id)
            saveWorkspaceSessionHint({
              kind: "imported",
              id: persisted.id,
              label: persisted.label,
            });
          persistGenRef.current += 1;
          const { ImportedFolderFs } = await import("../fs/imported-folder-fs.ts");
          if (!active) return;
          if (!isWorkspaceBackend(workspaceRef.current)) {
            const restored = new ImportedFolderFs({
              id: persisted.id,
              label: persisted.label,
              files: persisted.files,
              dirs: persisted.dirs,
              onMutation: makeMutationHandler(persisted.id),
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
              const localWs = new LocalDirectoryFs(recent.handle, {
                platformIOConfig: recent.platformIOConfig,
              });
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
          setShowStart(true);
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
        const vmWorkspace = bootWorkspace;

        const startVm = async () => {
          try {
            vmBootStartedAtRef.current = performance.now();
            const vm = await runtime.boot(vmWorkspace, detected, loadMachineSettings());
            if (!active) return;
            portManager.bindKernel(vm);
            const latestWs = workspaceRef.current;
            if (latestWs !== vmWorkspace && isWorkspaceBackend(latestWs)) {
              await mountWorkspace(latestWs);
            } else {
              setMountedWorkspace(vmWorkspace);
              await attachShellPty(vm);
            }
          } catch (err) {
            appendBuildLog(
              `\nBuild tools didn't start: ${err instanceof Error ? err.message : String(err)}\n`,
            );
          }
        };
        if (isNarrowScreen()) {
          deferredBootRef.current = () => {
            deferredBootRef.current = null;
            setVmDeferred(false);
            void startVm();
          };
          setVmDeferred(true);
          return;
        }
        await startVm();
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

  useEffect(() => {
    if (runtimeState.status === "booting") vmBootStageRef.current = runtimeState.stageLabel;
    if (runtimeState.status !== "ready" && runtimeState.status !== "error") return;
    const startedAt = vmBootStartedAtRef.current;
    if (startedAt === null) return;
    vmBootStartedAtRef.current = null;
    const seconds = Math.max(0, Math.round((performance.now() - startedAt) / 1000));
    if (runtimeState.status === "ready") {
      trackEventOnce("vm_ready", { seconds });
    } else {
      // The stage is one of our own labels. The error message stays out: it can contain file paths.
      trackEventOnce("vm_failed", { seconds, stage: vmBootStageRef.current });
    }
  }, [runtimeState.status, runtimeState.stageLabel]);

  const handleApplyMachineSettings = async (next: MachineSettings) => {
    saveMachineSettings(next);
    setMachineSettings(next);
    setSettingsOpen(false);
    await rebootVm(next);
  };

  /** Restarts the build-tools VM with `settings`; also used to retry a failed boot. */
  const rebootVm = async (next: Partial<MachineSettings> | null) => {
    const runtime = runtimeRef.current;
    // A ref, not state: a second click must see the first reboot before any re-render.
    if (!runtime || rebootInFlightRef.current) return;

    rebootInFlightRef.current = true;
    setRebootingVm(true);
    deferredBootRef.current = null;
    setVmDeferred(false);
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
      setShellLogs(
        (prev) =>
          `${prev}\n[embed-ide] Rebooting unkernel (${next?.cpus ?? "default"} CPUs, ${next?.memoryMiB ? formatMemoryMiB(next.memoryMiB) : "default memory"}, JIT ${next?.jit === false ? "off" : "on"}, worker ${next?.worker === false ? "off" : "on"})...\n`,
      );

      vmBootStartedAtRef.current = performance.now();
      const vm = await runtime.reboot(ws, detected, next);
      pm.bindKernel(vm);
      const latestWs = workspaceRef.current;
      if (latestWs !== ws && isWorkspaceBackend(latestWs)) {
        await mountWorkspace(latestWs);
      } else {
        setMountedWorkspace(ws);
        await attachShellPty(vm);
      }
      setStatusNotice(
        `Rebooted unkernel: ${runtime.state.cpus} vCPU · ${formatMemoryMiB(runtime.state.memoryMiB)}`,
      );
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
    } finally {
      rebootInFlightRef.current = false;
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
      const id = `imported:${crypto.randomUUID()}`;
      setStatusNotice(`Saving "${rootName}" in this browser…`);

      const persistImport = () =>
        savePersistedImportedWorkspace(
          { id, label: rootName, files },
          () => persistGenRef.current !== gen,
        );

      const result = await persistImport();
      if (persistGenRef.current !== gen || !result.published) return;
      if (workspace.isLocal) {
        // The running shell can hold the old mount open. Boot on the imported copy.
        saveWorkspaceSessionHint({ kind: "imported", id, label: rootName });
        window.location.reload();
        return;
      }

      saveWorkspaceSessionHint({ kind: "imported", id, label: rootName });
      setNeedsLocalReconnect(false);
      setShowStart(false);
      setWorkspace(
        new ImportedFolderFs({
          id,
          label: rootName,
          files,
          onMutation: makeMutationHandler(id),
        }),
      );

      const details: string[] = [`${files.size} files`];
      if (skippedCount > 0) details.push(`${skippedCount} ignored`);
      if (result.omittedLargeCount > 0)
        details.push(`${result.omittedLargeCount} omitted from browser cache`);
      if (truncatedCount > 0) {
        details.push(
          `${truncatedCount} omitted beyond ${MAX_IMPORTED_FILES.toLocaleString()} limit`,
        );
      }
      setStatusNotice(
        `Opened "${rootName}" (${details.join(", ")}). Saved in browser across refreshes; use Download to export edits.`,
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
        await documents.replace(filePath, text);
      }
      const paths = [...imported.keys()];
      await refreshTreeAndOpenTabs(workspace, paths);
      if (paths[0]) {
        await openFile(paths[0]);
      }
      setStatusNotice(
        `Imported ${paths.length} file${paths.length === 1 ? "" : "s"} into ${sketchDir}`,
      );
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
      void clearPersistedImportedWorkspace().catch((err) =>
        setStatusNotice(`Browser cache clear failed: ${String(err)}`),
      );
      await saveRecentDirectory(handle);
      setRecentRecord({
        id: "last-workspace",
        name: handle.name,
        handle,
        updatedAt: Date.now(),
      });
      setWorkspace(new LocalDirectoryFs(handle));
      setShowStart(false);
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
      if (!handle || !(workspace instanceof LocalDirectoryFs) || workspaceRef.current !== workspace)
        return;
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
    void clearPersistedImportedWorkspace().catch((err) =>
      setStatusNotice(`Browser cache clear failed: ${String(err)}`),
    );
    setWorkspace(
      new LocalDirectoryFs(recentRecord.handle, {
        platformIOConfig: recentRecord.platformIOConfig,
      }),
    );
    setShowStart(false);
    setStatusNotice(null);
  };

  const handleImportZip = async (zip: File) => {
    try {
      const { readZipFiles } = await import("../fs/zip.ts");
      await handleImportFolderFiles(await readZipFiles(zip));
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
    }
  };

  /** Opens generated files as a project saved in this browser, like an imported folder. */
  const openGeneratedProject = (name: string, files: ReadonlyMap<string, string>) => {
    const picked = [...files].map(([path, content]) => {
      const file = new File([content], path.split("/").pop()!);
      Object.defineProperty(file, "webkitRelativePath", { value: `${name}/${path}` });
      return file;
    });
    void handleImportFolderFiles(picked);
  };

  /** Opens a start-screen option; true once the workbench is showing an example. */
  const handleStartOption = async (option: StartOption): Promise<boolean> => {
    if (option.kind === "template") {
      openGeneratedProject(option.name, option.files());
      return false;
    }
    setStatusNotice(null);
    if (isExamplesWorkspace) {
      await openFile(option.path);
      if (!documents.tabs.some((tab) => tab.path === option.path)) return false;
    } else {
      // The examples workspace reopens its saved tabs once it loads.
      saveOpenTabsSnapshot({
        workspaceId: STARTER_WORKSPACE_ID,
        paths: [option.path],
        activePath: option.path,
      });
      await handleSwitchToStarter();
    }
    setShowStart(false);
    return true;
  };

  const handleSwitchToStarter = async () => {
    persistGenRef.current += 1;
    saveWorkspaceSessionHint({ kind: "starter" });
    setNeedsLocalReconnect(false);
    void clearPersistedImportedWorkspace().catch((err) =>
      setStatusNotice(`Browser cache clear failed: ${String(err)}`),
    );
    const { StarterWorkspaceBackend } = await import("../fs/starter-project.ts");
    setWorkspace(new StarterWorkspaceBackend());
  };

  const reportDocumentError = (error: unknown) => {
    if (workspaceRef.current === workspace)
      setStatusNotice(error instanceof Error ? error.message : String(error));
  };

  const saveDocuments = useCallback(
    async (path?: string): Promise<number> => {
      try {
        const saved = await documents.save(path);
        if (saved.some((file) => /(^|\/)(platformio\.ini|sketch\.yaml)$/i.test(file))) {
          configRevisionRef.current += 1;
          setConfigRevision(configRevisionRef.current);
        }
        return configRevisionRef.current;
      } catch (error) {
        if (error instanceof DocumentConflict && workspaceRef.current === workspace)
          setActivePath(error.path);
        throw error;
      }
    },
    [documents, workspace],
  );

  const handleCreateProject = async (options: Parameters<typeof createNewProjectFiles>[0]) => {
    const files = createNewProjectFiles(options);
    if (!window.showDirectoryPicker)
      throw new Error("This browser does not support creating project folders.");
    if (documents.tabs.some((tab) => tab.externalConflict && tab.content !== tab.savedContent)) {
      throw new Error("Resolve the conflicting editor changes before creating a project.");
    }
    const [parent, { LocalDirectoryFs }] = await Promise.all([
      window.showDirectoryPicker({ mode: "readwrite" }),
      import("../fs/local-directory-fs.ts"),
    ]);
    const name = options.name.trim();
    for await (const [entry] of parent.entries()) {
      if (entry.toLowerCase() === name.toLowerCase()) {
        throw new Error(
          `“${name}” already exists in the selected folder. Choose another name or parent folder.`,
        );
      }
    }

    await saveDocuments();
    const handle = await parent.getDirectoryHandle(name, { create: true });
    const project = new LocalDirectoryFs(handle);
    for (const [path, content] of files) await project.createFile(path, content);
    await saveRecentDirectory(handle);
    persistGenRef.current += 1;
    saveWorkspaceSessionHint({ kind: "local", name: handle.name });
    setNeedsLocalReconnect(false);
    setRecentRecord({ id: "last-workspace", name: handle.name, handle, updatedAt: Date.now() });
    setWorkspace(project);
    trackEvent("project_created", { kind: options.kind });
    setStatusNotice(
      options.kind === "rust"
        ? `Created ${name}.`
        : `Created ${name}. Open Library Manager to add a library.`,
    );
  };

  const openLibraryManager = (query = "") => {
    setLibraryQuery(query);
    setProjectDialog("libraries");
  };

  const handleAddLibrary = async (
    library: LibrarySearchResult,
    version: string,
  ): Promise<string> => {
    if (pioProject) {
      if (!activePioEnv || !library.owner)
        throw new Error("Select a PlatformIO environment and registry library.");
      const path = pioProject.configPath;
      const updated = await documents.update(path, (content) =>
        upsertPlatformIOLibrary(content, {
          environment: activePioEnv.name,
          owner: library.owner!,
          name: library.name,
          version,
        }),
      );
      setPioProject(parsePlatformIOIni(updated, path));
      configRevisionRef.current += 1;
      setConfigRevision(configRevisionRef.current);
      trackEvent("lib", { kind: "platformio" });
      return `Saved ${library.name}@${version} in [env:${activePioEnv.name}]. Verify to compile.`;
    }

    const runtime = runtimeRef.current;
    const vm = runtime?.vm;
    if (!vm || mountedWorkspace !== workspace)
      throw new Error("Wait for the project to mount before installing libraries.");
    const yamlPath = sketchDir === "/" ? "/sketch.yaml" : `${sketchDir}/sketch.yaml`;
    const sketchConfig =
      documents.tabs.find((tab) => tab.path === yamlPath)?.content ??
      (await workspace.readFileText(yamlPath).catch(() => null));
    if (/^default_profile[ \t]*:[ \t]*[^\s#]/m.test(sketchConfig ?? "")) {
      throw new Error(
        "This sketch uses a build profile. Add the library to that profile in sketch.yaml.",
      );
    }
    const result = await installArduinoLibrary(vm, {
      name: library.name,
      version,
      isCurrent: () => runtime.vm === vm && workspaceRef.current === workspace,
      onLog: appendBuildLog,
    });
    if (result.unresolvedDeps.length > 0) {
      throw new Error(
        `Could not install ${result.unresolvedDeps.join(", ")}. See Build Output for details.`,
      );
    }
    await refreshTreeAndOpenTabs(workspace);
    trackEvent("lib", { kind: "arduino" });
    return `Installed ${library.name}@${version}. Verify to compile.`;
  };

  const handleShare = async () => {
    if (shareCopied) return;
    try {
      const prefix = sketchDir === "/" ? "/" : `${sketchDir}/`;
      const candidates = allFilePaths.filter(
        (path) => path.startsWith(prefix) && isShareableFilePath(path),
      );
      if (candidates.length === 0) {
        setStatusNotice("This project has no shareable sketch files.");
        return;
      }
      const files: SharedFile[] = [];
      for (const path of candidates) {
        const tab = documents.tabs.find((candidate) => candidate.path === path);
        const content = tab ? tab.content : await workspace.readFileText(path);
        files.push({ path: path.slice(prefix.length), content });
      }
      const url = await createShareUrl(`${window.location.origin}${window.location.pathname}`, {
        board: boardResolution.fqbn,
        files,
      });
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard access is unavailable in this browser.");
      }
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      setStatusNotice("Share link copied to clipboard.");
      if (shareResetTimerRef.current !== null) {
        window.clearTimeout(shareResetTimerRef.current);
      }
      shareResetTimerRef.current = window.setTimeout(() => {
        setShareCopied(false);
        shareResetTimerRef.current = null;
      }, 2500);
    } catch (error) {
      setStatusNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const handleChangeBoard = async (fqbn: string) => {
    if (sharedBoardRef.current?.workspaceId === workspace.id) sharedBoardRef.current = null;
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
    await documents.replace(yamlPath, content);
    await refreshTreeAndOpenTabs(workspace, [yamlPath]);
    setBoardResolution({ fqbn: boardResolution.fqbn, source: "sketch.yaml" });
    setStatusNotice(`Saved ${yamlPath} (${boardResolution.fqbn})`);
  };

  const handleConnectBoard = async () => {
    if (flashReason) {
      setStatusNotice(flashReason);
      return;
    }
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
    if (flashReason) {
      setStatusNotice(flashReason);
      return;
    }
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
      const loadedFqbn = await loadProjectBoardFqbn(freshPrefKey).catch(() => null);
      const savedFqbn =
        loadedFqbn ??
        (sharedBoardRef.current?.workspaceId === workspace.id ? sharedBoardRef.current.fqbn : null);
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

  useEffect(() => {
    return () => {
      buildAbortControllerRef.current?.abort();
    };
  }, []);

  const handleStopBuild = useCallback(() => {
    const controller = buildAbortControllerRef.current;
    if (!controller || controller.signal.aborted) return;
    setStoppingBuild(true);
    appendBuildLog("\n[embed-ide] Stopping build...\n");
    controller.abort();
  }, [appendBuildLog]);

  const executeBuild = useCallback(
    async (options?: {
      keepBusyOnSuccess?: boolean;
      saveUf2?: boolean;
    }): Promise<{ ok: boolean; snapshot: BuildSnapshot | null; simulationHex?: string }> => {
      const vm = runtimeRef.current?.vm;
      if (!vm) return { ok: false, snapshot: null };
      if (identity !== simulationIdentityRef.current || identity.vm !== vm)
        return { ok: false, snapshot: null };

      const controller = new AbortController();
      buildAbortControllerRef.current = controller;
      const { signal } = controller;
      setStoppingBuild(false);
      setUploadResult(null);
      setBusyAction("build");
      setBuildStartedAt(Date.now());
      setShowBottomPanel(true);
      setBottomTab("build");
      setLastBuildWorkspace(workspace);
      setLastBuildLog("");
      setLastBuildSummary(null);

      let ok = false;
      let snapshot: BuildSnapshot | null = null;
      try {
        const nextRevision = await saveDocuments();
        if (signal.aborted) throw new DOMException("Build aborted", "AbortError");
        if (cargoManifest) {
          setLastBuildRemap(undefined);
          appendBuildLog(`\n=== Building ${cargoManifest} for ${RP2040_ZERO_BOARD.name} ===\n`);
          const start = performance.now();
          const { exitCode, artifact } = await buildRp2040Rust(vm, {
            manifest: cargoManifest,
            cpus: runtimeState.cpus,
            signal,
            onLog: (chunk) => {
              setLastBuildLog((previous) => previous + chunk);
              appendBuildLog(chunk);
            },
          });
          if (signal.aborted) throw new DOMException("Build aborted", "AbortError");
          ok = exitCode === 0;
          const durationMs = performance.now() - start;
          setLastBuildSummary({ ok, durationMs, target: uploadTarget });
          if (artifact) {
            const firmware = await vm.exec("cat", [artifact.path], {
              encoding: "buffer",
              maxBuffer: 5 * 1024 * 1024,
            });
            if (signal.aborted) throw new DOMException("Build aborted", "AbortError");
            if (firmware.exitCode !== 0 || firmware.stdout.length === 0)
              throw new Error("Could not read the built UF2 file.");
            appendBuildLog(
              `\n[embed-ide] Built ${artifact.filename} in ${(durationMs / 1000).toFixed(1)}s.\n`,
            );
            if (options?.saveUf2 && workspaceRef.current === workspace) {
              setUploadResult({ ok: true, target: uploadTargetRef.current });
              setFirmwareToSave({
                filename: artifact.filename,
                blob: new Blob([new Uint8Array(firmware.stdout)], {
                  type: "application/octet-stream",
                }),
              });
            }
          } else {
            appendBuildLog(`\n[embed-ide] Build FAILED (exit ${exitCode}).\n`);
          }
          return { ok, snapshot: null };
        }
        snapshot = await resolveFreshBuildSnapshot(nextRevision);
        if (signal.aborted) throw new DOMException("Build aborted", "AbortError");
        if (snapshot.blockedReason) {
          appendBuildLog(`\n[embed-ide] Cannot build: ${snapshot.blockedReason}\n`);
          setLastBuildSummary({ ok: false, durationMs: 0, target: uploadTarget });
          return { ok: false, snapshot };
        }

        if (workspace.id === STARTER_WORKSPACE_ID) {
          const exampleFolder = snapshot.sketchPath.replace(/^\/+|\/+$/g, "");
          const required = EXAMPLE_LIBRARIES[exampleFolder] ?? [];
          if (required.length > 0) {
            const attempted = new Set<string>();
            let missing = missingExampleLibraries(required, await installedLibraryDirs(workspace));
            for (let spec = missing.find((item) => !attempted.has(item.name)); spec;) {
              attempted.add(spec.name);
              appendBuildLog(`Installing ${spec.name} ${spec.version} for this example…\n`);
              const result = await installArduinoLibrary(vm, {
                name: spec.name,
                version: spec.version,
                signal,
                isCurrent: () =>
                  runtimeRef.current?.vm === vm && workspaceRef.current === workspace,
                onLog: appendBuildLog,
              });
              if (result.unresolvedDeps.length > 0) {
                throw new Error(
                  `Could not install ${spec.name}@${spec.version}: ${result.unresolvedDeps.join(", ")}`,
                );
              }
              if (signal.aborted) throw new DOMException("Build aborted", "AbortError");
              trackEvent("lib", { kind: "arduino" });
              missing = missingExampleLibraries(required, await installedLibraryDirs(workspace));
              spec = missing.find((item) => !attempted.has(item.name));
            }
            if (attempted.size > 0) await refreshTreeAndOpenTabs(workspace);
          }
        }

        const buildBaseRemap = (
          snap: BuildSnapshot,
          opts: PlatformIOCompileOptions,
        ): CompilerProblemRemapOptions | undefined => {
          if (!snap.pioProject) return undefined;
          return {
            stageDir: stageDirForPlatformIO(workspace.id, snap.fqbn, opts.envName, snap.sketchPath),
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
              signal,
              onLog: appendBuildLog,
            });
            if (signal.aborted) throw new DOMException("Build aborted", "AbortError");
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
          signal,
          onLog: (chunk) => {
            latestOutput += chunk;
            setLastBuildLog(latestOutput);
            appendBuildLog(chunk);
          },
        });
        if (signal.aborted) throw new DOMException("Build aborted", "AbortError");

        if (
          runtimeRef.current?.vm !== vm ||
          workspaceRef.current !== workspace ||
          simulationIdentityRef.current !== identity
        ) {
          return { ok: false, snapshot };
        }

        const baseRemap = snapshot.pioCompileOptions
          ? buildBaseRemap(snapshot, snapshot.pioCompileOptions)
          : undefined;
        if (outcome.stagedFileMap || outcome.hasRealSketchIno !== undefined) {
          setLastBuildRemap({
            ...baseRemap,
            hasRealSketchIno: outcome.hasRealSketchIno,
            stagedFileMap: outcome.stagedFileMap,
          });
        }

        ok = outcome.exitCode === 0;
        const simulationHex = outcome.simulationHex;
        if (simulationHex) setLastBuildArtifact({ identity, hex: simulationHex });
        setLastBuildSummary({
          target: uploadTarget,
          ok,
          durationMs: outcome.durationMs,
        });
        appendBuildLog(
          `\n[embed-ide] Build ${ok ? "SUCCEEDED" : `FAILED (exit ${outcome.exitCode})`} in ${(outcome.durationMs / 1000).toFixed(1)}s\n`,
        );
        return { ok, snapshot, simulationHex };
      } catch (error) {
        if (isBuildAbortError(error) || signal.aborted) {
          ok = false;
          appendBuildLog("\n[embed-ide] Build stopped.\n");
          setLastBuildSummary(null);
          return { ok: false, snapshot };
        }
        appendBuildLog(
          `\n[embed-ide] Cannot build: ${error instanceof Error ? error.message : String(error)}\n`,
        );
        setLastBuildSummary({ ok: false, durationMs: 0, target: uploadTarget });
        return { ok: false, snapshot };
      } finally {
        if (buildAbortControllerRef.current === controller) {
          buildAbortControllerRef.current = null;
        }
        setStoppingBuild(false);
        if (!(ok && !signal.aborted && options?.keepBusyOnSuccess)) {
          setBusyAction(null);
          setBuildStartedAt(null);
        }
      }
    },
    [
      appendBuildLog,
      cargoManifest,
      saveDocuments,
      resolveFreshBuildSnapshot,
      uploadTarget,
      runtimeState.cpus,
      workspace,
      identity,
      refreshTreeAndOpenTabs,
    ],
  );

  const handleBuild = useCallback(async (): Promise<boolean> => {
    if (buildBlockedReason) {
      setShowBottomPanel(true);
      setBottomTab("build");
      appendBuildLog(`\n[embed-ide] Cannot build: ${buildBlockedReason}\n`);
      setLastBuildSummary({ ok: false, durationMs: 0, target: uploadTarget });
      return false;
    }
    const startedAt = performance.now();
    trackEvent("verify_started");
    const result = await executeBuild();
    const seconds = Math.max(0, Math.round((performance.now() - startedAt) / 100) / 10);
    trackEvent(result.ok ? "verify_succeeded" : "verify_failed", {
      board: normalizeBoardId(cargoManifest ? RP2040_ZERO_BOARD.fqbn : boardResolution.fqbn),
      seconds,
    });
    return result.ok;
  }, [
    appendBuildLog,
    boardResolution.fqbn,
    buildBlockedReason,
    cargoManifest,
    executeBuild,
    uploadTarget,
  ]);

  /**
   * Runs the unedited example's prebuilt program or else the last AVR build in the simulator,
   * building first when there is neither. Resolves false when nothing could be loaded.
   */
  const handleRunInSimulator = useCallback(async (): Promise<boolean> => {
    const run = (hex: { name: string; text: string }) => {
      simulator.runHex(hex.text, hex.name);
      const builtInExample =
        !workspace.isLocal && !workspace.id.startsWith("imported:") && sketchDir !== "/"
          ? (sketchDir.split("/").filter(Boolean).pop() ?? null)
          : null;
      trackEvent("simulator_started", {
        board: normalizeBoardId(boardResolution.fqbn),
        ...(builtInExample ? { example: builtInExample } : {}),
      });
    };
    if (prebuiltProgram) {
      // Checked again here: files can change without the editor having noticed yet.
      const example = await findPrebuiltExample({
        workspace,
        paths: flattenFiles(await workspace.listTree()),
        tabs: documents.tabs,
        sketchDir,
        fqbn: boardResolution.fqbn,
      });
      if (simulationIdentityRef.current !== identity) return false;
      if (example === prebuiltProgram.example) {
        setShowRightInspector(true);
        setRightTab("simulator");
        run(prebuiltProgram);
        return true;
      }
    }
    const vm = runtimeRef.current?.vm;
    if (!vm) return false;
    if (identity !== simulationIdentityRef.current || identity.vm !== vm) return false;
    setShowRightInspector(true);
    setRightTab("simulator");
    let hexPath = simulatableBuild?.hex;
    if (!hexPath) {
      if (buildBlockedReason) {
        await handleBuild(); // logs why the build is blocked
        return false;
      }
      const result = await executeBuild();
      if (!result.ok) return false;
      hexPath = result.simulationHex;
      if (!hexPath) {
        setStatusNotice("The simulator runs AVR boards only (Arduino Uno, Nano).");
        return false;
      }
    }
    try {
      const hex = await readBuiltHex(vm, hexPath);
      if (runtimeRef.current?.vm !== vm || simulationIdentityRef.current !== identity) return false;
      run(hex);
      return true;
    } catch (error) {
      setStatusNotice(error instanceof Error ? error.message : String(error));
      return false;
    }
  }, [
    prebuiltProgram,
    documents,
    simulatableBuild,
    identity,
    simulator.runHex,
    boardResolution.fqbn,
    buildBlockedReason,
    handleBuild,
    executeBuild,
    sketchDir,
    workspace,
  ]);

  const handleBuildAndFlash = async () => {
    const vm = runtimeRef.current?.vm;
    if (!vm) return;
    if (cargoManifest) {
      await executeBuild({ saveUf2: true });
      return;
    }
    if (flashReason) {
      setStatusNotice(flashReason);
      return;
    }
    if (buildBlockedReason) {
      setShowBottomPanel(true);
      setBottomTab("build");
      appendBuildLog(`\nCannot upload: ${buildBlockedReason}\n`);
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
    const target = uploadTargetRef.current;
    const uploadBoard = normalizeBoardId(
      cargoManifest ? RP2040_ZERO_BOARD.fqbn : boardResolution.fqbn,
    );
    const uploadMethod = targetBoard.transport === "webusb" ? "usb" : "serial";
    let uploadTracked = false;
    const trackUpload = (ok: boolean) => {
      if (uploadTracked) return;
      uploadTracked = true;
      trackEvent(ok ? "upload_succeeded" : "upload_failed", {
        board: uploadBoard,
        method: uploadMethod,
      });
    };

    const buildResult = await executeBuild({ keepBusyOnSuccess: true });
    if (!buildResult.ok || !buildResult.snapshot) return;

    setBusyAction("flash");
    setBuildStartedAt(null);
    setShowBottomPanel(true);
    setBottomTab("build");
    try {
      if (!pm.board || pm.board.connectionId !== expectedConnectionId) {
        appendBuildLog("\nUpload stopped: the board was unplugged during the build.\n");
        setUploadResult({ ok: false, target });
        trackUpload(false);
        return;
      }

      const snap = buildResult.snapshot;
      await pm.withExclusivePort(
        async (portPath) => {
          appendBuildLog(`\n=== Uploading ${snap.fqbn} to ${portPath} ===\n`);
          const outcome = await toolchainRef.current.upload(vm, {
            projectKey: workspace.id,
            sketchPath: snap.sketchPath,
            fqbn: snap.fqbn,
            port: portPath,
            platformio: snap.pioCompileOptions,
            onLog: appendBuildLog,
          });
          setUploadResult({ ok: outcome.exitCode === 0, target });
          trackUpload(outcome.exitCode === 0);
          appendBuildLog(
            outcome.exitCode === 0
              ? `\nUploaded to ${portPath} in ${(outcome.durationMs / 1000).toFixed(1)} s\n`
              : `\nUpload failed (exit ${outcome.exitCode}). Check the port and try again.\n`,
          );
        },
        { expectedConnectionId },
      );
    } catch (err) {
      setUploadResult({ ok: false, target });
      trackUpload(false);
      appendBuildLog(`\nUpload failed: ${err instanceof Error ? err.message : String(err)}\n`);
    } finally {
      setBusyAction(null);
      setBuildStartedAt(null);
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
        trackEvent("serial", { baud: baudRate });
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

  const isVmReady = runtimeState.status === "ready" && mountedWorkspace === workspace;
  // Why the build tools aren't usable: failed to boot, or the kernel exited after booting.
  const vmStopped = runtimeState.status === "idle" && runtimeState.stageLabel.startsWith("Exited");
  const vmProblem =
    runtimeState.status === "error"
      ? `Build tools didn't start: ${runtimeState.errorMessage ?? runtimeState.stageLabel}`
      : vmStopped
        ? `Build tools stopped: ${runtimeState.stageLabel}`
        : null;
  const canTour =
    !isNarrow &&
    !cargoManifest &&
    boardResolution.fqbn.includes(":avr:") &&
    (isBoardResolving || !buildBlockedReason);
  // The toolbar's Pin button asks before starting the tour.
  const [askingTour, setAskingTour] = useState(false);
  const startTour = () => {
    setAskingTour(false);
    setShowRightInspector(true);
    setRightTab("hardware");
    pin.replay();
  };
  /** Pin's "Show me around": opens the Blink example; the tour starts once its board resolves. */
  const acceptPinTour = async () => {
    pin.answer();
    const blink = START_OPTIONS.find((option) => option.id === PIN_TOUR_OPTION_ID);
    if (blink?.kind === "example" && (await handleStartOption(blink))) setPendingTour(blink.path);
  };
  useEffect(() => {
    if (!pendingTour) return;
    if (showStart) {
      setPendingTour(null);
      return;
    }
    if (activePath !== pendingTour || isBoardResolving) return;
    setPendingTour(null);
    if (canTour) startTour();
    // startTour only sets state; the tour starts once, when the example's board is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingTour, showStart, activePath, isBoardResolving, canTour]);
  const isExamplesWorkspace = !workspace.isLocal && !workspace.id.startsWith("imported:");
  const recentProjects: RecentProject[] = [];
  if (!isExamplesWorkspace || visitedWorkbench)
    recentProjects.push({
      key: "current",
      name: workspace.label,
      detail: workspace.isLocal
        ? "Open now · folder on disk"
        : isExamplesWorkspace
          ? "Open now · built-in examples"
          : "Open now · saved in this browser",
      onOpen: () => setShowStart(false),
    });
  if (recentRecord && !(workspace.isLocal && workspace.label === recentRecord.name))
    recentProjects.push({
      key: "recent-folder",
      name: recentRecord.name,
      detail: "Folder on disk",
      onOpen: () => void handleReconnectRecent(),
    });
  const activeTab = tabs.find((t) => t.path === activePath) ?? null;
  const isBusy = busyAction !== null || projectDialog !== null;
  const canRunPrebuilt = prebuiltProgram !== null && !isBusy;
  const bootWaitStatus: WaitStatusData | null =
    runtimeState.status === "booting"
      ? describeWaitStatus(runtimeState.stageLabel, bootElapsedMs, runtimeState.downloadProgress)
      : null;
  const buildWaitStatus: WaitStatusData | null =
    busyAction === "build" && buildStartedAt !== null
      ? describeWaitStatus("Building sketch…", buildElapsedMs)
      : bootWaitStatus;

  // Shown in Build Output before the first build: why Verify is unavailable, or how to start.
  const buildPlaceholder = vmProblem
    ? vmProblem
    : vmDeferred
      ? "Tap Verify or Run to start the build tools."
      : runtimeState.status !== "ready"
        ? bootWaitStatus
          ? "Verify is available once they are ready."
          : "Starting build tools… Verify is available once they are ready."
        : !isVmReady
          ? "Mounting project..."
          : (buildBlockedReason ?? "Click Verify to compile.");

  // Mobile Verify / Run: starts the deferred VM first and runs the action once it is ready.
  const mobileCanAct =
    !isBusy && !rebootingVm && !pendingMobileAction && !vmProblem && (isVmReady || vmDeferred);
  const runMobileAction = async (action: "build" | "run") => {
    if (!isVmReady && !(action === "run" && prebuiltProgram)) {
      setPendingMobileAction(action);
      deferredBootRef.current?.();
      return;
    }
    if (action === "run") setMobileTab("simulator");
    const ok = action === "run" ? await handleRunInSimulator() : await handleBuild();
    if (!ok) setMobileTab("output");
  };
  useEffect(() => {
    if (!pendingMobileAction) return;
    if (vmProblem) {
      setPendingMobileAction(null);
      setMobileTab("output");
    } else if (isVmReady && !isBoardResolving) {
      setPendingMobileAction(null);
      void runMobileAction(pendingMobileAction);
    }
    // runMobileAction is recreated each render; the action runs once when the VM becomes ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingMobileAction, isVmReady, isBoardResolving, vmProblem]);
  // A phone rotated or resized to desktop width boots the VM the desktop layout expects.
  useEffect(() => {
    if (!isNarrow) deferredBootRef.current?.();
  }, [isNarrow, vmDeferred]);

  // Global VS Code keyboard shortcuts.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showStart) return;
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
  }, [buildBlockedReason, handleBuild, isBusy, isVmReady, quickOpen, showStart]);

  // Ctrl/⌘+U uploads, as in Arduino IDE. Capture phase so it wins over Monaco's
  // Cursor Undo binding and the browser's view-source shortcut.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        showStart ||
        !(e.metaKey || e.ctrlKey) ||
        e.shiftKey ||
        e.altKey ||
        e.key.toLowerCase() !== "u"
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      if (isVmReady && !isBusy && !settingsOpen && !quickOpen && !buildBlockedReason) {
        void handleBuildAndFlash();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    buildBlockedReason,
    handleBuildAndFlash,
    isBusy,
    isVmReady,
    quickOpen,
    settingsOpen,
    showStart,
  ]);

  const openReportDialog = () => {
    setSettingsOpen(false);
    setReportContext({
      appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "",
      commit: typeof __APP_COMMIT__ === "string" ? __APP_COMMIT__ : "",
      userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
      jspi: caps?.support.jspi ?? null,
      webSerial: caps?.canUseWebSerial ?? null,
      webUsb: caps?.canUseWebUsb ?? null,
      board: cargoManifest ? RP2040_ZERO_BOARD.fqbn : boardResolution.fqbn,
      buildLog: buildLogs,
    });
  };

  const unsupportedBrowser = !clientCaps.jspi || (caps !== null && !caps.support.ok);
  if (unsupportedBrowser && !showSimulatorExamples) {
    return <UnsupportedBrowserPage onTrySimulator={() => setShowSimulatorExamples(true)} />;
  }
  if (unsupportedBrowser) {
    return <SimulatorExamplesPage onBack={() => setShowSimulatorExamples(false)} />;
  }

  const activeFileName = activePath ? (activePath.split("/").pop() ?? activePath) : "No file";

  const vmTone =
    runtimeState.status === "ready" ? "ok" : runtimeState.status === "error" ? "err" : "warn";
  const statusChip =
    "inline-flex h-5 items-center gap-1.5 rounded-ctl px-1.5 whitespace-nowrap hover:bg-white/8 hover:text-fg-bright";

  const noticeKind = browserNoticeKind(clientCaps);
  const browserNotice = noticeKind ? <BrowserNotice kind={noticeKind} /> : null;
  const statusBanner = statusNotice && (
    <div className="mx-1.5 mb-1.5 flex shrink-0 items-center justify-between gap-3 rounded-ctl border border-border-strong bg-raised px-3 py-1.5 text-xs text-fg">
      <span>{statusNotice}</span>
      <button
        type="button"
        onClick={() => setStatusNotice(null)}
        className="text-fg-muted hover:text-fg-bright"
      >
        Dismiss
      </button>
    </div>
  );
  const boardName =
    BOARD_PRESETS.find((preset) => preset.fqbn === boardResolution.fqbn)?.name ??
    boardResolution.fqbn ??
    "No board";
  const mobileStatus =
    busyAction === "build"
      ? { text: "Building…", className: "text-fg-muted" }
      : pendingMobileAction
        ? {
            text: bootWaitStatus
              ? `${bootWaitStatus.label} · ${bootWaitStatus.elapsed}`
              : "Starting build tools…",
            className: "text-fg-muted",
          }
        : vmProblem
          ? { text: "Build tools didn't start", className: "text-err" }
          : lastBuildSummary
            ? lastBuildSummary.ok
              ? {
                  text: `Built in ${(lastBuildSummary.durationMs / 1000).toFixed(1)}s`,
                  className: "text-ok",
                }
              : { text: "Build failed", className: "text-err" }
            : { text: boardName, className: "text-fg-muted" };
  // Panes shared by the desktop and mobile layouts.
  const fileTreePane = (
    <FileTreePane
      mode={sidebarMode}
      workspaceId={workspace.id}
      workspaceKind={
        workspace.isLocal ? "local" : workspace.id.startsWith("imported:") ? "imported" : "starter"
      }
      workspaceLabel={workspace.label}
      entries={tree}
      openTabs={tabs}
      activePath={activePath}
      hasDirectoryPicker={Boolean(caps?.hasDirectoryPicker)}
      onOpenFolder={() => void handleOpenLocalFolder()}
      onImportFilesClick={() => fileInputRef.current?.click()}
      onDropFiles={(files) => void handleImportFiles(files)}
      onSelectFile={(p) => {
        void openFile(p);
        setMobileTab("code");
      }}
      onCloseTab={closeTab}
      onCreateFile={async (newPath) => {
        await workspace.createFile(newPath, "");
        await refreshTreeAndOpenTabs(workspace, [newPath]);
        await openFile(newPath);
      }}
      onRefresh={() => void refreshTreeAndOpenTabs(workspace)}
      onSearchWorkspace={handleSearchWorkspace}
    />
  );
  const editorPane = (
    <MonacoEditorPane
      tabs={tabs}
      activePath={activePath}
      workspaceLabel={workspace.label}
      arduinoProjectDir={
        activePioAnalysis?.isArduinoFramework ? (pioProject?.projectDir ?? null) : null
      }
      cppProject={cppProject}
      getSourceAccess={getSourceAccess}
      getKernel={() => runtimeRef.current?.vm ?? null}
      getTargetFamily={() => {
        if (activePioAnalysis?.boardMapping.family) return activePioAnalysis.boardMapping.family;
        const fqbn = boardResolution.fqbn ?? "";
        if (fqbn.includes("esp32")) return "esp32";
        if (fqbn.includes("avr")) return "avr";
        return null;
      }}
      onStatus={(message) => setStatusNotice(message)}
      onSelectTab={setActivePath}
      onCloseTab={closeTab}
      onChangeContent={(filePath, value) => {
        if (isExamplesWorkspace && examplesNote === "off") setExamplesNote("on");
        documents.edit(filePath, value);
      }}
      onSaveFile={(filePath) => void saveDocuments(filePath).catch(reportDocumentError)}
      onResolveConflict={(filePath, action) =>
        void documents.resolve(filePath, action).catch(reportDocumentError)
      }
      onCursorChange={setCursorPos}
      canBuild={isVmReady && !buildBlockedReason}
      canFlash={isVmReady && Boolean(cargoManifest || canFlashHardware) && !buildBlockedReason}
      busyAction={busyAction}
      isStoppingBuild={stoppingBuild}
      onBuild={() => void handleBuild()}
      onStopBuild={handleStopBuild}
      onBuildAndFlash={() => void handleBuildAndFlash()}
      showRunActions={!isNarrow && !(showRightInspector && rightTab === "hardware")}
      uploadLabel={cargoManifest ? "Save UF2…" : "Upload"}
      uploadDisabledReason={flashReason}
      onDownloadFile={
        !workspace.isLocal ? (tab) => downloadTextFile(tab.name, tab.content) : undefined
      }
    />
  );
  const examplesNotice = (
    <>
      {isExamplesWorkspace && examplesNote === "on" && activeTab && (
        <div className="m-2 flex shrink-0 items-center gap-2 rounded-ctl border border-accent/30 bg-accent/10 px-2.5 py-1.5 text-xs">
          <span className="min-w-0 flex-1">
            Changes to examples are lost when you reload the page.
          </span>
          <Button onClick={() => downloadTextFile(activeTab.name, activeTab.content)}>
            Download {activeTab.name}
          </Button>
          <IconButton label="Dismiss" onClick={() => setExamplesNote("dismissed")}>
            <CloseIcon size={12} />
          </IconButton>
        </div>
      )}
    </>
  );
  const bottomDrawer = (
    <BottomDrawer
      activeTab={bottomTab}
      onSelectTab={setBottomTab}
      onClosePanel={isNarrow ? undefined : () => setShowBottomPanel(false)}
      buildLogs={buildLogs}
      buildPlaceholder={buildPlaceholder}
      buildWaitStatus={buildWaitStatus}
      onClearBuildLogs={() => {
        setBuildLogs("");
        setLastBuildLog("");
      }}
      isBuilding={busyAction === "build"}
      isStoppingBuild={stoppingBuild}
      onStopBuild={handleStopBuild}
      onFindLibrary={
        missingLibrary && !isBusy ? () => openLibraryManager(missingLibrary) : undefined
      }
      serialLogs={serialLogs}
      serialMonitorActive={monitorActive}
      serialBaudRate={baudRate}
      boardConnected={boardInfo !== null}
      boardPortPath={boardInfo?.portPath ?? null}
      onChangeBaudRate={(b) => void handleChangeBaudRate(b)}
      onToggleMonitor={() => void handleToggleMonitor()}
      serialSource={simulator.loaded ? "simulator" : "board"}
      onRunInSimulator={
        canRunPrebuilt || (simulatableBuild && isVmReady && !isBusy)
          ? () => void handleRunInSimulator()
          : undefined
      }
      onSendSerial={async (text) => {
        if (simulator.loaded) simulator.sendSerial(text);
        else await ensurePortManager().then((pm) => pm.sendMonitorInput(text));
      }}
      onClearSerialLogs={() => setSerialLogs("")}
      shellLogs={shellLogs}
      shellReady={shellPtyRef.current !== null && isVmReady}
      onSendShellCommand={(cmd) => {
        void shellPtyRef.current?.write(`${cmd}\n`);
      }}
      onClearShellLogs={() => setShellLogs("")}
      problems={problems}
      onSelectProblem={handleSelectProblem}
    />
  );
  const simulatorPane = (headerTitle: ReactNode, onClose?: () => void) => (
    <SimulatorPane
      headerTitle={headerTitle}
      sim={simulator}
      diagram={simulatorDiagram.diagram}
      diagramSource={simulatorDiagram.source}
      diagramError={simulatorDiagram.error}
      diagramSaveError={simulatorDiagram.saveError}
      onDiagramChange={simulatorDiagram.update}
      canRun={canRunPrebuilt || (isNarrow ? mobileCanAct : isVmReady && !isBusy)}
      hasBuild={canRunPrebuilt || simulatableBuild !== null}
      onRunBuild={() => void (isNarrow ? runMobileAction("run") : handleRunInSimulator())}
      onClose={onClose}
    />
  );
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-chrome text-ui text-fg">
      {showStart ? (
        <StartScreen
          onPick={(option) => void handleStartOption(option)}
          onBlank={() => openGeneratedProject("sketch", createBlankSketchFiles())}
          onOpenFolder={() => void handleOpenLocalFolder()}
          onOpenZip={() => zipInputRef.current?.click()}
          recent={recentProjects}
          notice={statusNotice}
          toolsError={vmProblem}
          onRetryTools={() => void rebootVm(machineSettings)}
          status={
            caps && !caps.support.ok ? (
              <span>
                This browser can&apos;t run the build tools ({caps.support.problems.join(", ")}).
                Use Chrome/Edge 137+, Firefox 153+, or Safari 27+.
              </span>
            ) : vmProblem || vmDeferred ? null : runtimeState.status === "ready" ? (
              <span className="flex items-center gap-1.5">
                <StatusDot tone="ok" />
                Build tools ready
              </span>
            ) : (
              <span className="flex items-center gap-1.5">
                <StatusDot tone="warn" pulse />
                Starting build tools…
              </span>
            )
          }
        />
      ) : isNarrow ? (
        <MobileWorkbench
          tab={mobileTab}
          onTabChange={setMobileTab}
          onHome={() => setShowStart(true)}
          fileName={activeFileName}
          onShare={() => void handleShare()}
          shareCopied={shareCopied}
          outputTone={
            busyAction === "build"
              ? "warn"
              : lastBuildSummary
                ? lastBuildSummary.ok
                  ? "ok"
                  : "err"
                : null
          }
          menu={[
            {
              label: "Verify",
              detail: boardName,
              ...(mobileCanAct ? { onSelect: () => void runMobileAction("build") } : {}),
            },
            { label: "Build tools", onSelect: () => setSettingsOpen(true) },
            ...(isBusy || rebootingVm
              ? [{ label: "New project" }]
              : [{ label: "New project", onSelect: () => setProjectDialog("new") }]),
            { label: "Import files…", onSelect: () => fileInputRef.current?.click() },
            { label: "Upload to board", detail: "Needs desktop Chrome or Edge" },
          ]}
          banner={
            <>
              {browserNotice}
              {statusBanner}
            </>
          }
          panes={{
            files: (
              <Panel className="min-h-0 flex-1">
                {fileTreePane}
                <div className="flex shrink-0 gap-1.5 border-t border-border p-2">
                  <Button
                    icon={<PlusIcon size={13} />}
                    onClick={() => setProjectDialog("new")}
                    disabled={isBusy || rebootingVm}
                  >
                    New project
                  </Button>
                  <Button
                    icon={<UploadIcon size={13} />}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Import files
                  </Button>
                </div>
              </Panel>
            ),
            code: (
              <Panel className="min-h-0 flex-1">
                <div className="min-h-0 flex-1">{editorPane}</div>
                {examplesNotice}
                <div className="flex shrink-0 items-center gap-1.5 border-t border-border p-2">
                  <Button
                    icon={<CheckIcon size={13} />}
                    disabled={!mobileCanAct}
                    onClick={() => void runMobileAction("build")}
                  >
                    Verify
                  </Button>
                  <Button
                    variant="primary"
                    icon={<PlayIcon size={11} />}
                    disabled={!canRunPrebuilt && !mobileCanAct}
                    onClick={() => void runMobileAction("run")}
                  >
                    Run in Simulator
                  </Button>
                  <span
                    className={cx(
                      "min-w-0 flex-1 truncate text-right text-xs",
                      mobileStatus.className,
                    )}
                  >
                    {mobileStatus.text}
                  </span>
                </div>
              </Panel>
            ),
            simulator:
              simulator.loaded || mobileTab === "simulator" ? (
                <Panel className="min-h-0 flex-1">
                  {simulatorPane(
                    <span className="flex items-center gap-1.5">
                      Simulator
                      <Badge
                        tone="warn"
                        title="Still in development: expect missing parts and bugs."
                      >
                        Alpha
                      </Badge>
                    </span>,
                  )}
                </Panel>
              ) : null,
            output: bottomDrawer,
          }}
        />
      ) : (
        <>
          {/* 40px title bar */}
          <header className="grid h-10 shrink-0 grid-cols-[1fr_minmax(220px,440px)_1fr] items-center gap-2 bg-chrome px-2.5">
            <div className="flex min-w-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setShowStart(true)}
                title="Start screen"
                className="mr-1 flex h-7 items-center gap-1.5 rounded-ctl px-1.5 text-ui font-semibold text-fg-bright hover:bg-hover"
              >
                <ChipIcon size={16} className="text-accent-fg" />
                <span className="whitespace-nowrap">embed-ide</span>
              </button>

              <IconButton
                label="New project"
                onClick={() => setProjectDialog("new")}
                disabled={isBusy || rebootingVm}
              >
                <PlusIcon size={15} />
              </IconButton>

              <Button
                variant="ghost"
                icon={<FolderOpenIcon size={13} />}
                onClick={() => void handleOpenLocalFolder()}
                title={
                  caps?.hasDirectoryPicker
                    ? "Mount a local project folder (live disk sync)"
                    : "Import a project folder from your computer"
                }
              >
                Open Folder
              </Button>

              <Button
                variant="ghost"
                icon={<UploadIcon size={13} />}
                onClick={() => fileInputRef.current?.click()}
                title="Import one or more files from your computer into the workspace"
              >
                <span className="hidden sm:inline">Open File</span>
              </Button>

              <Button
                variant="ghost"
                icon={shareCopied ? <CheckIcon size={13} /> : <ShareIcon size={13} />}
                onClick={() => void handleShare()}
                disabled={workspace instanceof RestoringWorkspacePlaceholder}
                title="Copy a link to this project (stored in the URL fragment, never sent to a server)"
              >
                {shareCopied ? "Copied" : "Share"}
              </Button>

              {workspace.isLocal && typeof window.showOpenFilePicker === "function" && (
                <Button variant="ghost" onClick={() => void handleLinkPlatformIOConfig()}>
                  Link platformio.ini
                </Button>
              )}

              {recentRecord && !workspace.isLocal && !needsLocalReconnect && (
                <Button
                  variant="secondary"
                  className="truncate"
                  onClick={() => void handleReconnectRecent()}
                >
                  Reconnect {recentRecord.name}
                </Button>
              )}

              {(workspace.isLocal || workspace.id.startsWith("imported:")) && (
                <Button variant="ghost" onClick={() => void handleSwitchToStarter()}>
                  Starter
                </Button>
              )}
            </div>

            {/* Centered command center */}
            <button
              type="button"
              onClick={() => {
                setQuickQuery("");
                setQuickOpen(true);
              }}
              className="flex h-7 w-full items-center justify-center gap-2 rounded-md border border-border-strong bg-white/[0.03] px-3 text-xs text-fg-muted transition-colors hover:bg-white/[0.06]"
              title="Quick Open File (Ctrl/⌘+P)"
            >
              <SearchIcon size={12} />
              <span className="truncate">
                {workspace.label} —{" "}
                <strong className="font-medium text-fg">{activeFileName}</strong>
              </span>
              <kbd className="rounded-ctl border border-border-strong px-1 font-mono text-[10px] text-fg-muted">
                ⌘P
              </kbd>
            </button>

            {/* VM telemetry + layout toggles */}
            <div className="flex items-center justify-end gap-1">
              <GitHubStarButton />
              <IconButton
                label={
                  canTour
                    ? "Ask Pin for a tour"
                    : pin.phase === "hidden"
                      ? "Show Pin"
                      : "Pin’s tour needs an Arduino AVR board"
                }
                disabled={!canTour && pin.phase !== "hidden"}
                onClick={() => {
                  if (pin.phase === "hidden") pin.show();
                  if (canTour) setAskingTour(true);
                }}
              >
                <span className="w-4">
                  <Pin pointing={false} />
                </span>
              </IconButton>
              <IconButton
                data-pin="settings"
                label="Build tools settings"
                onClick={() => setSettingsOpen(true)}
              >
                <SettingsIcon size={15} />
              </IconButton>
              <IconButton
                label="Toggle Primary Sidebar (Ctrl/⌘+B)"
                active={showPrimarySidebar}
                onClick={() => setShowPrimarySidebar((v) => !v)}
              >
                <SidebarLeftIcon size={15} />
              </IconButton>
              <IconButton
                label="Toggle Bottom Panel (Ctrl/⌘+J)"
                active={showBottomPanel}
                onClick={() => setShowBottomPanel((v) => !v)}
              >
                <PanelBottomIcon size={15} />
              </IconButton>
              <IconButton
                data-pin="inspector"
                label="Toggle Hardware Inspector (Ctrl/⌘+Alt+B)"
                active={showRightInspector}
                onClick={() => setShowRightInspector((v) => !v)}
              >
                <SidebarRightIcon size={15} />
              </IconButton>
            </div>
          </header>

          {needsLocalReconnect && recentRecord && !workspace.isLocal && (
            <div className="mx-1.5 mb-1.5 flex shrink-0 items-center justify-between gap-3 rounded-ctl border border-accent/30 bg-accent/10 px-3 py-1.5 text-xs text-fg">
              <span>
                Local folder{" "}
                <strong className="font-semibold text-fg-bright">{recentRecord.name}</strong> needs
                permission to remount after refresh.
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant="primary"
                  className="h-6"
                  onClick={() => void handleReconnectRecent()}
                >
                  Reconnect {recentRecord.name}
                </Button>
                <Button
                  variant="secondary"
                  className="h-6"
                  onClick={() => void handleSwitchToStarter()}
                >
                  Use Starter
                </Button>
              </div>
            </div>
          )}

          {browserNotice}

          {statusBanner}

          {/* Body: floating panels on the chrome */}
          <div ref={bodyRef} className="flex min-h-0 flex-1 gap-1.5 px-1.5">
            {/* Primary sidebar */}
            {showPrimarySidebar && (
              <Panel style={{ width: `${primarySidebarWidth}px` }} className="relative shrink-0">
                <ResizeSash
                  edge="right"
                  size={primarySidebarWidth}
                  min={200}
                  max={() =>
                    Math.max(
                      200,
                      Math.min(
                        480,
                        (bodyRef.current?.clientWidth ?? window.innerWidth) -
                          (showRightInspector ? rightInspectorWidth : 0) -
                          320 -
                          24,
                      ),
                    )
                  }
                  onResize={setPrimarySidebarWidth}
                  title="Drag to resize sidebar"
                />
                <div className="flex h-[38px] shrink-0 items-center gap-1 px-2">
                  <IconButton
                    label="Explorer"
                    active={sidebarMode === "explorer"}
                    onClick={() => setSidebarMode("explorer")}
                  >
                    <FilesIcon size={16} />
                  </IconButton>
                  <IconButton
                    label="Library Manager"
                    onClick={() => openLibraryManager()}
                    disabled={Boolean(cargoManifest) || isBusy || rebootingVm || showConfigPrompt}
                  >
                    <LibraryIcon size={16} />
                  </IconButton>
                  <IconButton
                    label="Search Workspace"
                    active={sidebarMode === "search"}
                    onClick={() => setSidebarMode("search")}
                  >
                    <SearchIcon size={15} />
                  </IconButton>
                </div>
                {fileTreePane}
              </Panel>
            )}

            {/* Center: editor + resizable bottom drawer */}
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Panel className="min-h-0 flex-1">
                <div className="min-h-0 flex-1">{editorPane}</div>
                {examplesNotice}
              </Panel>

              {showBottomPanel && bottomDrawer}
            </div>

            {/* Right: hardware inspector */}
            {showRightInspector && (
              <Panel style={{ width: `${rightInspectorWidth}px` }} className="relative shrink-0">
                <ResizeSash
                  edge="left"
                  size={rightInspectorWidth}
                  min={260}
                  max={() =>
                    Math.max(
                      260,
                      Math.min(
                        520,
                        (bodyRef.current?.clientWidth ?? window.innerWidth) -
                          (showPrimarySidebar ? primarySidebarWidth : 0) -
                          320 -
                          24,
                      ),
                    )
                  }
                  onResize={setRightInspectorWidth}
                  title="Drag to resize right sidebar"
                />
                <div
                  className={cx(
                    "h-full min-h-0 flex-col",
                    rightTab === "hardware" ? "flex" : "hidden",
                  )}
                >
                  <HardwareInspectorPane
                    headerTitle={rightTabs}
                    onClose={() => setShowRightInspector(false)}
                    cargoManifest={cargoManifest}
                    boardResolution={boardResolution}
                    onChangeBoard={(fqbn) => void handleChangeBoard(fqbn)}
                    onSaveSketchYaml={() => void handleSaveSketchYaml().catch(reportDocumentError)}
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
                    isStoppingBuild={stoppingBuild}
                    onBuild={() => void handleBuild()}
                    onStopBuild={handleStopBuild}
                    onBuildAndFlash={() => void handleBuildAndFlash()}
                    memoryUsage={memoryUsage}
                    lastBuildSummary={lastBuildSummary}
                    uploadState={uploadState}
                    vmError={vmProblem}
                    bootStatus={bootWaitStatus}
                    onRetryBoot={() => void rebootVm(machineSettings)}
                    onOpenSettings={() => setSettingsOpen(true)}
                    platformio={
                      pioProject
                        ? {
                            project: pioProject,
                            activeEnv: activePioEnv,
                            analysis: activePioAnalysis,
                            onSelectEnv: setSelectedPioEnv,
                            ...(boardResolution.source === "saved-preference"
                              ? {
                                  onResetBoardToPlatformIO: () =>
                                    void handleResetBoardToPlatformIO(),
                                }
                              : {}),
                          }
                        : null
                    }
                    buildBlockedReason={buildBlockedReason}
                    flashBlockedReason={flashReason}
                  />
                </div>
                {/* Stays mounted while the Hardware tab shows so the stage keeps its state. */}
                {(rightTab === "simulator" || simulator.loaded) && (
                  <div
                    className={cx(
                      "h-full min-h-0 flex-col",
                      rightTab === "simulator" ? "flex" : "hidden",
                    )}
                  >
                    {simulatorPane(rightTabs, () => setShowRightInspector(false))}
                  </div>
                )}
              </Panel>
            )}
          </div>

          {/* 24px status bar */}
          <footer className="flex h-6 shrink-0 items-center justify-between bg-chrome px-1.5 text-xs text-fg-muted">
            <div className="flex h-full items-center gap-0.5">
              {runtimeState.status !== "ready" && (
                <button
                  type="button"
                  onClick={() => {
                    setShowBottomPanel(true);
                    setBottomTab("build");
                  }}
                  className={cx(statusChip, vmProblem && "text-err")}
                  title={vmProblem ?? runtimeState.stageLabel}
                >
                  {bootWaitStatus ? (
                    <WaitStatus status={bootWaitStatus} compact />
                  ) : (
                    <>
                      <StatusDot
                        tone={vmProblem ? "err" : vmTone}
                        pulse={!vmProblem && vmTone === "warn"}
                      />
                      <span>
                        {runtimeState.status === "error"
                          ? "Build tools failed"
                          : vmStopped
                            ? "Build tools stopped"
                            : "Starting build tools"}
                      </span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setSidebarMode("explorer");
                  setShowPrimarySidebar(true);
                }}
                className={statusChip}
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
                className={cx(statusChip, "gap-2")}
                title="Show Compiler Problems"
              >
                <span className="inline-flex items-center gap-1">
                  <ErrorCircleIcon size={12} className={errorCount > 0 ? "text-err" : ""} />
                  <span>{errorCount}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <WarningIcon size={12} className={warningCount > 0 ? "text-warn" : ""} />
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
                  className={cx(
                    statusChip,
                    "hidden sm:inline-flex",
                    lastBuildSummary.ok ? "text-ok" : "text-err",
                  )}
                >
                  {lastBuildSummary.ok ? "✓ Built" : "✗ Failed"}{" "}
                  {(lastBuildSummary.durationMs / 1000).toFixed(1)}s
                </button>
              )}
            </div>

            <div className="flex h-full items-center gap-0.5">
              <span className="hidden px-1.5 md:inline">
                Ln {cursorPos.line}, Col {cursorPos.column}
              </span>
              <span className="hidden px-1.5 lg:inline">Spaces: 2</span>
              <span className="hidden px-1.5 lg:inline">UTF-8</span>
              <span className="px-1.5">{detectLanguageLabel(activePath)}</span>

              <button
                type="button"
                onClick={() => setShowRightInspector((v) => !v)}
                className={statusChip}
                title="Toggle Hardware Inspector"
              >
                {"{ }"} {cargoManifest ? RP2040_ZERO_BOARD.name : boardResolution.fqbn}
              </button>

              <button
                type="button"
                disabled={!canFlashHardware || busyAction !== null || isConnectingBoard}
                onClick={() =>
                  void (!boardInfo && !caps?.canUseWebSerial && caps?.canUseWebUsb
                    ? handleConnectUsb()
                    : handleConnectBoard())
                }
                className={cx(
                  "hidden md:inline-flex",
                  statusChip,
                  "disabled:opacity-40",
                  boardInfo && "bg-accent text-fg-bright hover:bg-accent-hover",
                )}
                title={flashReason ?? "Connect or disconnect board (Web Serial / Direct USB)"}
              >
                {boardInfo ? (
                  <>
                    <PlugIcon size={12} />
                    {boardInfo.portPath}
                  </>
                ) : (
                  "Connect board"
                )}
              </button>
            </div>
          </footer>
        </>
      )}

      {!isNarrow && showStart && pin.offering && (
        <PinOffer onAccept={() => void acceptPinTour()} onDecline={pin.skip} onClose={pin.close} />
      )}
      {!isNarrow && !showStart && askingTour && canTour && pin.phase === "idle" && (
        <PinOffer
          message="Want me to walk you through this sketch? I’ll show you Verify and the simulator."
          acceptLabel="Start the tour"
          declineLabel="Not now"
          onAccept={startTour}
          onDecline={() => setAskingTour(false)}
          onClose={() => {
            setAskingTour(false);
            pin.close();
          }}
        />
      )}
      {/* The companion also stands in when a tour step can't show here, so Pin never vanishes. */}
      {!isNarrow &&
        !(showStart && pin.offering) &&
        !(!showStart && askingTour && canTour && pin.phase === "idle") &&
        (pin.phase === "idle" || (pin.phase !== "hidden" && (showStart || !canTour))) && (
          <PinCompanion onClose={pin.close} />
        )}
      {canTour &&
        !showStart &&
        !projectDialog &&
        busyAction !== "flash" &&
        pin.phase !== "idle" &&
        pin.phase !== "hidden" && (
          <PinGuide
            guide={pin}
            // Pin already greeted with the boot line on the start screen, so the tour skips it.
            tools={vmProblem ? "failed" : "ready"}
            inspector={showRightInspector ? rightTab : "closed"}
            building={busyAction === "build"}
            failed={lastBuildSummary?.target === uploadTarget && !lastBuildSummary.ok}
            hasBuild={Boolean(simulatableBuild)}
            buildOutputVisible={showBottomPanel && bottomTab === "build"}
            simulatorLoaded={simulator.loaded}
            simulatorError={Boolean(simulator.error)}
          />
        )}

      {/* Quick Open Overlay (Ctrl/⌘+P) */}
      {quickOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-14"
          onClick={() => setQuickOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-card border border-border-strong bg-raised shadow-popover"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-border px-3 py-2">
              <SearchIcon size={14} className="text-fg-muted" />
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
                className="flex-1 bg-transparent text-ui text-fg-bright outline-none placeholder:text-fg-dim"
              />
              <IconButton label="Close" onClick={() => setQuickOpen(false)}>
                <CloseIcon size={13} />
              </IconButton>
            </div>
            <div className="max-h-72 overflow-y-auto py-1">
              {quickMatches.length === 0 ? (
                <div className="px-3 py-2 text-xs text-fg-muted">No matching files</div>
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
                        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-list-active hover:text-fg-bright"
                      >
                        <span className="flex items-center gap-2 truncate">
                          <span
                            className={`rounded-ctl px-1 py-0.5 font-mono text-[9px] font-bold leading-none ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          <span className="truncate font-medium">{name}</span>
                        </span>
                        <span className="truncate font-mono text-[11px] text-fg-muted">{p}</span>
                      </button>
                    );
                  })}
                  {quickMatches.length > MAX_QUICK_OPEN_RESULTS && (
                    <div className="border-t border-border px-3 py-1.5 text-[11px] text-fg-muted">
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
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = "";
          if (picked) void handleImportZip(picked);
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
        className="m-auto w-[min(26rem,calc(100%-2rem))] rounded-card border border-border-strong bg-raised p-5 text-fg shadow-popover backdrop:bg-black/60"
      >
        <h2 id="platformio-config-title" className="text-base font-semibold text-fg-bright">
          Link PlatformIO config
        </h2>
        <p className="mt-2 text-ui">
          The browser blocked the check for platformio.ini. If this is a PlatformIO project, select
          its original config file to keep working in the mounted folder.
        </p>
        {configPromptError && (
          <p role="alert" className="mt-3 text-ui text-err">
            {configPromptError}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={dismissConfigPrompt}>
            Later
          </Button>
          <Button variant="primary" onClick={() => void handleLinkPlatformIOConfig()}>
            Select platformio.ini
          </Button>
        </div>
      </dialog>

      {projectDialog === "new" && (
        <NewProjectDialog
          onClose={() => setProjectDialog(null)}
          onCreate={handleCreateProject}
          canSelectFolder={typeof window.showDirectoryPicker === "function"}
        />
      )}
      {projectDialog === "libraries" && (
        <LibraryManagerDialog
          projectLabel={workspace.label}
          kind={pioProject ? "platformio" : "arduino"}
          environment={activePioEnv?.name}
          dependencies={activePioEnv?.libDeps ?? []}
          installed={arduinoLibraries}
          initialQuery={libraryQuery}
          unavailableReason={
            pioProject
              ? activePioEnv
                ? undefined
                : "Select a valid PlatformIO environment to add libraries."
              : isVmReady
                ? undefined
                : "Wait for the project to mount before installing libraries."
          }
          onAdd={handleAddLibrary}
          onClose={() => setProjectDialog(null)}
        />
      )}

      {firmwareToSave && (
        <SaveUf2Dialog
          firmware={firmwareToSave}
          onClose={() => setFirmwareToSave(null)}
          onSaved={() => setStatusNotice(`Saved ${firmwareToSave.filename}.`)}
        />
      )}

      <UnkernelSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        currentSettings={machineSettings}
        runtimeState={runtimeState}
        caps={caps}
        busy={isBusy || rebootingVm}
        onShowPin={
          !isNarrow && !canTour && pin.phase !== "idle"
            ? () => {
                setSettingsOpen(false);
                pin.show();
              }
            : undefined
        }
        onReplayTour={
          canTour
            ? () => {
                setSettingsOpen(false);
                startTour();
              }
            : undefined
        }
        onOpenShell={() => {
          setSettingsOpen(false);
          setShowBottomPanel(true);
          setBottomTab("shell");
        }}
        onReportProblem={openReportDialog}
        onApplyAndReboot={(next) => void handleApplyMachineSettings(next)}
      />
      {reportContext && (
        <ReportIssueDialog report={reportContext} onClose={() => setReportContext(null)} />
      )}
    </div>
  );
}
