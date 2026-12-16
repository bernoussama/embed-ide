import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { dismissBrowserNotice, isBrowserNoticeDismissed } from "./notice-storage.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("browser notice dismissal", () => {
  it("remembers dismissal in localStorage", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    expect(isBrowserNoticeDismissed()).toBe(false);
    dismissBrowserNotice();
    expect(isBrowserNoticeDismissed()).toBe(true);
  });

  it("does not crash when storage is unavailable", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(isBrowserNoticeDismissed()).toBe(false);
    expect(() => dismissBrowserNotice()).not.toThrow();
  });
});
