import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  initTelemetry,
  normalizeBoardId,
  trackEvent,
  trackEventOnce,
  type SessionStorageLike,
} from "./umami.ts";

describe("umami telemetry", () => {
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it("normalizes known board presets and collapses custom FQBNs", () => {
    expect(normalizeBoardId("arduino:avr:uno")).toBe("arduino:avr:uno");
    expect(normalizeBoardId("  rp2040-zero ")).toBe("rp2040-zero");
    expect(normalizeBoardId("esp32:esp32:my-secret-board")).toBe("custom");
    expect(normalizeBoardId("")).toBe("unknown");
    expect(normalizeBoardId(null)).toBe("unknown");
  });

  it("forwards events to window.umami.track and stays silent when missing or throwing", () => {
    expect(() => trackEvent("app_opened")).not.toThrow();

    const track = vi.fn();
    (globalThis as { window?: unknown }).window = { umami: { track } };
    trackEvent("verify_succeeded", { board: "arduino:avr:uno", seconds: 1 });
    expect(track).toHaveBeenCalledWith("verify_succeeded", {
      board: "arduino:avr:uno",
      seconds: 1,
    });

    track.mockImplementationOnce(() => {
      throw new Error("blocked");
    });
    expect(() => trackEvent("upload_failed", { ok: false })).not.toThrow();
  });

  it("tracks once-per-session events once and remembers them across reloads in the same session", () => {
    const values = new Map<string, string>();
    const storage: SessionStorageLike = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
    const tracker = vi.fn();

    expect(trackEventOnce("vm_ready", { seconds: 7 }, { storage, tracker })).toBe(true);
    expect(trackEventOnce("vm_ready", { seconds: 9 }, { storage, tracker })).toBe(false);
    expect(tracker).toHaveBeenCalledTimes(1);
    expect(tracker).toHaveBeenCalledWith("vm_ready", { seconds: 7 });

    // A fresh page in the same tab shares the sessionStorage flag.
    const trackerAfterReload = vi.fn();
    expect(
      trackEventOnce("vm_ready", { seconds: 4 }, { storage, tracker: trackerAfterReload }),
    ).toBe(false);
    expect(trackerAfterReload).not.toHaveBeenCalled();

    expect(trackEventOnce("app_opened", undefined, { storage, tracker })).toBe(true);
    expect(tracker).toHaveBeenLastCalledWith("app_opened", undefined);
  });

  it("falls back to in-memory dedupe when sessionStorage is unavailable or throws", () => {
    const tracker = vi.fn();
    const throwingStorage: SessionStorageLike = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };

    expect(
      trackEventOnce("board_connected", { method: "usb" }, { storage: throwingStorage, tracker }),
    ).toBe(true);
    expect(
      trackEventOnce("board_connected", { method: "usb" }, { storage: throwingStorage, tracker }),
    ).toBe(false);
    expect(tracker).toHaveBeenCalledTimes(1);
  });

  it("injects the Umami script once with COEP-safe crossOrigin='anonymous'", () => {
    const scripts: Array<Record<string, unknown>> = [];
    const fakeDoc = {
      head: {
        querySelector: () => (scripts.length > 0 ? scripts[0] : null),
        appendChild: (el: Record<string, unknown>) => {
          scripts.push(el);
          return el;
        },
      },
      createElement: () => ({ dataset: {} }),
    } as unknown as Document;

    expect(
      initTelemetry({
        enabled: false,
        scriptUrl: "https://t.example.com/a.js",
        websiteId: "site-123",
        doc: fakeDoc,
      }),
    ).toBe(false);
    expect(scripts).toHaveLength(0);

    expect(
      initTelemetry({
        enabled: true,
        scriptUrl: "https://t.example.com/a.js",
        websiteId: "site-123",
        doc: fakeDoc,
      }),
    ).toBe(true);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toMatchObject({
      defer: true,
      async: true,
      crossOrigin: "anonymous",
      src: "https://t.example.com/a.js",
      dataset: {
        websiteId: "site-123",
        embedIdeTelemetry: "umami",
      },
    });

    // Idempotent on second call
    expect(
      initTelemetry({
        enabled: true,
        scriptUrl: "https://t.example.com/a.js",
        websiteId: "site-123",
        doc: fakeDoc,
      }),
    ).toBe(false);
    expect(scripts).toHaveLength(1);
  });
});
