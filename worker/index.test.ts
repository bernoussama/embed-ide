import { describe, expect, it } from "vitest";
import worker, {
  type R2BucketLike,
  type R2MultipartUploadLike,
  type R2ObjectBodyLike,
  type R2ObjectLike,
  type R2UploadedPartLike,
  type WorkerEnv,
} from "./index.ts";

class InMemoryR2Bucket implements R2BucketLike {
  readonly #objects = new Map<string, Uint8Array>();

  seed(key: string, data: string | Uint8Array): void {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    this.#objects.set(key, bytes);
  }

  async head(key: string): Promise<R2ObjectLike | null> {
    const bytes = this.#objects.get(key);
    if (!bytes) return null;
    return { key, size: bytes.byteLength, etag: `etag-${key}-${bytes.byteLength}` };
  }

  async get(
    key: string,
    options?: { range?: { offset?: number; length?: number } },
  ): Promise<R2ObjectBodyLike | null> {
    const bytes = this.#objects.get(key);
    if (!bytes) return null;
    const offset = options?.range?.offset ?? 0;
    const length = options?.range?.length ?? bytes.byteLength - offset;
    const slice = bytes.subarray(offset, offset + length);
    return {
      key,
      size: bytes.byteLength,
      etag: `etag-${key}-${bytes.byteLength}`,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(slice);
          controller.close();
        },
      }),
    };
  }

  async createMultipartUpload(key: string): Promise<R2MultipartUploadLike> {
    return this.resumeMultipartUpload(key, "upload-1");
  }

  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUploadLike {
    const partsMap = new Map<number, Uint8Array>();
    const objects = this.#objects;
    return {
      uploadId,
      key,
      async uploadPart(partNumber, value): Promise<R2UploadedPartLike> {
        const bytes =
          value instanceof ReadableStream
            ? new Uint8Array(await new Response(value).arrayBuffer())
            : new Uint8Array();
        partsMap.set(partNumber, bytes);
        return { partNumber, etag: `part-${partNumber}` };
      },
      async complete(parts): Promise<R2ObjectLike> {
        const ordered = [...parts]
          .sort((a, b) => a.partNumber - b.partNumber)
          .map((p) => partsMap.get(p.partNumber) ?? new Uint8Array());
        const total = ordered.reduce((sum, b) => sum + b.byteLength, 0);
        const merged = new Uint8Array(total);
        let pos = 0;
        for (const chunk of ordered) {
          merged.set(chunk, pos);
          pos += chunk.byteLength;
        }
        objects.set(key, merged);
        return { key, size: total, etag: `etag-${key}-${total}` };
      },
      async abort(): Promise<void> {
        partsMap.clear();
      },
    };
  }
}

function makeEnv(uploadToken?: string): { env: WorkerEnv; bucket: InMemoryR2Bucket } {
  const bucket = new InMemoryR2Bucket();
  bucket.seed("distros/debian.erofs", "0123456789abcdefghijklmnopqrstuvwxyz");
  const env: WorkerEnv = {
    ASSETS: {
      async fetch() {
        return new Response("<html></html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      },
    },
    IMAGES: bucket,
    ...(uploadToken ? { UPLOAD_TOKEN: uploadToken } : {}),
  };
  return { env, bucket };
}

describe("Cloudflare worker", () => {
  it("adds COOP and COEP isolation headers to SPA assets", async () => {
    const { env } = makeEnv();
    const res = await worker.fetch(new Request("https://embed-ide.example.com/"), env);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(res.headers.get("Cross-Origin-Embedder-Policy")).toBe("require-corp");
    expect(res.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
  });

  it("serves R2 EROFS images with HEAD, Range 206, and 416 handling", async () => {
    const { env } = makeEnv();

    const headRes = await worker.fetch(
      new Request("https://embed-ide.example.com/distros/debian.erofs", { method: "HEAD" }),
      env,
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("Content-Length")).toBe("36");
    expect(headRes.headers.get("Accept-Ranges")).toBe("bytes");
    expect(headRes.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");

    const rangeRes = await worker.fetch(
      new Request("https://embed-ide.example.com/distros/debian.erofs", {
        headers: { Range: "bytes=0-9" },
      }),
      env,
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get("Content-Range")).toBe("bytes 0-9/36");
    expect(rangeRes.headers.get("Content-Length")).toBe("10");
    expect(await rangeRes.text()).toBe("0123456789");

    const badRangeRes = await worker.fetch(
      new Request("https://embed-ide.example.com/distros/debian.erofs", {
        headers: { Range: "bytes=999-1000" },
      }),
      env,
    );
    expect(badRangeRes.status).toBe(416);
    expect(badRangeRes.headers.get("Content-Range")).toBe("bytes */36");
  });

  it("locks upload routes when UPLOAD_TOKEN is unset and rejects wrong tokens", async () => {
    const { env: lockedEnv } = makeEnv();
    const lockedRes = await worker.fetch(
      new Request("https://embed-ide.example.com/__r2-upload/init", { method: "POST" }),
      lockedEnv,
    );
    expect(lockedRes.status).toBe(404);

    const { env: armedEnv } = makeEnv("secret-123");
    const unauthRes = await worker.fetch(
      new Request("https://embed-ide.example.com/__r2-upload/init", {
        method: "POST",
        headers: { Authorization: "Bearer wrong" },
        body: JSON.stringify({ key: "distros/debian.erofs" }),
      }),
      armedEnv,
    );
    expect(unauthRes.status).toBe(401);
  });
});
