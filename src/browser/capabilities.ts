export interface ClientCapabilities {
  /** WebAssembly JSPI is available; editing and compiling need it. */
  jspi: boolean;
  webSerial: boolean;
  webUsb: boolean;
  /** HTTPS or localhost; Web Serial and WebUSB are hidden otherwise. */
  secureContext: boolean;
  mobile: boolean;
}

export type BrowserNoticeKind = "insecure" | "no-flash";

export const FLASH_UNAVAILABLE_REASON = "Flashing a board needs desktop Chrome or Edge.";
export const INSECURE_CONTEXT_REASON = "Flashing a board needs HTTPS or localhost.";

export const NO_FLASH_NOTICE =
  "Editing, compiling and the simulator work here. Flashing a board needs desktop Chrome or Edge.";
export const INSECURE_CONTEXT_NOTICE =
  "Web Serial and WebUSB need HTTPS or localhost. This page is on an insecure connection, so the browser hides them and flashing is disabled. Editing, compiling and the simulator still work.";

type NavigatorWithHints = Navigator & {
  userAgentData?: { mobile?: boolean };
  serial?: unknown;
  usb?: unknown;
};

function isMobileNavigator(nav: NavigatorWithHints | undefined): boolean {
  if (!nav) return false;
  if (typeof nav.userAgentData?.mobile === "boolean") return nav.userAgentData.mobile;
  const ua = nav.userAgent ?? "";
  if (/Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Opera Mini/i.test(ua)) return true;
  // iPadOS asks for desktop sites by default and reports a Macintosh user agent.
  return nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1;
}

/** Detects the browser features the UI needs based on the current environment. */
export function detectClientCapabilities(): ClientCapabilities {
  const jspi = typeof WebAssembly !== "undefined" && "Suspending" in WebAssembly;
  const nav = typeof navigator !== "undefined" ? (navigator as NavigatorWithHints) : undefined;
  const webSerial = Boolean(nav?.serial);
  const webUsb = Boolean(nav?.usb);
  const secureContext = typeof isSecureContext === "boolean" ? isSecureContext : false;
  const mobile = isMobileNavigator(nav);
  return { jspi, webSerial, webUsb, secureContext, mobile };
}

/** True when editing, compiling and flashing can all work in this browser. */
export function canFlashInBrowser(caps: ClientCapabilities): boolean {
  return caps.jspi && caps.secureContext && !caps.mobile && (caps.webSerial || caps.webUsb);
}

/** Why flashing is unavailable, matching the notice shown in the UI. */
export function flashBlockedReason(caps: ClientCapabilities): string | null {
  if (!caps.secureContext) return INSECURE_CONTEXT_REASON;
  if (caps.mobile || (!caps.webSerial && !caps.webUsb)) return FLASH_UNAVAILABLE_REASON;
  return null;
}

/** The compatibility notice to show, or null when everything is supported. */
export function browserNoticeKind(caps: ClientCapabilities): BrowserNoticeKind | null {
  if (!caps.jspi) return null;
  if (!caps.secureContext) return "insecure";
  if (caps.mobile || (!caps.webSerial && !caps.webUsb)) return "no-flash";
  return null;
}
