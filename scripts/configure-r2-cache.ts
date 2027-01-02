/**
 * Configures Cloudflare edge caching and Cache-Control response headers for the
 * `embed-ide-images.bernoussama.com` R2 custom domain via the Zone Rulesets API.
 *
 * Usage:
 *   vpx scripts/configure-r2-cache.ts --dry-run
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ZONE_ID=... vpx scripts/configure-r2-cache.ts
 */
import {
  buildR2CacheControlTransformRules,
  buildR2EdgeCacheRule,
  defaultImagesHost,
  type CloudflareRulesetRule,
} from "../src/kernel/image-cache-policy.ts";

const API_BASE = "https://api.cloudflare.com/client/v4";

interface RulesetResponse {
  success: boolean;
  errors?: Array<{ code: number; message: string }>;
  result?: {
    id: string;
    name?: string;
    description?: string;
    rules?: Array<Record<string, unknown> & { ref?: string }>;
  };
}

function mergeRules(
  existing: readonly (Record<string, unknown> & { ref?: string })[],
  managed: readonly CloudflareRulesetRule[],
): Array<Record<string, unknown> | CloudflareRulesetRule> {
  const managedRefs = new Set(managed.map((r) => r.ref));
  const preserved = existing.filter((rule) => !rule.ref || !managedRefs.has(rule.ref));
  return [...preserved, ...managed];
}

async function upsertPhaseRules(
  zoneId: string,
  token: string,
  phase: "http_request_cache_settings" | "http_response_headers_transform",
  managed: readonly CloudflareRulesetRule[],
): Promise<void> {
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
  const endpoint = `${API_BASE}/zones/${zoneId}/rulesets/phases/${phase}/entrypoint`;
  const currentRes = await fetch(endpoint, { headers });
  let existingRules: Array<Record<string, unknown> & { ref?: string }> = [];
  if (currentRes.ok) {
    const current = (await currentRes.json()) as RulesetResponse;
    if (!current.success) {
      throw new Error(
        `Failed to read ${phase} ruleset: ${JSON.stringify(current.errors ?? current)}`,
      );
    }
    existingRules = current.result?.rules ?? [];
  } else if (currentRes.status !== 404) {
    throw new Error(`Failed to read ${phase} ruleset (HTTP ${currentRes.status})`);
  }

  const nextRules = mergeRules(existingRules, managed);
  const updateRes = await fetch(endpoint, {
    method: "PUT",
    headers,
    body: JSON.stringify({ rules: nextRules }),
  });
  const updated = (await updateRes.json()) as RulesetResponse;
  if (!updateRes.ok || !updated.success) {
    throw new Error(
      `Failed to update ${phase} ruleset (HTTP ${updateRes.status}): ${JSON.stringify(updated.errors ?? updated)}`,
    );
  }
  console.log(`[r2-cache] Updated ${phase} (${managed.map((r) => r.ref).join(", ")})`);
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  let host = defaultImagesHost();
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--host" && args[i + 1]) {
      host = args[i + 1]!;
      i += 1;
    }
  }

  const cacheRules = [buildR2EdgeCacheRule(host)];
  const transformRules = [...buildR2CacheControlTransformRules(host)];

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          host,
          http_request_cache_settings: cacheRules,
          http_response_headers_transform: transformRules,
        },
        null,
        2,
      ),
    );
    return;
  }

  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const zoneId = process.env.CLOUDFLARE_ZONE_ID?.trim();
  if (!token || !zoneId) {
    throw new Error(
      "Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ZONE_ID (or pass --dry-run to preview the rulesets).",
    );
  }

  await upsertPhaseRules(zoneId, token, "http_request_cache_settings", cacheRules);
  await upsertPhaseRules(zoneId, token, "http_response_headers_transform", transformRules);
  console.log(`[r2-cache] Done. Verify with: vpx scripts/upload-r2-images.ts --check-headers`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
