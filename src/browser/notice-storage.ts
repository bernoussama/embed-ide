const DISMISSED_KEY = "embed-ide:browser-notice-dismissed";

export function isBrowserNoticeDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "true";
  } catch {
    return false;
  }
}

export function dismissBrowserNotice(): void {
  try {
    localStorage.setItem(DISMISSED_KEY, "true");
  } catch {
    // Dismissing still works for this session when storage is disabled.
  }
}
