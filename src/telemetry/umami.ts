const KNOWN_BOARD_IDS = new Set([
  "arduino:avr:uno",
  "arduino:avr:nano",
  "esp32:esp32:esp32",
  "esp32:esp32:esp32s3",
  "esp32:esp32:esp32c3",
  "rp2040-zero",
]);

export type TelemetryEventData = Record<string, string | number | boolean>;

interface UmamiTracker {
  track: (event: string, data?: TelemetryEventData) => void;
}

declare global {
  interface Window {
    umami?: UmamiTracker;
  }
}

export function normalizeBoardId(fqbn: string | null | undefined): string {
  const trimmed = fqbn?.trim();
  if (!trimmed) return "unknown";
  return KNOWN_BOARD_IDS.has(trimmed) ? trimmed : "custom";
}

export interface InitTelemetryOptions {
  enabled?: boolean;
  scriptUrl?: string;
  websiteId?: string;
  doc?: Document;
}

// Public tracker config for stats.bernoussama.com; env vars override it.
const DEFAULT_SCRIPT_URL = "https://stats.bernoussama.com/a.js";
const DEFAULT_WEBSITE_ID = "01a261ac-3221-7030-8541-8b7a0ff55974";

export function initTelemetry(options?: InitTelemetryOptions): boolean {
  const enabled = options?.enabled ?? import.meta.env.PROD;
  const scriptUrl = (
    options?.scriptUrl ??
    import.meta.env.VITE_UMAMI_SCRIPT_URL ??
    DEFAULT_SCRIPT_URL
  ).trim();
  const websiteId = (
    options?.websiteId ??
    import.meta.env.VITE_UMAMI_WEBSITE_ID ??
    DEFAULT_WEBSITE_ID
  ).trim();
  const doc = options?.doc ?? (typeof document !== "undefined" ? document : undefined);

  if (!enabled || !scriptUrl || !websiteId || !doc?.head) return false;
  if (doc.head.querySelector('script[data-embed-ide-telemetry="umami"]')) return false;

  const script = doc.createElement("script");
  script.defer = true;
  script.async = true;
  script.crossOrigin = "anonymous";
  script.src = scriptUrl;
  script.dataset.websiteId = websiteId;
  script.dataset.embedIdeTelemetry = "umami";
  doc.head.appendChild(script);
  return true;
}

export function trackEvent(name: string, data?: TelemetryEventData): void {
  try {
    window.umami?.track(name, data);
  } catch {
    // Telemetry must never disrupt IDE workflows.
  }
}
