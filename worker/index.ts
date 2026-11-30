interface R2RangeOption {
  offset?: number;
  length?: number;
  suffix?: number;
}

interface R2PutHttpMetadata {
  contentType?: string;
}

export interface R2ObjectLike {
  readonly key: string;
  readonly size: number;
  readonly etag: string;
  readonly httpEtag?: string;
}

export interface R2ObjectBodyLike extends R2ObjectLike {
  readonly body: ReadableStream<Uint8Array>;
}

export interface R2UploadedPartLike {
  partNumber: number;
  etag: string;
}

export interface R2MultipartUploadLike {
  readonly uploadId: string;
  readonly key: string;
  uploadPart(
    partNumber: number,
    value: ReadableStream<Uint8Array> | ArrayBuffer | ArrayBufferView | string | Blob,
  ): Promise<R2UploadedPartLike>;
  complete(uploadedParts: R2UploadedPartLike[]): Promise<R2ObjectLike>;
  abort(): Promise<void>;
}

export interface R2BucketLike {
  head(key: string): Promise<R2ObjectLike | null>;
  get(key: string, options?: { range?: R2RangeOption }): Promise<R2ObjectBodyLike | null>;
  createMultipartUpload(
    key: string,
    options?: { httpMetadata?: R2PutHttpMetadata },
  ): Promise<R2MultipartUploadLike>;
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUploadLike;
}

export interface WorkerEnv {
  ASSETS: { fetch(request: Request | string): Promise<Response> };
  IMAGES: R2BucketLike;
  UPLOAD_TOKEN?: string;
}

const ISOLATION_HEADERS: Record<string, string> = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

function withIsolationHeaders(res: Response, includeCorp = false): Response {
  const headers = new Headers(res.headers);
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Cross-Origin-Embedder-Policy", "require-corp");
  if (includeCorp) {
    headers.set("Cross-Origin-Resource-Policy", "same-origin");
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...ISOLATION_HEADERS,
    },
  });
}

function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

function sanitizeImageKey(rawKey: string): string | null {
  let decoded = rawKey;
  try {
    decoded = decodeURIComponent(rawKey);
  } catch {
    return null;
  }
  const normalized = decoded.replace(/^\/+/, "");
  if (!normalized || normalized.includes("\\")) return null;
  const parts = normalized.split("/");
  if (parts.some((p) => !p || p === "." || p === "..")) return null;
  if (!normalized.startsWith("distros/") && !normalized.startsWith("toolchains/")) {
    return null;
  }
  return normalized;
}

function parseByteRange(
  rangeHeader: string,
  size: number,
): { start: number; end: number } | "invalid" {
  const spec = rangeHeader.slice("bytes=".length).split(",")[0]?.trim() ?? "";
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match || (match[1] === "" && match[2] === "")) return "invalid";

  let start: number;
  let end: number;
  if (match[1] === "") {
    const suffixLen = Number(match[2]);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return "invalid";
    start = Math.max(0, size - suffixLen);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) {
    return "invalid";
  }
  return { start, end };
}

async function handleUploadRoute(
  request: Request,
  env: WorkerEnv,
  url: URL,
): Promise<Response> {
  if (!env.UPLOAD_TOKEN) {
    return new Response("Not Found\n", { status: 404, headers: ISOLATION_HEADERS });
  }

  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${env.UPLOAD_TOKEN}`;
  if (!timingSafeEqualString(auth, expected)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const action = url.pathname.slice("/__r2-upload/".length);

  if (action === "init" && request.method === "POST") {
    const payload = (await request.json().catch(() => null)) as {
      key?: string;
      contentType?: string;
    } | null;
    const key = payload?.key ? sanitizeImageKey(payload.key) : null;
    if (!key) return jsonResponse({ error: "Invalid image key" }, 400);

    const multipart = await env.IMAGES.createMultipartUpload(key, {
      httpMetadata: {
        contentType: payload?.contentType ?? "application/octet-stream",
      },
    });
    return jsonResponse({ uploadId: multipart.uploadId, key: multipart.key });
  }

  if (action === "part" && request.method === "PUT") {
    const rawKey = url.searchParams.get("key") ?? "";
    const uploadId = url.searchParams.get("uploadId") ?? "";
    const partNumber = Number(url.searchParams.get("partNumber"));
    const key = sanitizeImageKey(rawKey);
    if (!key || !uploadId || !Number.isInteger(partNumber) || partNumber < 1) {
      return jsonResponse({ error: "Invalid multipart parameters" }, 400);
    }
    if (!request.body) {
      return jsonResponse({ error: "Missing part body" }, 400);
    }

    const upload = env.IMAGES.resumeMultipartUpload(key, uploadId);
    const uploaded = await upload.uploadPart(partNumber, request.body);
    return jsonResponse({ partNumber: uploaded.partNumber, etag: uploaded.etag });
  }

  if (action === "complete" && request.method === "POST") {
    const payload = (await request.json().catch(() => null)) as {
      key?: string;
      uploadId?: string;
      parts?: R2UploadedPartLike[];
    } | null;
    const key = payload?.key ? sanitizeImageKey(payload.key) : null;
    if (!key || !payload?.uploadId || !Array.isArray(payload.parts)) {
      return jsonResponse({ error: "Invalid complete payload" }, 400);
    }

    const upload = env.IMAGES.resumeMultipartUpload(key, payload.uploadId);
    const obj = await upload.complete(payload.parts);
    return jsonResponse({ ok: true, key: obj.key, size: obj.size, etag: obj.etag });
  }

  if (action === "abort" && request.method === "POST") {
    const payload = (await request.json().catch(() => null)) as {
      key?: string;
      uploadId?: string;
    } | null;
    const key = payload?.key ? sanitizeImageKey(payload.key) : null;
    if (!key || !payload?.uploadId) {
      return jsonResponse({ error: "Invalid abort payload" }, 400);
    }

    const upload = env.IMAGES.resumeMultipartUpload(key, payload.uploadId);
    await upload.abort();
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: "Unsupported upload action" }, 405);
}

async function handleR2ImageRequest(
  request: Request,
  env: WorkerEnv,
  url: URL,
): Promise<Response> {
  const key = sanitizeImageKey(url.pathname);
  if (!key) {
    return new Response("Forbidden\n", { status: 403, headers: ISOLATION_HEADERS });
  }

  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, {
      status: 405,
      headers: {
        ...ISOLATION_HEADERS,
        "Cross-Origin-Resource-Policy": "same-origin",
        Allow: "GET, HEAD",
      },
    });
  }

  const head = await env.IMAGES.head(key);
  if (!head) {
    return new Response(`Missing image: /${key}\n`, {
      status: 404,
      headers: {
        ...ISOLATION_HEADERS,
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  }

  const etag = head.httpEtag ?? `"${head.etag}"`;
  const baseHeaders: Record<string, string> = {
    ...ISOLATION_HEADERS,
    "Cross-Origin-Resource-Policy": "same-origin",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=86400",
    "Content-Type": "application/octet-stream",
    ETag: etag,
  };

  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: baseHeaders });
  }

  const rangeHeader = request.headers.get("range");
  if (rangeHeader && rangeHeader.startsWith("bytes=")) {
    const parsed = parseByteRange(rangeHeader, head.size);
    if (parsed === "invalid") {
      return new Response(null, {
        status: 416,
        headers: {
          ...baseHeaders,
          "Content-Range": `bytes */${head.size}`,
        },
      });
    }

    const length = parsed.end - parsed.start + 1;
    const rangeHeaders: Record<string, string> = {
      ...baseHeaders,
      "Content-Range": `bytes ${parsed.start}-${parsed.end}/${head.size}`,
      "Content-Length": String(length),
    };

    if (method === "HEAD") {
      return new Response(null, { status: 206, headers: rangeHeaders });
    }

    const obj = await env.IMAGES.get(key, {
      range: { offset: parsed.start, length },
    });
    if (!obj) {
      return new Response(`Missing image: /${key}\n`, {
        status: 404,
        headers: {
          ...ISOLATION_HEADERS,
          "Cross-Origin-Resource-Policy": "same-origin",
        },
      });
    }

    return new Response(obj.body, {
      status: 206,
      headers: rangeHeaders,
    });
  }

  if (method === "HEAD") {
    return new Response(null, {
      status: 200,
      headers: {
        ...baseHeaders,
        "Content-Length": String(head.size),
      },
    });
  }

  const obj = await env.IMAGES.get(key);
  if (!obj) {
    return new Response(`Missing image: /${key}\n`, {
      status: 404,
      headers: {
        ...ISOLATION_HEADERS,
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  }

  return new Response(obj.body, {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Length": String(head.size),
    },
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/__r2-upload/")) {
      return handleUploadRoute(request, env, url);
    }

    if (url.pathname.startsWith("/distros/") || url.pathname.startsWith("/toolchains/")) {
      return handleR2ImageRequest(request, env, url);
    }

    const assetRes = await env.ASSETS.fetch(request);
    return withIsolationHeaders(assetRes, true);
  },
};
