import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { GitHubStarButton } from "./GitHubStarButton.tsx";
import {
  CheckIcon,
  ChevronDownIcon,
  ChipIcon,
  CodeIcon,
  FilesIcon,
  MoreIcon,
  PlayIcon,
  ShareIcon,
  TerminalIcon,
} from "./icons.tsx";
import { IconButton, cx, type Tone } from "../ui/primitives.tsx";

const NARROW_QUERY = "(max-width: 767px)";

/** True on phone-sized screens, where the workbench switches to the mobile layout. */
export function useIsNarrow(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(NARROW_QUERY);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    () => window.matchMedia(NARROW_QUERY).matches,
  );
}

export function isNarrowScreen(): boolean {
  return window.matchMedia(NARROW_QUERY).matches;
}

export type MobileTab = "files" | "code" | "simulator" | "output";

export interface MobileMenuItem {
  label: string;
  /** Second line; on a disabled item, says why. */
  detail?: string;
  /** Omit to show the item disabled. */
  onSelect?: () => void;
}

interface MobileWorkbenchProps {
  tab: MobileTab;
  onTabChange: (tab: MobileTab) => void;
  /** Opens the start screen. */
  onHome: () => void;
  fileName: string;
  menu: readonly MobileMenuItem[];
  /** Dot on the Output tab, e.g. the last build result. */
  outputTone: Tone | null;
  /** Notices shown above the pane. */
  banner?: ReactNode;
  /** One pane per tab. Inactive panes stay mounted (hidden) so the editor and simulator keep state; null skips mounting. */
  panes: Record<MobileTab, ReactNode>;
  onShare: () => void;
  shareCopied: boolean;
}

const TABS: ReadonlyArray<readonly [MobileTab, string, ReactNode]> = [
  ["files", "Files", <FilesIcon size={18} />],
  ["code", "Code", <CodeIcon size={18} />],
  ["simulator", "Simulator", <PlayIcon size={16} />],
  ["output", "Output", <TerminalIcon size={18} />],
];

const DOT_CLASS: Record<Tone, string> = {
  neutral: "bg-fg-muted",
  accent: "bg-accent",
  ok: "bg-ok",
  warn: "bg-warn",
  err: "bg-err",
};

/** Phone layout: compact top bar, one pane at a time, bottom tab bar. */
export function MobileWorkbench({
  tab,
  onTabChange,
  onHome,
  fileName,
  menu,
  outputTone,
  banner,
  panes,
  onShare,
  shareCopied,
}: MobileWorkbenchProps) {
  return (
    <>
      <header className="flex h-11 shrink-0 items-center gap-1.5 bg-chrome px-2.5">
        <IconButton label="Start screen" onClick={onHome}>
          <ChipIcon size={18} className="text-accent-fg" />
        </IconButton>
        <button
          type="button"
          onClick={() => onTabChange("files")}
          className="flex h-8 min-w-0 flex-1 items-center gap-1 rounded-ctl px-1.5 text-left font-semibold text-fg-bright hover:bg-hover"
          title="Show files"
        >
          <span className="truncate">{fileName}</span>
          <ChevronDownIcon size={14} className="shrink-0 text-fg-muted" />
        </button>
        <IconButton label={shareCopied ? "Share link copied" : "Share project"} onClick={onShare}>
          {shareCopied ? <CheckIcon size={16} /> : <ShareIcon size={16} />}
        </IconButton>
        <GitHubStarButton />
        <OverflowMenu items={menu} />
      </header>

      {banner}

      <div className="flex min-h-0 flex-1 flex-col px-1.5">
        {TABS.map(([id]) =>
          panes[id] === null ? null : (
            <div key={id} className={cx("min-h-0 flex-1 flex-col", tab === id ? "flex" : "hidden")}>
              {panes[id]}
            </div>
          ),
        )}
      </div>

      <nav
        role="tablist"
        className="grid shrink-0 grid-cols-4 bg-chrome pb-[env(safe-area-inset-bottom)]"
      >
        {TABS.map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => onTabChange(id)}
            className={cx(
              "relative flex h-14 flex-col items-center justify-center gap-1 text-label",
              tab === id ? "text-fg-bright" : "text-fg-muted",
            )}
          >
            {tab === id && (
              <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-accent" />
            )}
            <span className="relative grid size-5 place-items-center">
              {icon}
              {id === "output" && outputTone && (
                <span
                  className={cx(
                    "absolute -top-0.5 -right-1.5 size-2 rounded-full",
                    DOT_CLASS[outputTone],
                  )}
                />
              )}
            </span>
            {label}
          </button>
        ))}
      </nav>
    </>
  );
}

function OverflowMenu({ items }: { items: readonly MobileMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <IconButton label="More actions" active={open} onClick={() => setOpen((v) => !v)}>
        <MoreIcon size={16} />
      </IconButton>
      {open && (
        <div
          role="menu"
          className="absolute top-full right-0 z-50 mt-1.5 w-64 overflow-hidden rounded-card border border-border-strong bg-raised py-1 shadow-popover"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={!item.onSelect}
              onClick={() => {
                setOpen(false);
                item.onSelect?.();
              }}
              className="flex w-full flex-col items-start px-3 py-2 text-left text-fg-bright hover:bg-hover disabled:text-fg-dim disabled:hover:bg-transparent"
            >
              {item.label}
              {item.detail && <span className="text-xs text-fg-muted">{item.detail}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
