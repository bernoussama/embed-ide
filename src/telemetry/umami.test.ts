import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { initTelemetry, normalizeBoardId, trackEvent } from "./umami.ts";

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
    expect(() => trackEvent("build", { ok: true })).not.toThrow();

    const track = vi.fn();
    (globalThis as { window?: unknown }).window = { umami: { track } };
    trackEvent("build", { toolchain: "arduino", ok: true });
    expect(track).toHaveBeenCalledWith("build", { toolchain: "arduino", ok: true });

    track.mockImplementationOnce(() => {
      throw new Error("blocked");
    });
    expect(() => trackEvent("flash", { ok: false })).not.toThrow();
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
