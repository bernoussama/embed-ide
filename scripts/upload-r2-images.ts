import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { cacheControlForImageKey } from "../src/kernel/image-cache-policy.ts";
import { CLANGD_ASSET_PATH } from "../src/lsp/paths.ts";
import { BUILD_CACHE_ASSET } from "../src/toolchain/build-cache.ts";
import { RP2040_RUST_ASSET } from "../src/toolchain/rp2040-rust.ts";

const BUCKET_NAME = "embed-ide-images";
const DEFAULT_IMAGES_BASE_URL = "https://embed-ide-images.bernoussama.com";
const CF_DIRECT_UPLOAD_LIMIT_BYTES = 300 * 1024 * 1024;

interface ImageAssetSpec {
  localPath: string;
  key: string;
  cacheControl: string;
}

function assetSpec(assetPath: string): ImageAssetSpec {
  const key = assetPath.replace(/^\/+/, "");
  return {
    localPath: path.resolve(`public/${key}`),
    key,
    cacheControl: cacheControlForImageKey(key),
  };
}

const RUST_ASSET: ImageAssetSpec = assetSpec(RP2040_RUST_ASSET);
const BUILD_CACHE: ImageAssetSpec = assetSpec(BUILD_CACHE_ASSET);
const CLANGD_ASSET: ImageAssetSpec = assetSpec(CLANGD_ASSET_PATH);

const ASSETS: readonly ImageAssetSpec[] = [
  assetSpec("/distros/debian.erofs"),
  assetSpec("/toolchains/arduino-avr-esp32.erofs"),
];

const ALL_ASSETS: readonly ImageAssetSpec[] = [...ASSETS, RUST_ASSET, BUILD_CACHE, CLANGD_ASSET];

function runCf(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", ["exec", "cf", ...args], {
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`cf ${args[0] ?? ""} exited with code ${code}`));
    });
  });
}

async function checkExistingRemoteSize(
  baseUrl: string,
  key: string,
  expectedSize: number,
): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/${key}`, { method: "HEAD" });
    if (res.status !== 200) return false;
    const remoteSize = Number(res.headers.get("content-length") ?? "0");
    return remoteSize === expectedSize;
  } catch {
    return false;
  }
}

async function uploadDirect(spec: ImageAssetSpec): Promise<void> {
  console.log(
    `[deploy:images] Uploading ${spec.key} via cf r2 objects put (expected Cache-Control: ${spec.cacheControl})...`,
  );
  await runCf([
    "r2",
    "objects",
    "put",
    spec.key,
    "--bucket-name",
    BUCKET_NAME,
    "--file",
    spec.localPath,
    "--content-type",
    "application/octet-stream",
  ]);
  console.log(`[deploy:images] Uploaded ${spec.key}`);
}

async function checkRemoteHeaders(
  baseUrl: string,
  specs: readonly ImageAssetSpec[],
): Promise<boolean> {
  let ok = true;
  for (const spec of specs) {
    const res = await fetch(`${baseUrl}/${spec.key}`, {
      method: "GET",
      headers: { Range: "bytes=0-4095" },
    });
    const cacheControl = res.headers.get("cache-control");
    const cfCache = res.headers.get("cf-cache-status");
    const hasCc = Boolean(cacheControl && cacheControl.includes("max-age="));
    const isDynamic = (cfCache ?? "").toUpperCase() === "DYNAMIC";
    const statusOk = res.status === 206 || res.status === 200;
    const pass = statusOk && hasCc && !isDynamic;
    if (!pass) ok = false;
    console.log(
      `[${pass ? "OK" : "FAIL"}] ${spec.key} -> HTTP ${res.status} | cache-control=${cacheControl ?? "(missing)"} | cf-cache-status=${cfCache ?? "(missing)"}`,
    );
  }
  return ok;
}

async function main() {
  const args = process.argv.slice(2);
  let baseUrl = (process.env.VITE_IMAGES_BASE_URL?.trim() || DEFAULT_IMAGES_BASE_URL).replace(
    /\/+$/,
    "",
  );
  let skipExisting = false;

  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--url" && args[i + 1]) {
      baseUrl = args[i + 1]!.replace(/\/+$/, "");
      i += 1;
    } else if (args[i] === "--skip-existing") {
      skipExisting = true;
    }
  }

  const selected = args.includes("--rust-only")
    ? [RUST_ASSET]
    : args.includes("--cache-only")
      ? [BUILD_CACHE]
      : args.includes("--clangd-only")
        ? [CLANGD_ASSET]
        : args.includes("--all")
          ? ALL_ASSETS
          : ASSETS;

  if (args.includes("--check-headers")) {
    const targets = args.some((a) => ["--rust-only", "--cache-only", "--clangd-only"].includes(a))
      ? selected
      : ALL_ASSETS;
    const ok = await checkRemoteHeaders(baseUrl, targets);
    if (!ok) {
      throw new Error(
        "[deploy:images] One or more R2 assets are missing Cache-Control or returning cf-cache-status: DYNAMIC. Run `vpx scripts/configure-r2-cache.ts`.",
      );
    }
    return;
  }

  const pending: Array<{ spec: ImageAssetSpec; size: number }> = [];
  for (const spec of selected) {
    const st = await stat(spec.localPath);
    if (skipExisting && (await checkExistingRemoteSize(baseUrl, spec.key, st.size))) {
      console.log(`[deploy:images] Skipping ${spec.key} (already uploaded with size ${st.size})`);
      continue;
    }
    pending.push({ spec, size: st.size });
  }

  if (pending.length === 0) {
    console.log(`[deploy:images] All selected assets already present on ${baseUrl}.`);
    return;
  }

  const oversized = pending.filter((entry) => entry.size >= CF_DIRECT_UPLOAD_LIMIT_BYTES);
  if (oversized.length > 0) {
    const details = oversized
      .map(
        ({ spec, size }) =>
          `  - ${spec.key} (${(size / (1024 * 1024)).toFixed(1)} MiB) from ${spec.localPath}\n` +
          `    rclone copyto "${spec.localPath}" "r2:${BUCKET_NAME}/${spec.key}" --header-upload "Cache-Control: ${spec.cacheControl}"\n` +
          `    aws s3 cp "${spec.localPath}" "s3://${BUCKET_NAME}/${spec.key}" --cache-control "${spec.cacheControl}" --content-type application/octet-stream --endpoint-url https://<ACCOUNT_ID>.r2.cloudflarestorage.com`,
      )
      .join("\n");
    throw new Error(
      [
        `[deploy:images] Cannot upload object(s) >= 300 MiB directly with \`cf r2 objects put\`:`,
        details,
        `Or re-run with \`--skip-existing\` once the object is uploaded to ${BUCKET_NAME}.`,
      ].join("\n"),
    );
  }

  for (const { spec } of pending) {
    await uploadDirect(spec);
  }
  console.log(
    `[deploy:images] Reminder: cf r2 objects put does not set Cache-Control metadata; ensure zone cache rules are applied via \`vpx scripts/configure-r2-cache.ts\`.`,
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
