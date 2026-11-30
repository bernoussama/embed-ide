import { lazy, Suspense } from "react";
import { CheckIcon, CloseIcon, DownloadIcon, fileExtensionBadge, PlayIcon } from "./icons.tsx";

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
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onChangeContent: (path: string, value: string) => void;
  onSaveFile: (path: string) => void;
  onResolveConflict: (path: string, action: "reload" | "keep") => void;
  onCursorChange?: (pos: { line: number; column: number }) => void;
  canBuild?: boolean;
  canFlash?: boolean;
  busyAction?: "build" | "flash" | null;
  onBuild?: () => void;
  onBuildAndFlash?: () => void;
  onDownloadFile?: (tab: EditorTab) => void;
}

function InstantCodeFallback({ tab }: { tab: EditorTab | null }) {
  if (!tab) return null;
  const lines = tab.content.split(/\r?\n/);
  return (
    <div
      aria-busy="true"
      className="h-full w-full overflow-auto bg-[#1f1f1f] pt-[10px] font-mono text-[13px] leading-[20px] text-[#cccccc] select-text"
    >
      <div className="min-w-fit">
        {lines.map((line, index) => (
          <div key={index} className="flex">
            <span className="w-[58px] shrink-0 pr-[18px] text-right text-[#6e7681] select-none">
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
  onSelectTab,
  onCloseTab,
  onChangeContent,
  onSaveFile,
  onResolveConflict,
  onCursorChange,
  canBuild = false,
  canFlash = false,
  busyAction = null,
  onBuild,
  onBuildAndFlash,
  onDownloadFile,
}: MonacoEditorPaneProps) {
  const activeTab = tabs.find((t) => t.path === activePath) ?? null;
  const breadcrumbSegments = activeTab
    ? activeTab.path.split("/").filter(Boolean)
    : [];

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#1f1f1f]">
      {/* 35px VS Code Dark Modern Editor Tab Strip */}
      <div className="flex h-[35px] shrink-0 items-stretch justify-between border-b border-[#2b2b2b] bg-[#181818]">
        <div className="flex min-w-0 items-stretch overflow-x-auto">
          {tabs.length === 0 ? (
            <span className="flex items-center px-3 text-xs text-[#8b949e]">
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
                  className={`group flex h-[35px] shrink-0 items-center gap-1.5 border-r border-[#2b2b2b] border-t-2 px-3 text-[12.5px] transition ${
                    isActive
                      ? "border-t-[#0078d4] bg-[#1f1f1f] text-white"
                      : "border-t-transparent bg-[#181818] text-[#969696] hover:bg-[#1d1d1d] hover:text-[#cccccc]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectTab(tab.path)}
                    className="flex items-center gap-1.5"
                  >
                    <span
                      className={`rounded px-1 py-0.5 font-mono text-[9px] font-bold leading-none ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                    <span>{tab.name}</span>
                    {isDirty && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-amber-400"
                        title="Unsaved edits"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onCloseTab(tab.path)}
                    className={`rounded p-0.5 text-[#8b949e] hover:bg-[#333333] hover:text-white ${
                      isActive ? "opacity-90" : "opacity-0 group-hover:opacity-100"
                    }`}
                    aria-label={`Close ${tab.name}`}
                  >
                    <CloseIcon size={12} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Editor Title Actions (top-right VS Code style) */}
        <div className="flex shrink-0 items-center gap-1 px-2">
          {activeTab && onDownloadFile && (
            <button
              type="button"
              onClick={() => onDownloadFile(activeTab)}
              className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] text-[#cccccc] hover:bg-[#2a2d2e] hover:text-white"
              title="Download active file to computer"
            >
              <DownloadIcon size={13} />
              <span className="hidden sm:inline">Download</span>
            </button>
          )}
          {activeTab && activeTab.content !== activeTab.savedContent && (
            <button
              type="button"
              onClick={() => onSaveFile(activeTab.path)}
              className="rounded border border-[#3c3c3c] bg-[#2a2d2e] px-2 py-0.5 text-[11.5px] font-medium text-[#cccccc] hover:bg-[#373a3d] hover:text-white"
              title="Save active file (Ctrl/⌘S)"
            >
              Save
            </button>
          )}
          {onBuild && (
            <button
              type="button"
              disabled={!canBuild || busyAction !== null}
              onClick={onBuild}
              className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] font-medium text-[#cccccc] hover:bg-[#2a2d2e] hover:text-white disabled:opacity-40"
              title="Verify / Build Sketch (Ctrl/⌘+Shift+B)"
            >
              <CheckIcon size={13} className="text-[#4ec9b0]" />
              <span>{busyAction === "build" ? "Building..." : "Verify"}</span>
            </button>
          )}
          {onBuildAndFlash && (
            <button
              type="button"
              disabled={!canFlash || busyAction !== null}
              onClick={onBuildAndFlash}
              className="inline-flex h-6 items-center gap-1 rounded bg-[#0078d4] px-2.5 text-[11.5px] font-medium text-white hover:bg-[#1c8ae6] disabled:opacity-40"
              title="Compile and flash board over Web Serial"
            >
              <PlayIcon size={11} />
              <span>{busyAction === "flash" ? "Flashing..." : "Build & Flash"}</span>
            </button>
          )}
        </div>
      </div>

      {/* 22px Breadcrumbs Bar */}
      <div className="flex h-[22px] shrink-0 items-center gap-1.5 border-b border-[#242424] bg-[#1f1f1f] px-3 text-[11.5px] text-[#8b949e]">
        <span className="truncate">{workspaceLabel}</span>
        {breadcrumbSegments.map((seg, idx) => (
          <span key={`${seg}-${idx}`} className="flex items-center gap-1.5">
            <span className="opacity-50">›</span>
            <span className={idx === breadcrumbSegments.length - 1 ? "text-[#cccccc]" : ""}>
              {seg}
            </span>
          </span>
        ))}
      </div>

      {activeTab?.externalConflict && (
        <div className="flex items-center justify-between border-b border-amber-500/30 bg-amber-950/50 px-3 py-1.5 text-xs text-amber-200">
          <span>
            <strong>{activeTab.path}</strong> changed on disk while you have unsaved edits.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onResolveConflict(activeTab.path, "reload")}
              className="rounded bg-amber-500/20 px-2 py-0.5 font-medium text-amber-100 hover:bg-amber-500/30"
            >
              Reload from disk
            </button>
            <button
              type="button"
              onClick={() => onResolveConflict(activeTab.path, "keep")}
              className="rounded bg-[#2a2d2e] px-2 py-0.5 text-[#cccccc] hover:bg-[#373a3d]"
            >
              Keep mine
            </button>
          </div>
        </div>
      )}

      <div className="relative min-h-0 flex-1 bg-[#1f1f1f]">
        <Suspense fallback={<InstantCodeFallback tab={activeTab} />}>
          <MonacoCanvas
            tabs={tabs}
            activePath={activePath}
            hasActiveTab={activeTab !== null}
            onChangeContent={onChangeContent}
            onSaveFile={onSaveFile}
            onCursorChange={onCursorChange}
          />
        </Suspense>
        {!activeTab && (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 text-sm text-[#8b949e]">
            <span>Open a file in the Explorer or press ⌘P to open a sketch file.</span>
          </div>
        )}
      </div>
    </div>
  );
}
