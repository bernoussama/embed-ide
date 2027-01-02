import { useEffect, useState } from "react";
import {
  INSECURE_CONTEXT_NOTICE,
  NO_FLASH_NOTICE,
  type BrowserNoticeKind,
} from "../browser/capabilities.ts";
import { dismissBrowserNotice, isBrowserNoticeDismissed } from "../browser/notice-storage.ts";
import { trackEventOnce } from "../telemetry/umami.ts";
import { Button, Callout, IconButton, Panel } from "../ui/primitives.tsx";
import { CloseIcon } from "./icons.tsx";

/** Dismissible compatibility notice; the dismissal is stored in localStorage. */
export function BrowserNotice({ kind }: { kind: BrowserNoticeKind }) {
  const [dismissed, setDismissed] = useState(isBrowserNoticeDismissed);
  if (dismissed) return null;
  const text = kind === "insecure" ? INSECURE_CONTEXT_NOTICE : NO_FLASH_NOTICE;
  return (
    <div className="mx-1.5 mb-1.5 flex shrink-0 items-start gap-1.5">
      <div className="min-w-0 flex-1">
        <Callout tone="warn">{text}</Callout>
      </div>
      <IconButton
        label="Dismiss browser compatibility notice"
        onClick={() => {
          dismissBrowserNotice();
          setDismissed(true);
        }}
      >
        <CloseIcon size={12} />
      </IconButton>
    </div>
  );
}

/** Full-page message for browsers without WebAssembly JSPI. */
export function UnsupportedBrowserPage({ onTrySimulator }: { onTrySimulator: () => void }) {
  useEffect(() => {
    trackEventOnce("browser_unsupported", { reason: "no_jspi" });
  }, []);

  return (
    <main className="grid h-dvh place-items-center bg-chrome p-4 text-ui text-fg">
      <Panel className="w-full max-w-md p-6">
        <h1 className="text-lg font-semibold text-fg-bright">
          This browser can&apos;t run the editor
        </h1>
        <p className="mt-2 leading-relaxed text-fg-muted">
          Editing and compiling need WebAssembly JSPI. Use Chrome or Edge 137+, Firefox 153+, or
          Safari 27+.
        </p>
        <p className="mt-2 leading-relaxed text-fg-muted">
          Flashing a board needs desktop Chrome or Edge.
        </p>
        <div className="mt-4">
          <Button variant="primary" onClick={onTrySimulator}>
            Try the simulator examples anyway
          </Button>
        </div>
        <p className="mt-2 text-xs text-fg-dim">The simulator runs without JSPI.</p>
      </Panel>
    </main>
  );
}
