import { useEffect, useState } from "react";
import type { WaitStatusData } from "../kernel/boot-progress.ts";
import { Meter, StatusDot } from "../ui/primitives.tsx";

/** Ticking elapsed milliseconds since `since` (epoch ms); 0 when inactive. */
export function useElapsedMs(since: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [since]);
  return since === null ? 0 : Math.max(0, now - since);
}

/**
 * Step name, real download numbers when known, and elapsed time.
 * Shows a Meter only when the step has a measurable percentage.
 */
export function WaitStatus({
  status,
  compact = false,
}: {
  status: WaitStatusData;
  compact?: boolean;
}) {
  if (compact) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <StatusDot tone="accent" pulse />
        <span className="truncate">{status.label}</span>
        <span className="shrink-0 font-mono text-[11px] text-fg-muted tabular-nums">
          {status.detail}
          {status.detail && status.elapsed ? " · " : ""}
          {status.elapsed}
        </span>
        {status.percent !== null && (
          <span className="hidden w-12 shrink-0 sm:block">
            <Meter percent={status.percent} />
          </span>
        )}
      </span>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="flex min-w-0 items-center gap-2 text-fg">
          <StatusDot tone="accent" pulse />
          <span className="truncate">{status.label}</span>
        </span>
        <span className="shrink-0 font-mono text-[11px] text-fg-muted tabular-nums">
          {status.detail}
          {status.detail && status.elapsed ? " · " : ""}
          {status.elapsed}
        </span>
      </div>
      {status.percent !== null && <Meter percent={status.percent} />}
    </div>
  );
}
