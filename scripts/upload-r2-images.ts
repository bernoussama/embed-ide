import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { BUILD_CACHE_ASSET } from "../src/toolchain/build-cache.ts";
import { RP2040_RUST_ASSET } from "../src/toolchain/rp2040-rust.ts";

const BUCKET_NAME = "embed-ide-images";
const DEFAULT_IMAGES_BASE_URL = "https://embed-ide-images.bernoussama.com";
const CF_DIRECT_UPLOAD_LIMIT_BYTES = 300 * 1024 * 1024;

interface ImageAssetSpec {
  localPath: string;
  key: string;
}

const RUST_ASSET: ImageAssetSpec = {
  localPath: path.resolve(`public${RP2040_RUST_ASSET}`),
  key: RP2040_RUST_ASSET.slice(1),
};

const BUILD_CACHE: ImageAssetSpec = {
  localPath: path.resolve(`public${BUILD_CACHE_ASSET}`),
  key: BUILD_CACHE_ASSET.slice(1),
};

const ASSETS: readonly ImageAssetSpec[] = [
  {
    localPath: path.resolve("public/distros/debian.erofs"),
    key: "distros/debian.erofs",
  },
  {
    localPath: path.resolve("public/toolchains/arduino-avr-esp32.erofs"),
    key: "toolchains/arduino-avr-esp32.erofs",
  },
];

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
  console.log(`[deploy:images] Uploading ${spec.key} via cf r2 objects put...`);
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

  const pending: Array<{ spec: ImageAssetSpec; size: number }> = [];
  const selected = args.includes("--rust-only")
    ? [RUST_ASSET]
    : args.includes("--cache-only")
      ? [BUILD_CACHE]
      : ASSETS;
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
          `  - ${spec.key} (${(size / (1024 * 1024)).toFixed(1)} MiB) from ${spec.localPath}`,
      )
      .join("\n");
    throw new Error(
      [
        `[deploy:images] Cannot upload object(s) >= 300 MiB directly with \`cf r2 objects put\`:`,
        details,
        `Use an S3-compatible multipart uploader against your R2 S3 endpoint instead, e.g.:`,
        `  rclone copyto <local-file> r2:${BUCKET_NAME}/<key>`,
        `  aws s3 cp <local-file> s3://${BUCKET_NAME}/<key> --endpoint-url https://<ACCOUNT_ID>.r2.cloudflarestorage.com`,
        `Or re-run with \`--skip-existing\` once the object is uploaded to ${BUCKET_NAME}.`,
      ].join("\n"),
    );
  }

  for (const { spec } of pending) {
    await uploadDirect(spec);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
