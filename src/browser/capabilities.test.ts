import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  browserNoticeKind,
  canFlashInBrowser,
  detectClientCapabilities,
  FLASH_UNAVAILABLE_REASON,
  flashBlockedReason,
  INSECURE_CONTEXT_REASON,
} from "./capabilities.ts";

function stubEnvironment(options: {
  jspi?: boolean;
  serial?: boolean;
  usb?: boolean;
  secureContext?: boolean;
  userAgent?: string;
  userAgentData?: { mobile: boolean };
  platform?: string;
  maxTouchPoints?: number;
}) {
  vi.stubGlobal(
    "WebAssembly",
    options.jspi === false ? {} : { ...globalThis.WebAssembly, Suspending: class {} },
  );
  const nav: Record<string, unknown> = {
    userAgent: options.userAgent ?? "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36",
    platform: options.platform ?? "Linux x86_64",
    maxTouchPoints: options.maxTouchPoints ?? 0,
  };
  if (options.serial !== false) nav.serial = {};
  if (options.usb !== false) nav.usb = {};
  if (options.userAgentData) nav.userAgentData = options.userAgentData;
  vi.stubGlobal("navigator", nav);
  vi.stubGlobal("isSecureContext", options.secureContext ?? true);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("browser capabilities", () => {
  it("detects full desktop Chromium support", () => {
    stubEnvironment({});
    expect(detectClientCapabilities()).toEqual({
      jspi: true,
      webSerial: true,
      webUsb: true,
      secureContext: true,
      mobile: false,
    });
    const caps = detectClientCapabilities();
    expect(canFlashInBrowser(caps)).toBe(true);
    expect(flashBlockedReason(caps)).toBeNull();
    expect(browserNoticeKind(caps)).toBeNull();
  });

  it("detects missing JSPI", () => {
    stubEnvironment({ jspi: false });
    const caps = detectClientCapabilities();
    expect(caps.jspi).toBe(false);
    expect(canFlashInBrowser(caps)).toBe(false);
    expect(browserNoticeKind(caps)).toBeNull();
  });

  it("detects browsers without Web Serial or WebUSB", () => {
    stubEnvironment({ serial: false, usb: false });
    const caps = detectClientCapabilities();
    expect(caps).toMatchObject({ jspi: true, webSerial: false, webUsb: false });
    expect(canFlashInBrowser(caps)).toBe(false);
    expect(flashBlockedReason(caps)).toBe(FLASH_UNAVAILABLE_REASON);
    expect(browserNoticeKind(caps)).toBe("no-flash");
  });

  it("treats a mobile browser as desktop-only for flashing", () => {
    stubEnvironment({ userAgentData: { mobile: true } });
    expect(detectClientCapabilities().mobile).toBe(true);
    const caps = detectClientCapabilities();
    expect(canFlashInBrowser(caps)).toBe(false);
    expect(flashBlockedReason(caps)).toBe(FLASH_UNAVAILABLE_REASON);
    expect(browserNoticeKind(caps)).toBe("no-flash");
  });

  it("detects mobile from the user agent and iPadOS touch points", () => {
    stubEnvironment({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" });
    expect(detectClientCapabilities().mobile).toBe(true);

    stubEnvironment({
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      platform: "MacIntel",
      maxTouchPoints: 5,
    });
    expect(detectClientCapabilities().mobile).toBe(true);
  });

  it("explains when the page is not a secure context", () => {
    stubEnvironment({ secureContext: false, serial: false, usb: false });
    const caps = detectClientCapabilities();
    expect(caps.secureContext).toBe(false);
    expect(canFlashInBrowser(caps)).toBe(false);
    expect(flashBlockedReason(caps)).toBe(INSECURE_CONTEXT_REASON);
    expect(browserNoticeKind(caps)).toBe("insecure");
  });
});
