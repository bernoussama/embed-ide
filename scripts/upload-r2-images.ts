import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { open, stat } from "node:fs/promises";
import path from "node:path";

const WORKER_NAME = "embed-ide";
const BUCKET_NAME = "embed-ide-images";
const DEFAULT_WORKER_URL = "https://embed-ide.bernoussama.workers.dev";
const PART_SIZE_BYTES = 32 * 1024 * 1024;
const PART_CONCURRENCY = 3;
const MAX_PART_RETRIES = 3;

interface ImageAssetSpec {
  localPath: string;
  key: string;
  method: "direct" | "multipart";
}

const ASSETS: readonly ImageAssetSpec[] = [
  {
    localPath: path.resolve("public/distros/debian.erofs"),
    key: "distros/debian.erofs",
    method: "direct",
  },
  {
    localPath: path.resolve("public/toolchains/arduino-avr-esp32.erofs"),
    key: "toolchains/arduino-avr-esp32.erofs",
    method: "multipart",
  },
];

function runCf(args: string[], quiet = false): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", ["exec", "cf", ...args], {
      stdio: quiet ? ["ignore", "ignore", "pipe"] : "inherit",
    });
    let errBuf = "";
    if (quiet && child.stderr) {
      child.stderr.on("data", (d: Buffer) => {
        errBuf += d.toString();
      });
    }
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`cf ${args[0] ?? ""} exited with code ${code}${errBuf ? `: ${errBuf}` : ""}`));
    });
  });
}

async function readFileSlice(
  handle: Awaited<ReturnType<typeof open>>,
  offset: number,
  length: number,
): Promise<Uint8Array> {
  const buf = Buffer.allocUnsafe(length);
  let total = 0;
  while (total < length) {
    const { bytesRead } = await handle.read(buf, total, length - total, offset + total);
    if (bytesRead === 0) break;
    total += bytesRead;
  }
  return buf.subarray(0, total);
}

async function checkExistingRemoteSize(workerUrl: string, key: string, expectedSize: number): Promise<boolean> {
  try {
    const res = await fetch(`${workerUrl}/${key}`, { method: "HEAD" });
    if (res.status !== 200) return false;
    const remoteSize = Number(res.headers.get("content-length") ?? "0");
    return remoteSize === expectedSize;
  } catch {
    return false;
  }
}

async function uploadDirect(spec: ImageAssetSpec): Promise<void> {
  console.log(`[deploy:images] Uploading ${spec.key} directly via cf r2 objects put...`);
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

async function uploadMultipart(spec: ImageAssetSpec, workerUrl: string, token: string): Promise<void> {
  const fileStat = await stat(spec.localPath);
  const totalBytes = fileStat.size;
  const totalParts = Math.ceil(totalBytes / PART_SIZE_BYTES);
  console.log(
    `[deploy:images] Uploading ${spec.key} (${(totalBytes / (1024 * 1024)).toFixed(1)} MiB) in ${totalParts} parts via ${workerUrl}...`,
  );

  // Brief retry loop in case the newly set Worker secret is still propagating across edge isolates.
  let initData: { uploadId: string; key: string } | null = null;
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    const initRes = await fetch(`${workerUrl}/__r2-upload/init`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        key: spec.key,
        contentType: "application/octet-stream",
      }),
    });
    if (initRes.ok) {
      initData = (await initRes.json()) as { uploadId: string; key: string };
      break;
    }
    if ((initRes.status === 404 || initRes.status === 401) && attempt < 6) {
      console.log(`[deploy:images] Waiting for Worker secret propagation (attempt ${attempt}/6)...`);
      await new Promise((r) => setTimeout(r, 2500));
      continue;
    }
    throw new Error(`Multipart init failed (${initRes.status}): ${await initRes.text()}`);
  }

  if (!initData) {
    throw new Error("Multipart init did not return uploadId");
  }

  const fh = await open(spec.localPath, "r");
  const completedParts: Array<{ partNumber: number; etag: string }> = [];
  let nextPart = 1;
  let aborted = false;

  try {
    const workerLoop = async () => {
      while (true) {
        const partNumber = nextPart;
        nextPart += 1;
        if (partNumber > totalParts) return;

        const offset = (partNumber - 1) * PART_SIZE_BYTES;
        const length = Math.min(PART_SIZE_BYTES, totalBytes - offset);
        const bytes = await readFileSlice(fh, offset, length);

        let uploaded: { partNumber: number; etag: string } | null = null;
        let lastErr: unknown;

        for (let retry = 1; retry <= MAX_PART_RETRIES; retry += 1) {
          try {
            const url = new URL(`${workerUrl}/__r2-upload/part`);
            url.searchParams.set("key", spec.key);
            url.searchParams.set("uploadId", initData!.uploadId);
            url.searchParams.set("partNumber", String(partNumber));

            const res = await fetch(url, {
              method: "PUT",
              headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/octet-stream",
              },
              body: bytes as unknown as BodyInit,
            });
            if (!res.ok) {
              throw new Error(`HTTP ${res.status}: ${await res.text()}`);
            }
            uploaded = (await res.json()) as { partNumber: number; etag: string };
            break;
          } catch (err) {
            lastErr = err;
            console.warn(
              `[deploy:images] Part ${partNumber}/${totalParts} retry ${retry}/${MAX_PART_RETRIES}: ${err instanceof Error ? err.message : String(err)}`,
            );
            await new Promise((r) => setTimeout(r, 1000 * retry));
          }
        }

        if (!uploaded) {
          throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
        }
        completedParts.push(uploaded);
        console.log(`[deploy:images] ${spec.key}: uploaded part ${completedParts.length}/${totalParts}`);
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(PART_CONCURRENCY, totalParts) }, () => workerLoop()),
    );

    completedParts.sort((a, b) => a.partNumber - b.partNumber);
    const completeRes = await fetch(`${workerUrl}/__r2-upload/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        key: spec.key,
        uploadId: initData.uploadId,
        parts: completedParts,
      }),
    });
    if (!completeRes.ok) {
      throw new Error(`Multipart complete failed (${completeRes.status}): ${await completeRes.text()}`);
    }
    const result = (await completeRes.json()) as { ok: boolean; key: string; size: number };
    console.log(`[deploy:images] Completed ${result.key} (${result.size} bytes)`);
  } catch (err) {
    aborted = true;
    await fetch(`${workerUrl}/__r2-upload/abort`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ key: spec.key, uploadId: initData.uploadId }),
    }).catch(() => {});
    throw err;
  } finally {
    await fh.close();
    if (aborted) {
      console.error(`[deploy:images] Aborted multipart upload for ${spec.key}`);
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  let workerUrl = DEFAULT_WORKER_URL;
  let skipExisting = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--url" && args[i + 1]) {
      workerUrl = args[i + 1]!.replace(/\/+$/, "");
      i += 1;
    } else if (args[i] === "--skip-existing") {
      skipExisting = true;
    }
  }

  const pending: ImageAssetSpec[] = [];
  for (const spec of ASSETS) {
    const st = await stat(spec.localPath);
    if (skipExisting && (await checkExistingRemoteSize(workerUrl, spec.key, st.size))) {
      console.log(`[deploy:images] Skipping ${spec.key} (already uploaded with size ${st.size})`);
      continue;
    }
    pending.push(spec);
  }

  if (pending.length === 0) {
    console.log("[deploy:images] All EROFS images already present in R2.");
    return;
  }

  for (const spec of pending.filter((s) => s.method === "direct")) {
    await uploadDirect(spec);
  }

  const multipartSpecs = pending.filter((s) => s.method === "multipart");
  if (multipartSpecs.length === 0) return;

  const token = crypto.randomBytes(32).toString("hex");
  console.log("[deploy:images] Setting temporary UPLOAD_TOKEN secret on Worker...");
  await runCf(
    ["workers", "secrets", "update", "UPLOAD_TOKEN", "--worker", WORKER_NAME, "--type", "secret_text", "--text", token],
    true,
  );

  try {
    for (const spec of multipartSpecs) {
      await uploadMultipart(spec, workerUrl, token);
    }
  } finally {
    console.log("[deploy:images] Deleting temporary UPLOAD_TOKEN secret...");
    await runCf([
      "workers",
      "secrets",
      "delete",
      "UPLOAD_TOKEN",
      "--worker",
      WORKER_NAME,
      "--force",
    ]).catch((err) => {
      console.warn(
        `[deploy:images] Warning removing UPLOAD_TOKEN: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
