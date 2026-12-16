import { describe, expect, it } from "vite-plus/test";
import {
  describeWaitStatus,
  downloadPercent,
  formatByteSize,
  formatDownloadProgress,
  formatElapsed,
} from "./boot-progress.ts";

describe("boot progress formatting", () => {
  it("formats byte sizes compactly", () => {
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(1536)).toBe("2 KB");
    expect(formatByteSize(34.2 * 1024 * 1024)).toBe("34.2 MB");
  });

  it("shows loaded over total when total is known, else just loaded", () => {
    expect(
      formatDownloadProgress({ loadedBytes: 34 * 1024 * 1024, totalBytes: 61 * 1024 * 1024 }),
    ).toBe("34.0 MB / 61.0 MB");
    expect(formatDownloadProgress({ loadedBytes: 2.5 * 1024 * 1024, totalBytes: 0 })).toBe(
      "2.5 MB downloaded",
    );
  });

  it("only computes a percentage when the total is known", () => {
    expect(downloadPercent({ loadedBytes: 50, totalBytes: 200 })).toBe(25);
    expect(downloadPercent({ loadedBytes: 80, totalBytes: 50 })).toBe(100);
    expect(downloadPercent({ loadedBytes: 50, totalBytes: 0 })).toBeNull();
  });

  it("formats elapsed seconds and minutes", () => {
    expect(formatElapsed(0)).toBe("0s");
    expect(formatElapsed(12_900)).toBe("12s");
    expect(formatElapsed(65_000)).toBe("1m 05s");
  });

  it("builds a wait model with no bar for steps without measurable progress", () => {
    expect(describeWaitStatus("Mounting embedded toolchains…", 9_400)).toEqual({
      label: "Mounting embedded toolchains…",
      percent: null,
      elapsed: "9s",
    });
    expect(
      describeWaitStatus("Downloading Linux kernel…", 4_000, {
        loadedBytes: 3 * 1024 * 1024,
        totalBytes: 12 * 1024 * 1024,
      }),
    ).toEqual({
      label: "Downloading Linux kernel…",
      detail: "3.0 MB / 12.0 MB",
      percent: 25,
      elapsed: "4s",
    });
  });
});
