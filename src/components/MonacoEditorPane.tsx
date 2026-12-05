import { lazy, Suspense } from "react";
import type { CppProjectContext, CppSourceAccess } from "../editor/cpp-index.ts";
import type { KernelHandle } from "unkernel/web";
import { Button, cx, IconButton } from "../ui/primitives.tsx";
import { CheckIcon, ChevronRightIcon, CloseIcon, DownloadIcon, fileExtensionBadge, PlayIcon, SaveIcon, StopIcon } from "./icons.tsx";

const MonacoCanvas = lazy(() => import("./MonacoCanvas.tsx"));

export interface EditorTab {
  path: string;
  name: string;
  content: string;
  savedContent: string;
  externalConflict: boolean;
}

interface MonacoEditorPaneProps {
  tabs: readonly EditorTab[];
  activePath: string | null;
  workspaceLabel: string;
  arduinoProjectDir: string | null;
  cppProject: CppProjectContext;
  getSourceAccess: () => CppSourceAccess;
  getKernel: () => KernelHandle | null;
  getTargetFamily: () => "avr" | "esp32" | null;
  onStatus?: (message: string) => void;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onChangeContent: (path: string, value: string) => void;
  onSaveFile: (path: string) => void;
  onResolveConflict: (path: string, action: "reload" | "keep") => void;
  onCursorChange?: (pos: { line: number; column: number }) => void;
  canBuild?: boolean;
  canFlash?: boolean;
  busyAction?: "build" | "flash" | null;
  isStoppingBuild?: boolean;
  onBuild?: () => void;
  onStopBuild?: () => void;
  onBuildAndFlash?: () => void;
  onDownloadFile?: (tab: EditorTab) => void;
}

// Local floppy-disk glyph; icons.tsx has no save icon.
function InstantCodeFallback({ tab }: { tab: EditorTab | null }) {
  if (!tab) return null;
  const lines = tab.content.split(/\r?\n/);
  return (
    <div
      aria-busy="true"
      className="h-full w-full overflow-auto bg-card pt-[10px] font-mono text-[14px] leading-[22px] text-fg select-text"
    >
      <div className="min-w-fit">
        {lines.map((line, index) => (
          <div key={index} className="flex">
            <span className="w-[58px] shrink-0 pr-[18px] text-right text-fg-dim select-none">
              {index + 1}
            </span>
            <span className="pr-4 whitespace-pre">{line || " "}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MonacoEditorPane({
  tabs,
  activePath,
  workspaceLabel,
  arduinoProjectDir,
  cppProject,
  getSourceAccess,
  getKernel,
  getTargetFamily,
  onStatus,
  onSelectTab,
  onCloseTab,
  onChangeContent,
  onSaveFile,
  onResolveConflict,
  onCursorChange,
  canBuild = false,
  canFlash = false,
  busyAction = null,
  isStoppingBuild = false,
  onBuild,
  onStopBuild,
  onBuildAndFlash,
  onDownloadFile,
}: MonacoEditorPaneProps) {
  const activeTab = tabs.find((t) => t.path === activePath) ?? null;
  const breadcrumbSegments = activeTab
    ? activeTab.path.split("/").filter(Boolean)
    : [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 35px tab strip with editor actions on the right */}
      <div className="flex h-[35px] shrink-0 items-stretch justify-between border-b border-border bg-chrome/40">
        <div className="flex min-w-0 items-stretch overflow-x-auto">
          {tabs.length === 0 ? (
            <span className="flex items-center px-3 text-xs text-fg-muted">
              Select a file from the explorer
            </span>
          ) : (
            tabs.map((tab) => {
              const isActive = tab.path === activePath;
              const isDirty = tab.content !== tab.savedContent;
              const badge = fileExtensionBadge(tab.name);
              return (
                <div
                  key={tab.path}
                  className={cx(
                    "group relative flex h-[35px] shrink-0 items-center gap-1.5 border-r border-border px-3 text-ui",
                    isActive ? "bg-card text-fg-bright" : "text-fg-muted hover:text-fg",
                  )}
                >
                  {isActive && <span className="absolute inset-x-0 top-0 h-px bg-accent" />}
                  <button
                    type="button"
                    onClick={() => onSelectTab(tab.path)}
                    className="flex items-center gap-1.5"
                  >
                    <span
                      className={cx("rounded-ctl px-1 py-0.5 font-mono text-[9px] font-bold leading-none", badge.className)}
                    >
                      {badge.label}
                    </span>
                    <span>{tab.name}</span>
                    {isDirty && (
                      <span className="h-1.5 w-1.5 rounded-full bg-warn" title="Unsaved edits" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onCloseTab(tab.path)}
                    className={cx(
                      "rounded-ctl p-0.5 text-fg-muted hover:bg-white/10 hover:text-fg-bright",
                      !isActive && "opacity-0 group-hover:opacity-100",
                    )}
                    aria-label={`Close ${tab.name}`}
                  >
                    <CloseIcon size={12} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5 px-2">
          {activeTab && onDownloadFile && (
            <IconButton label="Download active file to computer" onClick={() => onDownloadFile(activeTab)}>
              <DownloadIcon size={14} />
            </IconButton>
          )}
          {activeTab && activeTab.content !== activeTab.savedContent && (
            <IconButton label="Save active file (Ctrl/⌘S)" onClick={() => onSaveFile(activeTab.path)}>
              <SaveIcon size={14} />
            </IconButton>
          )}
          {busyAction === "build" && onStopBuild ? (
            <IconButton
              label={isStoppingBuild ? "Stopping build…" : "Stop build"}
              disabled={isStoppingBuild}
              onClick={onStopBuild}
              className="text-err hover:text-err"
            >
              <StopIcon size={13} />
            </IconButton>
          ) : (
            onBuild && (
              <IconButton
                label="Verify (Ctrl/⌘+Shift+B)"
                disabled={!canBuild || busyAction !== null}
                onClick={onBuild}
              >
                <CheckIcon size={14} />
              </IconButton>
            )
          )}
          {onBuildAndFlash && (
            <IconButton
              label={busyAction === "flash" ? "Flashing…" : "Compile and flash board"}
              disabled={!canFlash || busyAction !== null}
              onClick={onBuildAndFlash}
              className={cx("text-ok hover:text-ok", busyAction === "flash" && "animate-pulse")}
            >
              <PlayIcon size={13} />
            </IconButton>
          )}
        </div>
      </div>

      {/* 22px breadcrumbs */}
      <div className="flex h-[22px] shrink-0 items-center gap-1 border-b border-border px-3 text-xs text-fg-muted">
        <span className="truncate">{workspaceLabel}</span>
        {breadcrumbSegments.map((seg, idx) => (
          <span key={`${seg}-${idx}`} className="flex items-center gap-1">
            <ChevronRightIcon size={12} className="opacity-60" />
            <span className={idx === breadcrumbSegments.length - 1 ? "text-fg" : undefined}>{seg}</span>
          </span>
        ))}
      </div>

      {activeTab?.externalConflict && (
        <div className="flex items-center justify-between gap-3 border-b border-warn/30 bg-warn/10 px-3 py-1.5 text-xs text-fg">
          <span>
            <strong>{activeTab.path}</strong> changed on disk while you have unsaved edits.
          </span>
          <div className="flex items-center gap-2">
            <Button variant="primary" onClick={() => onResolveConflict(activeTab.path, "reload")}>
              Reload from disk
            </Button>
            <Button onClick={() => onResolveConflict(activeTab.path, "keep")}>Keep mine</Button>
          </div>
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        <Suspense fallback={<InstantCodeFallback tab={activeTab} />}>
          <MonacoCanvas
            tabs={tabs}
            activePath={activePath}
            hasActiveTab={activeTab !== null}
            arduinoProjectDir={arduinoProjectDir}
            cppProject={cppProject}
            getSourceAccess={getSourceAccess}
            getKernel={getKernel}
            getTargetFamily={getTargetFamily}
            onStatus={onStatus}
            onChangeContent={onChangeContent}
            onSaveFile={onSaveFile}
            onCursorChange={onCursorChange}
          />
        </Suspense>
        {!activeTab && (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 text-ui text-fg-muted">
            <span>Open a file in the Explorer or press ⌘P to open a sketch file.</span>
          </div>
        )}
      </div>
    </div>
  );
}
