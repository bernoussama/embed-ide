import { describe, expect, it } from "vite-plus/test";
import {
  buildR2CacheControlTransformRules,
  buildR2EdgeCacheRule,
  cacheControlForImageKey,
  IMMUTABLE_IMAGE_CACHE_CONTROL,
  isImmutableImageKey,
  MUTABLE_IMAGE_CACHE_CONTROL,
} from "./image-cache-policy.ts";

describe("image cache policy", () => {
  it("marks versioned EROFS images and clangd tarballs as immutable", () => {
    expect(isImmutableImageKey("toolchains/build-cache-v1.erofs")).toBe(true);
    expect(isImmutableImageKey("/toolchains/rp2040-rust-1.94.0-arm64-v2.erofs")).toBe(true);
    expect(isImmutableImageKey("tools/clangd-19-arm64.tar.gz")).toBe(true);
    expect(cacheControlForImageKey("toolchains/build-cache-v1.erofs")).toBe(
      IMMUTABLE_IMAGE_CACHE_CONTROL,
    );
    expect(cacheControlForImageKey("tools/clangd-19-arm64.tar.gz")).toBe(
      IMMUTABLE_IMAGE_CACHE_CONTROL,
    );
  });

  it("assigns 24h + stale-while-revalidate caching to unversioned EROFS images", () => {
    expect(isImmutableImageKey("distros/debian.erofs")).toBe(false);
    expect(isImmutableImageKey("toolchains/arduino-avr-esp32.erofs")).toBe(false);
    expect(cacheControlForImageKey("distros/debian.erofs")).toBe(MUTABLE_IMAGE_CACHE_CONTROL);
    expect(cacheControlForImageKey("toolchains/arduino-avr-esp32.erofs")).toBe(
      MUTABLE_IMAGE_CACHE_CONTROL,
    );
  });

  it("builds Cloudflare edge cache and Cache-Control transform rules for the R2 host", () => {
    const cacheRule = buildR2EdgeCacheRule("embed-ide-images.bernoussama.com");
    expect(cacheRule.ref).toBe("embed_ide_r2_edge_cache");
    expect(cacheRule.action).toBe("set_cache_settings");
    expect(cacheRule.action_parameters.cache).toBe(true);
    expect(cacheRule.expression).toContain('http.host eq "embed-ide-images.bernoussama.com"');

    const transformRules = buildR2CacheControlTransformRules("embed-ide-images.bernoussama.com");
    expect(transformRules).toHaveLength(2);
    expect(transformRules[0]?.ref).toBe("embed_ide_r2_cc_immutable");
    expect(transformRules[1]?.ref).toBe("embed_ide_r2_cc_mutable");
    expect(JSON.stringify(transformRules[0]?.action_parameters)).toContain(
      IMMUTABLE_IMAGE_CACHE_CONTROL,
    );
    expect(JSON.stringify(transformRules[1]?.action_parameters)).toContain(
      MUTABLE_IMAGE_CACHE_CONTROL,
    );
  });
});
