/**
 * Shared UI primitives for the embed-ide design system.
 * Build new UI from these plus the tokens in src/styles.css; see docs/design-system.md.
 */
import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { ChevronDownIcon, ChevronRightIcon } from "../components/icons.tsx";

/** Joins class names, skipping falsy values. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export type Tone = "neutral" | "accent" | "ok" | "warn" | "err";

/** Floating card that hosts a workbench part (sidebar, editor, panel). The parent sets its size. */
export function Panel({ className, children, ...rest }: HTMLAttributes<HTMLElement>) {
  return (
    <section
      {...rest}
      className={cx(
        "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-card border border-border bg-card",
        className,
      )}
    >
      {children}
    </section>
  );
}

const SASH_EDGE = {
  top: "inset-x-0 top-0 h-1 cursor-ns-resize",
  left: "inset-y-0 left-0 w-1 cursor-ew-resize",
  right: "inset-y-0 right-0 w-1 cursor-ew-resize",
} as const;

/**
 * 4px drag handle overlaying one edge of a `relative` Panel. Dragging the edge
 * outward grows the panel; reports the new size, clamped to [min, max].
 */
export function ResizeSash({
  edge,
  size,
  min,
  max,
  onResize,
  title,
}: {
  edge: keyof typeof SASH_EDGE;
  size: number;
  min: number;
  max: number | (() => number);
  onResize: (size: number) => void;
  title: string;
}) {
  const cleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanupRef.current?.(), []);

  const startResize = (e: ReactMouseEvent) => {
    e.preventDefault();
    cleanupRef.current?.();
    const start = edge === "top" ? e.clientY : e.clientX;
    const upper = typeof max === "function" ? max() : max;
    const onMove = (moveEvt: MouseEvent) => {
      const pos = edge === "top" ? moveEvt.clientY : moveEvt.clientX;
      const delta = edge === "right" ? pos - start : start - pos;
      onResize(Math.min(upper, Math.max(min, size + delta)));
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
      cleanupRef.current = null;
    };
    cleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup);
  };
  return (
    <div
      onMouseDown={startResize}
      className={cx("absolute z-10 transition-colors hover:bg-accent", SASH_EDGE[edge])}
      title={title}
    />
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-accent text-white hover:bg-accent-hover border-transparent",
  secondary: "bg-input text-fg hover:bg-border-strong border-white/5",
  ghost: "bg-transparent text-fg hover:bg-hover border-transparent",
};

/** Text button. `primary` is the single main action of a view; everything else is `secondary` or `ghost`. */
export function Button({
  variant = "secondary",
  icon,
  className,
  children,
  type = "button",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; icon?: ReactNode }) {
  return (
    <button
      {...rest}
      type={type}
      className={cx(
        "inline-flex h-7 items-center justify-center gap-1.5 rounded-ctl border px-2.5 text-ui whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-40",
        BUTTON_VARIANTS[variant],
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}

/** Square icon-only button. `label` is required and becomes the tooltip and accessible name. */
export function IconButton({
  label,
  active = false,
  className,
  children,
  type = "button",
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title" | "aria-label"> & {
  label: string;
  active?: boolean;
}) {
  return (
    <button
      {...rest}
      type={type}
      title={label}
      aria-label={label}
      aria-pressed={active || undefined}
      className={cx(
        "grid h-6.5 w-6.5 shrink-0 place-items-center rounded-[5px] transition-colors disabled:pointer-events-none disabled:opacity-40",
        active ? "bg-white/10 text-fg-bright" : "text-fg hover:bg-white/8 hover:text-fg-bright",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** 35px uppercase view title ("EXPLORER", "HARDWARE") with right-aligned actions. */
export function ViewHeader({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex h-[35px] shrink-0 items-center gap-1 pr-2 pl-3.5 text-label font-semibold tracking-wider text-fg uppercase">
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {actions && <div className="flex items-center gap-0.5">{actions}</div>}
    </div>
  );
}

/** Tab strip for a ViewHeader title slot. */
export function HeaderTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  /** Optional `badge` sits after the label, outside the selected underline. */
  tabs: ReadonlyArray<readonly [id: T, label: string, badge?: ReactNode]>;
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="tablist" className="flex h-full items-center gap-1">
      {tabs.map(([id, label, badge]) => (
        <button
          key={id}
          type="button"
          role="tab"
          data-tab={id}
          aria-selected={value === id}
          onClick={() => onChange(id)}
          className={cx(
            "flex h-full items-center gap-1.5 px-2 text-label font-semibold tracking-wider uppercase transition-colors",
            value === id ? "text-fg-bright" : "text-fg-muted hover:text-fg",
          )}
        >
          <span className="relative flex h-full items-center">
            {label}
            {value === id && <span className="absolute inset-x-0 bottom-1 h-px bg-fg-bright" />}
          </span>
          {badge}
        </button>
      ))}
    </div>
  );
}

/**
 * Collapsible section inside a sidebar view, like Explorer's OUTLINE / TIMELINE.
 * `meta` sits on the right of the header; `actions` show on hover.
 */
export function Section({
  title,
  meta,
  actions,
  defaultOpen = true,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-t border-border">
      <div className="group flex h-6 items-center gap-0.5 px-1.5 text-label font-bold text-fg uppercase">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-0.5 self-stretch text-left uppercase"
        >
          {open ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
          <span className="truncate">{title}</span>
        </button>
        {meta && (
          <span className="flex items-center gap-1.5 font-normal normal-case text-fg-muted">
            {meta}
          </span>
        )}
        {actions && <span className="hidden items-center group-hover:flex">{actions}</span>}
      </div>
      {open && <div className="pt-1 pb-2.5">{children}</div>}
    </div>
  );
}

/** Label / value row for properties inside a Section. Values render in mono. */
export function PropertyRow({
  label,
  value,
  title,
}: {
  label: ReactNode;
  value: ReactNode;
  title?: string;
}) {
  return (
    <div
      className="flex h-[22px] items-center gap-2 pr-3 pl-[26px] text-[12.5px] hover:bg-hover"
      title={title}
    >
      <span className="shrink-0 text-fg-muted">{label}</span>
      <span className="ml-auto min-w-0 truncate font-mono text-xs">{value}</span>
    </div>
  );
}

/** Thin usage bar. `percent` is clamped to 0–100. */
export function Meter({
  percent,
  tone = "accent",
}: {
  percent: number;
  tone?: "accent" | "warn" | "err";
}) {
  const fill = tone === "err" ? "bg-err" : tone === "warn" ? "bg-warn" : "bg-accent";
  return (
    <span className="block h-1 overflow-hidden rounded-full bg-white/7">
      <span
        className={cx("block h-full rounded-full transition-[width] duration-300", fill)}
        style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
      />
    </span>
  );
}

/** Small dashboard tile: uppercase label, a large value, and optional detail / meter below. */
export function StatTile({
  label,
  value,
  detail,
  valueClassName,
  children,
}: {
  label: ReactNode;
  value: ReactNode;
  detail?: ReactNode;
  valueClassName?: string;
  children?: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-md border border-border bg-white/[0.015] px-2.5 py-2">
      <div className="text-label tracking-wider text-fg-muted uppercase">{label}</div>
      <div
        className={cx(
          "mt-0.5 mb-1 truncate text-lg font-semibold tabular-nums text-fg-bright",
          valueClassName,
        )}
      >
        {value}
      </div>
      {detail && <div className="truncate text-[11.5px] text-fg-muted">{detail}</div>}
      {children}
    </div>
  );
}

const DOT_TONES: Record<Tone, string> = {
  neutral: "bg-fg-dim",
  accent: "bg-accent",
  ok: "bg-ok shadow-[0_0_6px_var(--color-ok)]",
  warn: "bg-warn",
  err: "bg-err shadow-[0_0_6px_var(--color-err)]",
};

/** Status LED (connection, VM state). */
export function StatusDot({ tone, pulse = false }: { tone: Tone; pulse?: boolean }) {
  return (
    <span
      className={cx(
        "inline-block h-[7px] w-[7px] shrink-0 rounded-full",
        DOT_TONES[tone],
        pulse && "animate-pulse",
      )}
    />
  );
}

const BADGE_TONES: Record<Tone, string> = {
  neutral: "bg-white/8 text-fg-muted",
  accent: "bg-accent/20 text-accent-fg",
  ok: "bg-ok/15 text-ok",
  warn: "bg-warn/15 text-warn",
  err: "bg-err/15 text-err",
};

/** Small pill for counts and states. */
export function Badge({
  tone = "neutral",
  children,
  title,
}: {
  tone?: Tone;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cx(
        "inline-grid h-4 min-w-4 place-items-center rounded-full px-1.5 text-[10px] font-medium leading-none",
        BADGE_TONES[tone],
      )}
    >
      {children}
    </span>
  );
}

const CALLOUT_TONES: Record<Exclude<Tone, "accent">, string> = {
  neutral: "border-border-strong bg-raised text-fg",
  ok: "border-ok/30 bg-ok/10 text-fg",
  warn: "border-warn/30 bg-warn/10 text-fg",
  err: "border-err/30 bg-err/10 text-fg",
};

/** Inline message box for diagnostics and notices. */
export function Callout({
  tone = "neutral",
  children,
}: {
  tone?: Exclude<Tone, "accent">;
  children: ReactNode;
}) {
  return (
    <div className={cx("rounded-ctl border px-2 py-1.5 text-xs leading-snug", CALLOUT_TONES[tone])}>
      {children}
    </div>
  );
}

/** Native select styled as a VS Code dropdown. */
export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...rest}
      className={cx(
        "h-7 w-full rounded-ctl border border-white/5 bg-input px-2 text-ui text-fg outline-none focus:border-accent disabled:opacity-50",
        className,
      )}
    >
      {children}
    </select>
  );
}

/** Single-line text input. */
export function TextInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...rest}
      className={cx(
        "h-7 w-full rounded-ctl border border-transparent bg-input px-2 text-ui text-fg outline-none placeholder:text-fg-dim focus:border-accent",
        className,
      )}
    />
  );
}
