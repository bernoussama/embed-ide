import { useEffect, useState } from "react";
import { GitHubIcon, StarIcon } from "./icons";

const REPO = "bernoussama/embed-ide";
const CACHE_KEY = "embed-ide:github-stars";

/** 999 → "999", 1149 → "1.1k", 12400 → "12k". */
export function formatStarCount(count: number): string {
  if (count < 1000) return String(count);
  const k = count / 1000;
  return `${k < 10 ? Math.floor(k * 10) / 10 : Math.floor(k)}k`;
}

// Star count, fetched once per browser session (the unauthenticated API allows 60 requests/hour).
function useStarCount(): number | null {
  const [count, setCount] = useState<number | null>(() => {
    const cached = sessionStorage.getItem(CACHE_KEY);
    return cached === null ? null : Number(cached);
  });
  useEffect(() => {
    if (count !== null) return;
    const ctrl = new AbortController();
    fetch(`https://api.github.com/repos/${REPO}`, { signal: ctrl.signal })
      .then((res) => (res.ok ? (res.json() as Promise<{ stargazers_count?: unknown }>) : null))
      .then((data) => {
        if (typeof data?.stargazers_count !== "number") return;
        sessionStorage.setItem(CACHE_KEY, String(data.stargazers_count));
        setCount(data.stargazers_count);
      })
      .catch(() => {}); // Offline or rate-limited: show the button without a count.
    return () => ctrl.abort();
  }, [count]);
  return count;
}

/** Title-bar link to the repo. On hover the GitHub mark turns into a star and a "Star on GitHub" hint drops down. */
export function GitHubStarButton() {
  const count = useStarCount();
  return (
    <div className="group relative">
      <a
        href={`https://github.com/${REPO}`}
        target="_blank"
        rel="noreferrer"
        aria-label={count === null ? "Star on GitHub" : `Star on GitHub (${count} stars)`}
        className="flex h-6.5 items-center gap-1.5 rounded-full border border-border-strong bg-white/[0.03] px-2.5 text-xs font-medium text-fg transition-colors hover:bg-white/[0.08] hover:text-fg-bright focus-visible:outline focus-visible:outline-accent"
      >
        <span className="relative grid size-3.5 place-items-center">
          <GitHubIcon
            size={14}
            className="transition duration-200 group-hover:scale-50 group-hover:-rotate-90 group-hover:opacity-0 group-has-[:focus-visible]:scale-50 group-has-[:focus-visible]:-rotate-90 group-has-[:focus-visible]:opacity-0 motion-reduce:transition-none"
          />
          <StarIcon
            size={14}
            fill="currentColor"
            className="absolute scale-50 rotate-90 text-star opacity-0 transition duration-200 group-hover:scale-100 group-hover:rotate-0 group-hover:opacity-100 group-has-[:focus-visible]:scale-100 group-has-[:focus-visible]:rotate-0 group-has-[:focus-visible]:opacity-100 motion-reduce:transition-none"
          />
        </span>
        {count !== null && <span className="tabular-nums">{formatStarCount(count)}</span>}
      </a>

      <div
        aria-hidden
        className="pointer-events-none absolute top-full right-0 z-50 mt-2 flex -translate-y-1 items-center gap-1.5 rounded-card border border-border-strong bg-raised px-2.5 py-1.5 text-ui whitespace-nowrap text-fg-bright opacity-0 shadow-popover transition duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-has-[:focus-visible]:translate-y-0 group-has-[:focus-visible]:opacity-100 motion-reduce:transition-none"
      >
        <StarIcon size={14} fill="currentColor" className="text-star" />
        Star on GitHub
      </div>
    </div>
  );
}
