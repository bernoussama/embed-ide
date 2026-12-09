import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_PROD_IMAGES_BASE_URL, resolveImageAssetUrl } from "./runtime.ts";

describe("resolveImageAssetUrl", () => {
  it("returns a root-relative path in dev mode without an override", () => {
    expect(resolveImageAssetUrl("/distros/debian.erofs", { isProd: false })).toBe(
      "/distros/debian.erofs",
    );
  });

  it("uses the public R2 custom domain in production builds", () => {
    expect(resolveImageAssetUrl("/distros/debian.erofs", { isProd: true })).toBe(
      `${DEFAULT_PROD_IMAGES_BASE_URL}/distros/debian.erofs`,
    );
  });

  it("trims trailing slashes on an explicit baseUrl", () => {
    expect(
      resolveImageAssetUrl("/toolchains/arduino-avr-esp32.erofs", {
        baseUrl: "https://cdn.example.com///",
        isProd: false,
      }),
    ).toBe("https://cdn.example.com/toolchains/arduino-avr-esp32.erofs");

    expect(
      resolveImageAssetUrl("/toolchains/arduino-avr-esp32.erofs", {
        baseUrl: "https://cdn.example.com",
        isProd: true,
      }),
    ).toBe("https://cdn.example.com/toolchains/arduino-avr-esp32.erofs");
  });

  it("allows baseUrl='/' to force relative paths in production", () => {
    expect(
      resolveImageAssetUrl("/toolchains/arduino-avr-esp32.erofs", {
        baseUrl: "/",
        isProd: true,
      }),
    ).toBe("/toolchains/arduino-avr-esp32.erofs");
  });

  it("normalizes asset paths missing a leading slash", () => {
    expect(resolveImageAssetUrl("distros/debian.erofs", { isProd: true })).toBe(
      `${DEFAULT_PROD_IMAGES_BASE_URL}/distros/debian.erofs`,
    );
  });
});
