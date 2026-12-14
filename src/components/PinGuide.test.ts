import { describe, expect, it } from "vite-plus/test";
import { resolveTourStep, shouldOfferTour, tourStep } from "./PinGuide.tsx";

const start = {
  phase: "board",
  tools: "ready",
  inspector: "hardware",
  building: false,
  failed: false,
  hasBuild: false,
  buildOutputVisible: true,
  simulatorLoaded: false,
  simulatorError: false,
} as const;

describe("Pin’s simulator tour", () => {
  it("explains unavailable tools without directing users to a disabled action", () => {
    expect(tourStep({ ...start, tools: "unsupported" }).target).toBe("compatibility");
    expect(tourStep({ ...start, tools: "failed" }).target).toBe("settings");
  });

  it("announces VM startup first and advances to board confirmation when ready", () => {
    const loading = { ...start, tools: "starting" } as const;
    expect(tourStep(loading).target).toBe("boot");
    expect(tourStep({ ...loading, inspector: "closed" }).clip).toBe("starting");
    expect(tourStep(start).target).toBe("board");
    expect(tourStep({ ...loading, phase: "verify" }).clip).toBe("starting");
    expect(tourStep({ ...start, phase: "verify" }).clip).toBe("verify");
  });

  it("follows a successful build even if Verify was clicked before board confirmation", () => {
    expect(tourStep({ ...start, hasBuild: true })).toMatchObject({
      target: "run-build",
      clip: "compiled",
    });
  });

  it("directs users to the simulator instead of rebuilding after closing Build Output", () => {
    expect(tourStep({ ...start, hasBuild: true, buildOutputVisible: false })).toMatchObject({
      target: "simulator",
      clip: "simulator",
    });
  });

  it("explains a failed build on either tab even when an older build is available", () => {
    for (const inspector of ["hardware", "simulator"] as const) {
      const step = tourStep({ ...start, inspector, failed: true, hasBuild: true });
      expect(step.clip).toBe("failed");
    }
  });

  it("holds the boot step until the opening audio finishes even if the VM boots first", () => {
    expect(resolveTourStep(start, true)).toMatchObject({
      target: "boot",
      clip: "starting",
    });
    expect(resolveTourStep(start, false)).toMatchObject({
      target: "board",
      clip: "board",
    });
    expect(resolveTourStep({ ...start, building: true }, true).clip).toBe("coffee");
  });
});

describe("Pin’s start-screen offer", () => {
  it("asks until the tour is finished or Pin is closed", () => {
    expect(shouldOfferTour(null, false)).toBe(true);
    expect(shouldOfferTour("idle", false)).toBe(true);
    expect(shouldOfferTour("idle", true)).toBe(false);
    expect(shouldOfferTour("true", false)).toBe(false);
  });
});
