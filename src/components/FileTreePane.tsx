import { useState } from "react";
import type { WorkspaceEntry } from "../fs/workspace.ts";

interface FileTreePaneProps {
  workspaceLabel: string;
  isLocal: boolean;
  entries: readonly WorkspaceEntry[];
  activePath: string | null;
  onSelectFile: (path: string) => void;
  onCreateFile: (path: string) => Promise<void>;
  onRefresh: () => void;
}

function TreeNode({
  entry,
  depth,
  activePath,
  expanded,
  onToggleDir,
  onSelectFile,
}: {
  entry: WorkspaceEntry;
  depth: number;
  activePath: string | null;
  expanded: ReadonlySet<string>;
  onToggleDir: (path: string) => void;
  onSelectFile: (path: string) => void;
}) {
  const isDir = entry.type === "dir";
  const isOpen = expanded.has(entry.path);
  const isSelected = activePath === entry.path;

  return (
    <div>
      <button
        type="button"
        onClick={() => (isDir ? onToggleDir(entry.path) : onSelectFile(entry.path))}
        style={{ paddingLeft: `${8 + depth * 12}px` }}
        className={`flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs transition ${
          isSelected
            ? "bg-emerald-500/15 text-emerald-200"
            : "text-zinc-300 hover:bg-zinc-800/70"
        }`}
      >
        <span className="w-3 shrink-0 text-[10px] text-zinc-500">
          {isDir ? (isOpen ? "▾" : "▸") : "•"}
        </span>
        <span className="truncate">{entry.name}</span>
      </button>
      {isDir && isOpen && entry.children && (
        <div>
          {entry.children.map((child) => (
            <TreeNode
              key={child.path}
              entry={child}
              depth={depth + 1}
              activePath={activePath}
              expanded={expanded}
              onToggleDir={onToggleDir}
              onSelectFile={onSelectFile}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function FileTreePane({
  workspaceLabel,
  isLocal,
  entries,
  activePath,
  onSelectFile,
  onCreateFile,
  onRefresh,
}: FileTreePaneProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    for (const e of entries) {
      if (e.type === "dir") initial.add(e.path);
    }
    return initial;
  });
  const [creating, setCreating] = useState(false);
  const [newPath, setNewPath] = useState("");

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
    <aside className="flex h-full min-h-0 flex-col border-r border-zinc-800 bg-zinc-900/40">
      <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-zinc-200">{workspaceLabel}</div>
          <div className="text-[10px] text-zinc-500">
            {isLocal ? "Mounted local folder (/workspace)" : "In-memory starter (/workspace)"}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="rounded px-1.5 py-0.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            title="New file"
          >
            +
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="rounded px-1.5 py-0.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            title="Refresh files"
          >
            ↻
          </button>
        </div>
      </div>

      {creating && (
        <form onSubmit={(e) => void submitNewFile(e)} className="border-b border-zinc-800 p-2">
          <input
            autoFocus
            type="text"
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            placeholder="e.g. sketch/helper.h"
            className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-emerald-500"
          />
        </form>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {entries.length === 0 ? (
          <div className="px-3 py-4 text-xs text-zinc-500">Empty workspace</div>
        ) : (
          entries.map((entry) => (
            <TreeNode
              key={entry.path}
              entry={entry}
              depth={0}
              activePath={activePath}
              expanded={expanded}
              onToggleDir={toggleDir}
              onSelectFile={onSelectFile}
            />
          ))
        )}
      </div>
    </aside>
  );
}
