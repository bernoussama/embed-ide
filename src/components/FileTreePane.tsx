import { useEffect, useRef, useState } from "react";
import type { WorkspaceEntry } from "../fs/workspace.ts";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  fileExtensionBadge,
  FolderOpenIcon,
  PlusIcon,
  RefreshIcon,
  UploadIcon,
} from "./icons.tsx";
import type { EditorTab } from "./MonacoEditorPane.tsx";

export interface WorkspaceSearchHit {
  path: string;
  line: number;
  text: string;
}

interface FileTreePaneProps {
  mode: "explorer" | "search";
  workspaceId: string;
  workspaceKind: "local" | "imported" | "starter";
  workspaceLabel: string;
  entries: readonly WorkspaceEntry[];
  openTabs: readonly EditorTab[];
  activePath: string | null;
  hasDirectoryPicker: boolean;
  onOpenFolder: () => void;
  onImportFilesClick: () => void;
  onDropFiles: (files: readonly File[]) => void;
  onSelectFile: (path: string) => void;
  onCloseTab: (path: string) => void;
  onCreateFile: (path: string) => Promise<void>;
  onRefresh: () => void;
  onSearchWorkspace: (query: string) => Promise<WorkspaceSearchHit[]>;
}

const MAX_VISIBLE_DIR_CHILDREN = 200;

function TreeNode({
  entry,
  depth,
  activePath,
  expanded,
  showAllDirs,
  onToggleDir,
  onShowMoreDir,
  onSelectFile,
}: {
  entry: WorkspaceEntry;
  depth: number;
  activePath: string | null;
  expanded: ReadonlySet<string>;
  showAllDirs: ReadonlySet<string>;
  onToggleDir: (path: string) => void;
  onShowMoreDir: (path: string) => void;
  onSelectFile: (path: string) => void;
}) {
  const isDir = entry.type === "dir";
  const isOpen = expanded.has(entry.path);
  const isSelected = activePath === entry.path;
  const badge = isDir ? null : fileExtensionBadge(entry.name);
  const allChildren = entry.children ?? [];
  const showAll = showAllDirs.has(entry.path);
  const visibleChildren =
    showAll || allChildren.length <= MAX_VISIBLE_DIR_CHILDREN
      ? allChildren
      : allChildren.slice(0, MAX_VISIBLE_DIR_CHILDREN);
  const hiddenCount = allChildren.length - visibleChildren.length;

  return (
    <div>
      <button
        type="button"
        onClick={() => (isDir ? onToggleDir(entry.path) : onSelectFile(entry.path))}
        style={{ paddingLeft: `${10 + depth * 12}px` }}
        className={`flex h-[23px] w-full items-center gap-1.5 pr-2 text-left text-[12.5px] transition ${
          isSelected
            ? "bg-[#04395e] text-white outline outline-1 -outline-offset-1 outline-[#0078d4]"
            : "text-[#cccccc] hover:bg-[#2a2d2e]"
        }`}
      >
        <span className="flex w-3.5 shrink-0 items-center justify-center text-[#8b949e]">
          {isDir ? (
            isOpen ? (
              <ChevronDownIcon size={12} />
            ) : (
              <ChevronRightIcon size={12} />
            )
          ) : badge ? (
            <span className={`rounded px-0.5 font-mono text-[8.5px] font-bold leading-none ${badge.className}`}>
              {badge.label}
            </span>
          ) : null}
        </span>
        <span className={`truncate ${isDir ? "font-medium text-[#e2e8f0]" : ""}`}>
          {entry.name}
        </span>
      </button>
      {isDir && isOpen && entry.children && (
        <div>
          {visibleChildren.map((child) => (
            <TreeNode
              key={child.path}
              entry={child}
              depth={depth + 1}
              activePath={activePath}
              expanded={expanded}
              showAllDirs={showAllDirs}
              onToggleDir={onToggleDir}
              onShowMoreDir={onShowMoreDir}
              onSelectFile={onSelectFile}
            />
          ))}
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => onShowMoreDir(entry.path)}
              style={{ paddingLeft: `${10 + (depth + 1) * 12}px` }}
              className="flex h-[22px] w-full items-center pr-2 text-left text-[11px] text-[#6cb6ff] hover:bg-[#2a2d2e]"
            >
              Show {hiddenCount} more items...
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function FileTreePane({
  mode,
  workspaceId,
  workspaceKind,
  workspaceLabel,
  entries,
  openTabs,
  activePath,
  hasDirectoryPicker,
  onOpenFolder,
  onImportFilesClick,
  onDropFiles,
  onSelectFile,
  onCloseTab,
  onCreateFile,
  onRefresh,
  onSearchWorkspace,
}: FileTreePaneProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const topDirs = entries.filter((e) => e.type === "dir");
    const totalDirectChildren = topDirs.reduce((sum, d) => sum + (d.children?.length ?? 0), 0);
    if (topDirs.length <= 4 && totalDirectChildren <= 60) {
      return new Set(topDirs.map((d) => d.path));
    }
    return new Set();
  });
  const [showAllDirs, setShowAllDirs] = useState<Set<string>>(() => new Set());
  const prevWorkspaceIdRef = useRef(workspaceId);
  const autoExpandedForRef = useRef<string | null>(entries.length > 0 ? workspaceId : null);
  const [openEditorsExpanded, setOpenEditorsExpanded] = useState(true);
  const [workspaceExpanded, setWorkspaceExpanded] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newPath, setNewPath] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<WorkspaceSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);

  // Reset expansion state cleanly when switching workspaces.
  useEffect(() => {
    if (prevWorkspaceIdRef.current !== workspaceId) {
      prevWorkspaceIdRef.current = workspaceId;
      autoExpandedForRef.current = null;
      setExpanded(new Set());
      setShowAllDirs(new Set());
    }
  }, [workspaceId]);

  // Auto-expand small top-level trees once per workspace load.
  useEffect(() => {
    if (entries.length === 0 || autoExpandedForRef.current === workspaceId) return;
    autoExpandedForRef.current = workspaceId;
    const topDirs = entries.filter((e) => e.type === "dir");
    const totalDirectChildren = topDirs.reduce((sum, d) => sum + (d.children?.length ?? 0), 0);
    if (topDirs.length <= 4 && totalDirectChildren <= 60) {
      setExpanded((prev) => {
        const next = new Set(prev);
        for (const d of topDirs) next.add(d.path);
        return next;
      });
    }
  }, [entries, workspaceId]);

  // Auto-expand ancestor folders of the active editor file.
  useEffect(() => {
    if (!activePath || !activePath.startsWith("/")) return;
    const segments = activePath.slice(1).split("/");
    if (segments.length <= 1) return;
    setExpanded((prev) => {
      let changed = false;
      const next = new Set(prev);
      let acc = "";
      for (let i = 0; i < segments.length - 1; i += 1) {
        acc += `/${segments[i]}`;
        if (!next.has(acc)) {
          next.add(acc);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activePath]);

  useEffect(() => {
    if (mode !== "search") return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchHits([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    void onSearchWorkspace(trimmed)
      .then((hits) => {
        if (!cancelled) setSearchHits(hits);
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, searchQuery, onSearchWorkspace]);

  const toggleDir = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const submitNewFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPath.trim();
    if (!trimmed) return;
    await onCreateFile(trimmed.startsWith("/") ? trimmed : `/${trimmed}`);
    setNewPath("");
    setCreating(false);
  };

  return (
    <aside
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          setDraggingOver(true);
        }
      }}
      onDragLeave={() => setDraggingOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingOver(false);
        if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
          onDropFiles(Array.from(e.dataTransfer.files));
        }
      }}
      className={`flex h-full min-h-0 w-[256px] shrink-0 flex-col border-r bg-[#181818] transition ${
        draggingOver ? "border-[#0078d4] ring-1 ring-inset ring-[#0078d4]" : "border-[#2b2b2b]"
      }`}
    >
      {/* 35px VS Code Sidebar Header */}
      <div className="flex h-[35px] shrink-0 items-center justify-between px-3 text-[11px] font-semibold tracking-wider text-[#cccccc]">
        <span>{mode === "explorer" ? "EXPLORER" : "SEARCH"}</span>
        {mode === "explorer" && (
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={onOpenFolder}
              className="rounded p-1 text-[#8b949e] hover:bg-[#2a2d2e] hover:text-white"
              title={
                hasDirectoryPicker
                  ? "Open Local Folder (live disk sync)"
                  : "Import Project Folder from Computer"
              }
            >
              <FolderOpenIcon size={14} />
            </button>
            <button
              type="button"
              onClick={onImportFilesClick}
              className="rounded p-1 text-[#8b949e] hover:bg-[#2a2d2e] hover:text-white"
              title="Import File(s) from Computer"
            >
              <UploadIcon size={14} />
            </button>
            <button
              type="button"
              onClick={() => setCreating((v) => !v)}
              className="rounded p-1 text-[#8b949e] hover:bg-[#2a2d2e] hover:text-white"
              title="New File"
            >
              <PlusIcon size={14} />
            </button>
            <button
              type="button"
              onClick={onRefresh}
              className="rounded p-1 text-[#8b949e] hover:bg-[#2a2d2e] hover:text-white"
              title="Refresh Explorer"
            >
              <RefreshIcon size={13} />
            </button>
          </div>
        )}
      </div>

      {mode === "search" ? (
        <div className="flex min-h-0 flex-1 flex-col border-t border-[#2b2b2b]">
          <div className="p-2.5">
            <input
              autoFocus
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search files (e.g. LED_BUILTIN, Serial)"
              className="h-7 w-full rounded border border-[#3c3c3c] bg-[#252526] px-2 text-xs text-white outline-none focus:border-[#0078d4]"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
            {!searchQuery.trim() ? (
              <div className="px-2 py-2 text-xs text-[#8b949e]">
                Type to search across workspace files.
              </div>
            ) : searching ? (
              <div className="px-2 py-2 text-xs text-[#8b949e]">Searching...</div>
            ) : searchHits.length === 0 ? (
              <div className="px-2 py-2 text-xs text-[#8b949e]">No results found.</div>
            ) : (
              searchHits.map((hit, idx) => (
                <button
                  key={`${hit.path}:${hit.line}:${idx}`}
                  type="button"
                  onClick={() => onSelectFile(hit.path)}
                  className="flex w-full flex-col gap-0.5 rounded px-2 py-1.5 text-left hover:bg-[#2a2d2e]"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#cccccc]">
                    <span className="truncate font-medium">{hit.path}</span>
                    <span className="shrink-0 font-mono text-[10px] text-[#8b949e]">
                      :{hit.line}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-[#8b949e]">
                    {hit.text.trim()}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* OPEN EDITORS Accordion */}
          <div className="border-t border-[#2b2b2b]">
            <button
              type="button"
              onClick={() => setOpenEditorsExpanded((v) => !v)}
              className="flex h-6 w-full items-center justify-between px-2 text-[11px] font-bold tracking-wide text-[#cccccc] hover:bg-[#202020]"
            >
              <span className="flex items-center gap-1">
                {openEditorsExpanded ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
                <span>OPEN EDITORS</span>
              </span>
              <span className="rounded-full bg-[#2b2b2b] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[#cccccc]">
                {openTabs.length}
              </span>
            </button>
            {openEditorsExpanded && openTabs.length > 0 && (
              <div className="max-h-36 overflow-y-auto py-0.5">
                {openTabs.map((tab) => {
                  const isActive = tab.path === activePath;
                  const isDirty = tab.content !== tab.savedContent;
                  const badge = fileExtensionBadge(tab.name);
                  return (
                    <div
                      key={tab.path}
                      className={`group flex h-[22px] items-center justify-between pr-2 pl-3 text-[12px] ${
                        isActive
                          ? "bg-[#04395e] text-white"
                          : "text-[#cccccc] hover:bg-[#2a2d2e]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectFile(tab.path)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        <span
                          className={`shrink-0 rounded px-0.5 font-mono text-[8.5px] font-bold leading-none ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        <span className="truncate">{tab.name}</span>
                        {isDirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onCloseTab(tab.path)}
                        className="rounded p-0.5 text-[#8b949e] opacity-0 group-hover:opacity-100 hover:bg-[#333333] hover:text-white"
                        aria-label={`Close ${tab.name}`}
                      >
                        <CloseIcon size={11} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* WORKSPACE FILES Accordion */}
          <div className="flex min-h-0 flex-1 flex-col border-t border-[#2b2b2b]">
            <button
              type="button"
              onClick={() => setWorkspaceExpanded((v) => !v)}
              className="flex h-6 w-full shrink-0 items-center justify-between px-2 text-[11px] font-bold tracking-wide text-[#cccccc] hover:bg-[#202020]"
              title={
                workspaceKind === "local"
                  ? "Mounted local folder (/workspace)"
                  : workspaceKind === "imported"
                    ? "Imported folder (/workspace, in-memory overlay)"
                    : "In-memory starter (/workspace)"
              }
            >
              <span className="flex min-w-0 items-center gap-1">
                {workspaceExpanded ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
                <span className="truncate uppercase">{workspaceLabel}</span>
              </span>
              <span className="ml-1 shrink-0 rounded bg-[#252526] px-1 text-[9.5px] font-normal text-[#8b949e]">
                {workspaceKind}
              </span>
            </button>

            {creating && (
              <form onSubmit={(e) => void submitNewFile(e)} className="border-b border-[#2b2b2b] p-2">
                <input
                  autoFocus
                  type="text"
                  value={newPath}
                  onChange={(e) => setNewPath(e.target.value)}
                  placeholder="e.g. blink-avr/helper.h"
                  className="h-7 w-full rounded border border-[#3c3c3c] bg-[#252526] px-2 text-xs text-white outline-none focus:border-[#0078d4]"
                />
              </form>
            )}

            {workspaceExpanded && (
              <div className="min-h-0 flex-1 overflow-y-auto py-1">
                {entries.length === 0 ? (
                  <div className="px-3 py-4 text-xs text-[#8b949e]">Empty workspace</div>
                ) : (
                  entries.map((entry) => (
                    <TreeNode
                      key={entry.path}
                      entry={entry}
                      depth={0}
                      activePath={activePath}
                      expanded={expanded}
                      showAllDirs={showAllDirs}
                      onToggleDir={toggleDir}
                      onShowMoreDir={(dirPath) => {
                        setShowAllDirs((prev) => {
                          const next = new Set(prev);
                          next.add(dirPath);
                          return next;
                        });
                      }}
                      onSelectFile={onSelectFile}
                    />
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
