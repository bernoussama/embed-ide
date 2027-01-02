const KNOWN_BOARD_IDS = new Set([
  "arduino:avr:uno",
  "arduino:avr:nano",
  "esp32:esp32:esp32",
  "esp32:esp32:esp32s3",
  "esp32:esp32:esp32c3",
  "rp2040-zero",
]);

export type TelemetryEventName =
  | "app_opened"
  | "browser_unsupported"
  | "vm_ready"
  | "vm_failed"
  | "verify_started"
  | "verify_succeeded"
  | "verify_failed"
  | "simulator_started"
  | "board_connected"
  | "upload_succeeded"
  | "upload_failed"
  | "project_created"
  | "lib"
  | "serial";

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

const MAX_QUEUED_EVENTS = 100;
let queuedEvents: Array<{ name: TelemetryEventName; data?: TelemetryEventData }> = [];

function flushQueuedEvents(): void {
  if (typeof window === "undefined" || !window.umami || queuedEvents.length === 0) return;
  const pending = queuedEvents;
  queuedEvents = [];
  for (const event of pending) {
    try {
      window.umami.track(event.name, event.data);
    } catch {
      // Telemetry must never disrupt IDE workflows.
    }
  }
}

// Loads the tracker in production builds when VITE_UMAMI_SCRIPT_URL and
// VITE_UMAMI_WEBSITE_ID are set; otherwise telemetry stays off.
export function initTelemetry(options?: InitTelemetryOptions): boolean {
  const enabled = options?.enabled ?? import.meta.env.PROD;
  const scriptUrl = (options?.scriptUrl ?? import.meta.env.VITE_UMAMI_SCRIPT_URL)?.trim();
  const websiteId = (options?.websiteId ?? import.meta.env.VITE_UMAMI_WEBSITE_ID)?.trim();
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
  script.addEventListener?.("load", flushQueuedEvents);
  doc.head.appendChild(script);
  return true;
}

export function trackEvent(name: TelemetryEventName, data?: TelemetryEventData): void {
  try {
    if (typeof window === "undefined") return;
    if (window.umami) {
      window.umami.track(name, data);
      return;
    }
    if (queuedEvents.length < MAX_QUEUED_EVENTS) {
      queuedEvents.push({ name, data });
    }
  } catch {
    // Telemetry must never disrupt IDE workflows.
  }
}

export interface SessionStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface TrackEventOnceOptions {
  /** Defaults to sessionStorage in the browser. Pass null to use in-memory dedupe only. */
  storage?: SessionStorageLike | null;
  tracker?: (name: TelemetryEventName, data?: TelemetryEventData) => void;
}

const FIRED_WITHOUT_STORAGE_KEY_PREFIX = "embed-ide:telemetry:";
const firedWithoutStorage = new Set<string>();

function defaultSessionStorage(): SessionStorageLike | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Sends a funnel event at most once per browser session. Uses sessionStorage so
 * a reload in the same tab does not duplicate it, with an in-memory fallback
 * when storage is unavailable or blocked.
 */
export function trackEventOnce(
  name: TelemetryEventName,
  data?: TelemetryEventData,
  options?: TrackEventOnceOptions,
): boolean {
  const key = `${FIRED_WITHOUT_STORAGE_KEY_PREFIX}${name}`;
  const store = options?.storage === undefined ? defaultSessionStorage() : options.storage;
  if (store) {
    try {
      if (store.getItem(key) === "1") return false;
      store.setItem(key, "1");
      (options?.tracker ?? trackEvent)(name, data);
      return true;
    } catch {
      // Fall through to the in-memory dedupe set.
    }
  }
  if (firedWithoutStorage.has(key)) return false;
  firedWithoutStorage.add(key);
  (options?.tracker ?? trackEvent)(name, data);
  return true;
}
