import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, lazyPlugins } from "vite-plus";
import { cacheControlForImageKey } from "./src/kernel/image-cache-policy.ts";
import { DEFAULT_PROD_IMAGES_BASE_URL } from "./src/kernel/image-base-url.ts";

const require = createRequire(import.meta.url);

function resolveAppVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(path.resolve(import.meta.dirname, "package.json"), "utf8"),
    ) as {
      version?: unknown;
    };
    return typeof pkg.version === "string" ? pkg.version : "";
  } catch {
    return "";
  }
}

function resolveAppCommit(): string {
  const fromEnv = process.env.GITHUB_SHA?.trim();
  if (fromEnv) return fromEnv.slice(0, 7);
  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

const APP_VERSION = resolveAppVersion();
const APP_COMMIT = resolveAppCommit();

const ISOLATION_HEADERS: Record<string, string> = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

const CLOUDFLARE_STATIC_HEADERS = [
  "/*",
  "  Cross-Origin-Opener-Policy: same-origin",
  "  Cross-Origin-Embedder-Policy: require-corp",
  "  Cross-Origin-Resource-Policy: same-origin",
  "",
  "/assets/*",
  "  Cache-Control: public, max-age=31536000, immutable",
  "",
].join("\n");

/** Large files served from public/ or, when absent there, from the public image bucket. */
const IMAGE_PATH = /^\/(distros|toolchains|tools)\//;

function setIsolationHeaders(res: ServerResponse): void {
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
}

function handleRangeAsset(
  publicDir: string,
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
  useProdCacheHeaders = false,
): void {
  const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
  if (!IMAGE_PATH.test(urlPath)) {
    next();
    return;
  }

  let decoded = urlPath;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8", ...ISOLATION_HEADERS });
    res.end("Bad URL encoding\n");
    return;
  }

  const relative = path.posix.normalize(decoded).replace(/^\/+/, "");
  if (!IMAGE_PATH.test(`/${relative}`)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", ...ISOLATION_HEADERS });
    res.end("Forbidden\n");
    return;
  }

  const filePath = path.join(publicDir, relative);
  if (!existsSync(filePath)) {
    // A fresh clone has no local images (they are large and gitignored), so read the public ones.
    // Images built into public/ take precedence.
    res.writeHead(302, {
      ...ISOLATION_HEADERS,
      Location: `${DEFAULT_PROD_IMAGES_BASE_URL}${encodeURI(`/${relative}`)}`,
      "Cache-Control": "no-store",
    });
    res.end();
    return;
  }

  const st = statSync(filePath);
  if (!st.isFile()) {
    next();
    return;
  }

  const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const baseHeaders: Record<string, string> = {
    ...ISOLATION_HEADERS,
    "Cross-Origin-Resource-Policy": "same-origin",
    "Accept-Ranges": "bytes",
    "Cache-Control": useProdCacheHeaders ? cacheControlForImageKey(relative) : "no-cache",
    "Content-Type": "application/octet-stream",
    ETag: etag,
  };

  const method = (req.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    res.writeHead(405, baseHeaders);
    res.end();
    return;
  }

  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, baseHeaders);
    res.end();
    return;
  }

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === "string" && rangeHeader.startsWith("bytes=")) {
    const spec = rangeHeader.slice("bytes=".length).split(",")[0]?.trim() ?? "";
    const match = /^(\d*)-(\d*)$/.exec(spec);
    if (!match || (match[1] === "" && match[2] === "")) {
      res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${st.size}` });
      res.end();
      return;
    }

    let start: number;
    let end: number;
    if (match[1] === "") {
      const suffixLen = Number(match[2]);
      if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
        res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${st.size}` });
        res.end();
        return;
      }
      start = Math.max(0, st.size - suffixLen);
      end = st.size - 1;
    } else {
      start = Number(match[1]);
      end = match[2] === "" ? st.size - 1 : Math.min(Number(match[2]), st.size - 1);
    }

    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      start > end ||
      start >= st.size
    ) {
      res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${st.size}` });
      res.end();
      return;
    }

    res.writeHead(206, {
      ...baseHeaders,
      "Content-Range": `bytes ${start}-${end}/${st.size}`,
      "Content-Length": String(end - start + 1),
    });
    if (method === "HEAD") {
      res.end();
      return;
    }
    const stream = createReadStream(filePath, { start, end });
    stream.on("error", () => res.destroy());
    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    "Content-Length": String(st.size),
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(filePath);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

function embedIdeAssetsPlugin(): Plugin {
  const publicDir = path.resolve(import.meta.dirname, "public");
  const attach = (
    middlewares: {
      use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
    },
    useProdCacheHeaders: boolean,
  ) => {
    middlewares.use((req, res, next) => {
      setIsolationHeaders(res);
      handleRangeAsset(publicDir, req, res, next, useProdCacheHeaders);
    });
  };
  return {
    name: "embed-ide-isolation-and-range",
    configureServer(server) {
      attach(server.middlewares, false);
    },
    configurePreviewServer(server) {
      attach(server.middlewares, true);
    },
    generateBundle() {
      if (!this.environment || this.environment.name === "client") {
        for (const fileName of [
          "pwa-sw.js",
          "pwa/manifest.webmanifest",
          "pwa/icon-192.png",
          "pwa/icon-512.png",
          "og.png",
        ]) {
          this.emitFile({
            type: "asset",
            fileName,
            source: readFileSync(path.join(publicDir, fileName)),
          });
        }
        const pinDir = path.join(publicDir, "pin");
        if (existsSync(pinDir)) {
          for (const fileName of readdirSync(pinDir).filter((f) => f.endsWith(".mp3"))) {
            this.emitFile({
              type: "asset",
              fileName: `pin/${fileName}`,
              source: readFileSync(path.join(pinDir, fileName)),
            });
          }
        }
        // Upstream unkernel notices (GPL-2.0 text, MIT text, third-party list), copied from node_modules so they match the shipped kernel.
        const unkernelDir = path.dirname(require.resolve("unkernel/package.json"));
        for (const fileName of ["LICENSE", "LICENSE-MIT", "THIRD-PARTY.md"]) {
          this.emitFile({
            type: "asset",
            fileName: `licenses/unkernel/${fileName}`,
            source: readFileSync(path.join(unkernelDir, fileName)),
          });
        }
        this.emitFile({
          type: "asset",
          fileName: "THIRD-PARTY-NOTICES.md",
          source: readFileSync(path.join(import.meta.dirname, "THIRD-PARTY-NOTICES.md")),
        });
        this.emitFile({
          type: "asset",
          fileName: "_headers",
          source: CLOUDFLARE_STATIC_HEADERS,
        });
      }
    },
  };
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __APP_COMMIT__: JSON.stringify(APP_COMMIT),
  },
  // Vendored agent skills and generated design mockups keep their own formatting.
  fmt: { ignorePatterns: [".agents/**", "docs/design/**"] },
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
    // Rules that misfire on Vitest mocks and fetch stubs.
    overrides: [
      {
        files: ["**/*.test.ts", "**/*.test.tsx"],
        rules: {
          "typescript/unbound-method": "off",
          "typescript/no-base-to-string": "off",
          "typescript/no-misused-spread": "off",
        },
      },
    ],
  },
  plugins: lazyPlugins(() => [
    react(),
    tailwindcss(),
    embedIdeAssetsPlugin(),
    ...(process.env.VITEST ? [] : [cloudflare()]),
  ]),
  optimizeDeps: {
    exclude: ["unkernel"],
    include: [
      "avr8js",
      "monaco-editor/editor/editor.api.js",
      "monaco-editor/features/codicon/register.js",
      "monaco-editor/features/find/register.js",
      "monaco-editor/languages/definitions/cpp/register.js",
      "monaco-editor/languages/definitions/rust/register.js",
      "monaco-editor/languages/definitions/python/register.js",
      "monaco-editor/languages/definitions/xml/register.js",
      "monaco-editor/languages/definitions/yaml/register.js",
      "monaco-editor/languages/definitions/markdown/register.js",
      "monaco-editor/languages/definitions/shell/register.js",
      "monaco-editor/languages/definitions/ini/register.js",
      "monaco-editor/languages/features/json/register.js",
    ],
  },
  worker: {
    format: "es",
  },
  build: {
    target: "esnext",
    copyPublicDir: false,
  },
});
