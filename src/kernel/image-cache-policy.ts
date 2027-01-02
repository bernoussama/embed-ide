import { DEFAULT_PROD_IMAGES_BASE_URL } from "./image-base-url.ts";

/** 1 year immutable cache for content-versioned R2 artifacts (e.g. *-v2.erofs, clangd-19-*.tar.gz). */
export const IMMUTABLE_IMAGE_CACHE_CONTROL = "public, max-age=31536000, immutable";

/**
 * 24h browser/edge cache with 7d stale-while-revalidate for unversioned R2 images
 * (e.g. distros/debian.erofs, toolchains/arduino-avr-esp32.erofs) that may be replaced in place.
 */
export const MUTABLE_IMAGE_CACHE_CONTROL = "public, max-age=86400, stale-while-revalidate=604800";

/** Versioned filenames safe to cache forever without revalidation. */
const IMMUTABLE_IMAGE_KEY_RE = /(?:^|\/)(?:[^/]+-v\d+\.erofs|clangd-\d+[^/]*\.tar\.gz)$/;

export function isImmutableImageKey(key: string): boolean {
  const normalized = key.replace(/^\/+/, "");
  return IMMUTABLE_IMAGE_KEY_RE.test(normalized);
}

export function cacheControlForImageKey(key: string): string {
  return isImmutableImageKey(key) ? IMMUTABLE_IMAGE_CACHE_CONTROL : MUTABLE_IMAGE_CACHE_CONTROL;
}

export function defaultImagesHost(): string {
  return new URL(DEFAULT_PROD_IMAGES_BASE_URL).host;
}

export interface CloudflareRulesetRule {
  ref: string;
  description: string;
  expression: string;
  action: string;
  action_parameters: Record<string, unknown>;
  enabled: boolean;
}

/**
 * Cloudflare `http_request_cache_settings` Cache Rule making R2 `.erofs` and `.tar.gz` objects
 * eligible for edge caching instead of returning `cf-cache-status: DYNAMIC`.
 *
 * Note: Cloudflare Free/Pro/Business plans cap single-file cache entries at 512 MB. Objects under
 * 512 MB (debian.erofs, build-cache-v1.erofs, rp2040-rust-*-v2.erofs, clangd-19-arm64.tar.gz) hit
 * edge cache immediately; larger objects still benefit from browser range caching via Cache-Control.
 */
export function buildR2EdgeCacheRule(host: string = defaultImagesHost()): CloudflareRulesetRule {
  return {
    ref: "embed_ide_r2_edge_cache",
    description: "Cache embed-ide R2 EROFS and tool images at the Cloudflare edge",
    expression: `(http.host eq "${host}" and (starts_with(http.request.uri.path, "/distros/") or starts_with(http.request.uri.path, "/toolchains/") or starts_with(http.request.uri.path, "/tools/")))`,
    action: "set_cache_settings",
    action_parameters: {
      cache: true,
      edge_ttl: {
        mode: "override_origin",
        default: 604800,
      },
      browser_ttl: {
        mode: "respect_origin",
      },
    },
    enabled: true,
  };
}

/**
 * Cloudflare `http_response_headers_transform` rules that stamp explicit `Cache-Control` headers
 * on every response from the R2 custom domain (including existing objects uploaded without metadata).
 */
export function buildR2CacheControlTransformRules(
  host: string = defaultImagesHost(),
): readonly CloudflareRulesetRule[] {
  return [
    {
      ref: "embed_ide_r2_cc_immutable",
      description: "Set immutable Cache-Control on versioned embed-ide R2 images and clangd",
      expression: `(http.host eq "${host}" and (http.request.uri.path matches "-v[0-9]+\\.erofs$" or starts_with(http.request.uri.path, "/tools/clangd-")))`,
      action: "rewrite",
      action_parameters: {
        headers: {
          "Cache-Control": {
            operation: "set",
            value: IMMUTABLE_IMAGE_CACHE_CONTROL,
          },
        },
      },
      enabled: true,
    },
    {
      ref: "embed_ide_r2_cc_mutable",
      description: "Set 24h Cache-Control on unversioned embed-ide R2 EROFS images",
      expression: `(http.host eq "${host}" and (starts_with(http.request.uri.path, "/distros/") or starts_with(http.request.uri.path, "/toolchains/")) and not (http.request.uri.path matches "-v[0-9]+\\.erofs$"))`,
      action: "rewrite",
      action_parameters: {
        headers: {
          "Cache-Control": {
            operation: "set",
            value: MUTABLE_IMAGE_CACHE_CONTROL,
          },
        },
      },
      enabled: true,
    },
  ];
}
