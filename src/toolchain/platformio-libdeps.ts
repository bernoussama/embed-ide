import type { KernelHandle } from "unkernel/web";
import { isBuiltinLibraryName, type PlatformIOLocalLibDep } from "./platformio.ts";

export const ARDUINO_LIBRARY_INDEX_URL =
  "https://downloads.arduino.cc/libraries/library_index.json.gz";
export const PIO_REGISTRY_API_BASE = "https://api.registry.platformio.org/v3";
export const VM_ARDUINO_LIB_CACHE_ROOT = "/var/cache/embed-ide/arduino-libs";
export const LIB_INDEX_CACHE_NAME = "embed-ide-arduino-lib-index-v1";
export const LIB_INDEX_TTL_MS = 24 * 60 * 60 * 1000;

const MAX_TRANSITIVE_DEPTH = 6;
const MAX_RESOLVED_LIBRARIES = 40;

export type ParsedLibDepSpec =
  | {
      kind: "local";
      alias?: string;
      targetPath: string;
      raw: string;
    }
  | {
      kind: "github";
      alias?: string;
      owner: string;
      repo: string;
      ref?: string;
      url: string;
      raw: string;
    }
  | {
      kind: "url";
      alias?: string;
      url: string;
      nameHint?: string;
      raw: string;
    }
  | {
      kind: "registry";
      alias?: string;
      owner?: string;
      name: string;
      versionConstraint?: string;
      raw: string;
    };

export interface ArduinoIndexDependency {
  name: string;
  version?: string;
}

export interface ArduinoIndexEntry {
  name: string;
  version: string;
  author?: string;
  maintainer?: string;
  sentence?: string;
  repository?: string;
  url: string;
  checksum?: string;
  dependencies?: ArduinoIndexDependency[];
}

export interface CompiledArduinoIndex {
  byName: Map<string, ArduinoIndexEntry[]>;
  byGithubRepo: Map<string, ArduinoIndexEntry[]>;
}

export interface EnsurePlatformIOLibDepsOptions {
  libDeps: readonly string[];
  boardFamily: "avr" | "esp32" | null;
  localLibraryNames?: Iterable<string>;
  installedLibdepNames?: Iterable<string>;
  localLibDeps?: readonly PlatformIOLocalLibDep[];
  onLog?: (chunk: string) => void;
  fetchImpl?: typeof fetch;
  cacheStorage?: CacheStorage | null;
  preloadedIndex?: CompiledArduinoIndex;
  strictTransitives?: boolean;
  signal?: AbortSignal;
}

export interface EnsureLibDepsResult {
  cachedLibDirs: string[];
  unresolvedDeps: string[];
}

interface SemverParts {
  major: number;
  minor: number;
  patch: number;
  partsCount: number;
  prerelease: string;
}

interface ResolvedArchiveTarget {
  key: string;
  name: string;
  version: string;
  url: string;
  checksum?: string;
  dependencies: ArduinoIndexDependency[];
}

let inMemoryIndexPromise: Promise<CompiledArduinoIndex> | null = null;
let inMemoryIndexFetchedAt = 0;

export function resetArduinoLibraryIndexCacheForTests(): void {
  inMemoryIndexPromise = null;
  inMemoryIndexFetchedAt = 0;
}

function sanitizeCacheSlug(value: string): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9._-]+/g, "_");
  return cleaned.length > 0 ? cleaned : "lib";
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function extractGithubOwnerRepo(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl
    .trim()
    .replace(/^git\+/i, "")
    .replace(/#.*$/, "");
  const match =
    /^https?:\/\/(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#]+?)(?:\.git)?(?:\/.*)?$/i.exec(trimmed);
  if (!match?.[1] || !match?.[2]) return null;
  return `${match[1].toLowerCase()}/${match[2].toLowerCase()}`;
}

export function parseLibDepSpec(rawSpec: string): ParsedLibDepSpec {
  const trimmed = rawSpec.trim();
  const eqIdx = trimmed.indexOf("=");
  const lhs = eqIdx > 0 ? trimmed.slice(0, eqIdx) : "";
  const hasAlias = eqIdx > 0 && lhs.trim().length > 0 && !/[\s/@><!~^]/.test(lhs.trim());
  const alias = hasAlias ? lhs.trim() : undefined;
  const target = hasAlias ? trimmed.slice(eqIdx + 1).trim() : trimmed;

  const localUriMatch = /^(?:file:\/\/|symlink:\/\/|symlink:)(.+)$/i.exec(target);
  if (localUriMatch?.[1]) {
    return {
      kind: "local",
      ...(alias ? { alias } : {}),
      targetPath: localUriMatch[1].trim(),
      raw: rawSpec,
    };
  }
  if (/^(?:\.\.?[/\\]|\/workspace(?:[/\\]|$))/.test(target)) {
    return {
      kind: "local",
      ...(alias ? { alias } : {}),
      targetPath: target,
      raw: rawSpec,
    };
  }

  const normalizedUrl = target.replace(/^git\+/i, "");
  if (/^https?:\/\//i.test(normalizedUrl)) {
    const hashIdx = normalizedUrl.indexOf("#");
    const urlNoHash = hashIdx >= 0 ? normalizedUrl.slice(0, hashIdx) : normalizedUrl;
    const ref = hashIdx >= 0 ? normalizedUrl.slice(hashIdx + 1).trim() || undefined : undefined;
    const lowerUrl = urlNoHash.toLowerCase();

    if (lowerUrl.endsWith(".zip") || lowerUrl.endsWith(".tar.gz") || lowerUrl.endsWith(".tgz")) {
      const seg = urlNoHash.replace(/\/+$/, "").split("/").pop() ?? "";
      const nameHint = seg.replace(/\.(?:zip|tar\.gz|tgz)$/i, "") || undefined;
      return {
        kind: "url",
        ...(alias ? { alias } : {}),
        url: urlNoHash,
        ...(nameHint ? { nameHint } : {}),
        raw: rawSpec,
      };
    }

    const ghMatch = /^https?:\/\/(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#]+?)(?:\.git)?\/?$/i.exec(
      urlNoHash,
    );
    if (ghMatch?.[1] && ghMatch?.[2]) {
      return {
        kind: "github",
        ...(alias ? { alias } : {}),
        owner: ghMatch[1],
        repo: ghMatch[2],
        ...(ref ? { ref } : {}),
        url: urlNoHash,
        raw: rawSpec,
      };
    }

    return {
      kind: "url",
      ...(alias ? { alias } : {}),
      url: urlNoHash,
      ...(alias ? { nameHint: alias } : {}),
      raw: rawSpec,
    };
  }

  // Registry specification: optional "owner/" + name + optional "@ constraint"
  const atIdx = target.indexOf("@");
  const pkgPart = (atIdx >= 0 ? target.slice(0, atIdx) : target).trim();
  const constraint = atIdx >= 0 ? target.slice(atIdx + 1).trim() || undefined : undefined;

  const slashIdx = pkgPart.indexOf("/");
  if (slashIdx > 0 && slashIdx < pkgPart.length - 1) {
    return {
      kind: "registry",
      ...(alias ? { alias } : {}),
      owner: pkgPart.slice(0, slashIdx).trim(),
      name: pkgPart.slice(slashIdx + 1).trim(),
      ...(constraint ? { versionConstraint: constraint } : {}),
      raw: rawSpec,
    };
  }

  return {
    kind: "registry",
    ...(alias ? { alias } : {}),
    name: pkgPart,
    ...(constraint ? { versionConstraint: constraint } : {}),
    raw: rawSpec,
  };
}

export function parseSemver(raw: string): SemverParts | null {
  const trimmed = raw.trim().replace(/^v/i, "");
  const match = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    trimmed,
  );
  if (!match?.[1]) return null;
  const partsCount = match[3] !== undefined ? 3 : match[2] !== undefined ? 2 : 1;
  return {
    major: Number(match[1]),
    minor: match[2] !== undefined ? Number(match[2]) : 0,
    patch: match[3] !== undefined ? Number(match[3]) : 0,
    partsCount,
    prerelease: match[4] ?? "",
  };
}

export function compareSemver(a: SemverParts, b: SemverParts): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (!a.prerelease && !b.prerelease) return 0;
  if (!a.prerelease) return 1;
  if (!b.prerelease) return -1;
  return a.prerelease.localeCompare(b.prerelease);
}

function satisfiesSingleComparator(candidate: SemverParts, rawToken: string): boolean {
  const token = rawToken.trim();
  if (!token || token === "*" || token.toLowerCase() === "latest" || token.toLowerCase() === "x") {
    return true;
  }

  if (token.startsWith("^")) {
    const base = parseSemver(token.slice(1));
    if (!base) return false;
    if (compareSemver(candidate, base) < 0) return false;
    if (base.major > 0) {
      return (
        compareSemver(candidate, {
          major: base.major + 1,
          minor: 0,
          patch: 0,
          partsCount: 3,
          prerelease: "",
        }) < 0
      );
    }
    if (base.minor > 0 || base.partsCount === 2) {
      return (
        compareSemver(candidate, {
          major: 0,
          minor: base.minor + 1,
          patch: 0,
          partsCount: 3,
          prerelease: "",
        }) < 0
      );
    }
    return (
      compareSemver(candidate, {
        major: 0,
        minor: 0,
        patch: base.patch + 1,
        partsCount: 3,
        prerelease: "",
      }) < 0
    );
  }

  if (token.startsWith("~")) {
    const base = parseSemver(token.slice(1));
    if (!base) return false;
    if (compareSemver(candidate, base) < 0) return false;
    if (base.partsCount === 1) {
      return (
        compareSemver(candidate, {
          major: base.major + 1,
          minor: 0,
          patch: 0,
          partsCount: 3,
          prerelease: "",
        }) < 0
      );
    }
    return (
      compareSemver(candidate, {
        major: base.major,
        minor: base.minor + 1,
        patch: 0,
        partsCount: 3,
        prerelease: "",
      }) < 0
    );
  }

  const opMatch = /^(>=|<=|!=|==|>|<|=)?\s*(.+)$/.exec(token);
  if (!opMatch?.[2]) return false;
  const op = opMatch[1] ?? "=";
  const verStr = opMatch[2].trim();

  if (verStr.toLowerCase().endsWith(".x") || verStr.endsWith(".*")) {
    const prefix = verStr.slice(0, -2);
    const wildcardBase = parseSemver(prefix);
    if (!wildcardBase) return false;
    if (wildcardBase.partsCount === 1) {
      return candidate.major === wildcardBase.major;
    }
    return candidate.major === wildcardBase.major && candidate.minor === wildcardBase.minor;
  }

  const base = parseSemver(verStr);
  if (!base) return false;
  const cmp = compareSemver(candidate, base);

  switch (op) {
    case ">=":
      return cmp >= 0;
    case "<=":
      return cmp <= 0;
    case ">":
      return cmp > 0;
    case "<":
      return cmp < 0;
    case "!=":
      return cmp !== 0;
    case "==":
      return cmp === 0;
    case "=":
    default:
      if (base.partsCount === 1) {
        return candidate.major === base.major;
      }
      if (base.partsCount === 2) {
        return candidate.major === base.major && candidate.minor === base.minor;
      }
      return cmp === 0;
  }
}

export function satisfiesVersionConstraint(version: string, constraint?: string): boolean {
  if (!constraint || !constraint.trim()) return true;
  const candidate = parseSemver(version);
  if (!candidate) return false;

  const orBranches = constraint
    .split("||")
    .map((b) => b.trim())
    .filter(Boolean);
  for (const branch of orBranches) {
    const normalized = branch.replace(/(>=|<=|!=|==|>|<|=|\^|~)\s+/g, "$1");
    const andTokens = normalized
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (andTokens.length > 0 && andTokens.every((t) => satisfiesSingleComparator(candidate, t))) {
      return true;
    }
  }
  return false;
}

export function compileArduinoLibraryIndex(
  rawEntries: readonly ArduinoIndexEntry[],
): CompiledArduinoIndex {
  const byName = new Map<string, ArduinoIndexEntry[]>();
  const byGithubRepo = new Map<string, ArduinoIndexEntry[]>();

  for (const entry of rawEntries) {
    if (!entry?.name || !entry?.version || !entry?.url) continue;
    const compact: ArduinoIndexEntry = {
      name: entry.name,
      version: entry.version,
      ...(entry.author ? { author: entry.author } : {}),
      ...(entry.maintainer ? { maintainer: entry.maintainer } : {}),
      ...(entry.sentence ? { sentence: entry.sentence } : {}),
      ...(entry.repository ? { repository: entry.repository } : {}),
      url: entry.url,
      ...(entry.checksum ? { checksum: entry.checksum } : {}),
      ...(entry.dependencies && entry.dependencies.length > 0
        ? { dependencies: entry.dependencies }
        : {}),
    };

    const nameKey = compact.name.toLowerCase();
    const listByName = byName.get(nameKey);
    if (listByName) listByName.push(compact);
    else byName.set(nameKey, [compact]);

    const repoKey = extractGithubOwnerRepo(compact.repository);
    if (repoKey) {
      const listByRepo = byGithubRepo.get(repoKey);
      if (listByRepo) listByRepo.push(compact);
      else byGithubRepo.set(repoKey, [compact]);
    }
  }

  return { byName, byGithubRepo };
}

async function decodePossiblyGzippedJson(bytes: Uint8Array): Promise<unknown> {
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!isGzip) {
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  if (typeof DecompressionStream !== "undefined") {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("gzip"));
    const text = await new Response(stream).text();
    return JSON.parse(text);
  }
  const { gunzipSync } = await import("node:zlib");
  const unzipped = gunzipSync(bytes);
  return JSON.parse(new TextDecoder().decode(unzipped));
}

function awaitWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(
      signal.reason ?? new DOMException("The operation was aborted", "AbortError"),
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason ?? new DOMException("The operation was aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

export async function loadArduinoLibraryIndex(options?: {
  fetchImpl?: typeof fetch;
  cacheStorage?: CacheStorage | null;
  signal?: AbortSignal;
}): Promise<CompiledArduinoIndex> {
  options?.signal?.throwIfAborted();
  if (
    inMemoryIndexPromise &&
    Date.now() - inMemoryIndexFetchedAt < LIB_INDEX_TTL_MS &&
    !options?.fetchImpl &&
    options?.cacheStorage === undefined
  ) {
    return awaitWithSignal(inMemoryIndexPromise, options?.signal);
  }

  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const signal = options?.signal;
  const cacheApi =
    options?.cacheStorage !== undefined
      ? options.cacheStorage
      : typeof caches !== "undefined"
        ? caches
        : null;

  const loader = (async () => {
    let responseBytes: Uint8Array | null = null;
    if (cacheApi) {
      try {
        const cache = await cacheApi.open(LIB_INDEX_CACHE_NAME);
        const cached = await cache.match(ARDUINO_LIBRARY_INDEX_URL);
        if (cached) {
          const cachedAt = Number(cached.headers.get("X-Embed-Ide-Fetched-At") ?? "0");
          if (cachedAt > 0 && Date.now() - cachedAt < LIB_INDEX_TTL_MS) {
            responseBytes = new Uint8Array(await cached.arrayBuffer());
          }
        }
      } catch {
        // Ignore Cache API errors (private browsing / storage quota).
      }
    }

    if (!responseBytes) {
      signal?.throwIfAborted();
      const resp = await fetchFn(ARDUINO_LIBRARY_INDEX_URL, { signal });
      if (!resp.ok) {
        throw new Error(`Failed to fetch Arduino Library Index (${resp.status})`);
      }
      responseBytes = new Uint8Array(await resp.arrayBuffer());
      signal?.throwIfAborted();
      if (cacheApi) {
        try {
          const cache = await cacheApi.open(LIB_INDEX_CACHE_NAME);
          const headers = new Headers({
            "Content-Type": "application/octet-stream",
            "X-Embed-Ide-Fetched-At": String(Date.now()),
          });
          const copy = new Uint8Array(responseBytes.byteLength);
          copy.set(responseBytes);
          await cache.put(ARDUINO_LIBRARY_INDEX_URL, new Response(copy, { headers }));
        } catch {
          // Non-fatal if cache storage refuses write.
        }
      }
    }

    const parsed = (await decodePossiblyGzippedJson(responseBytes)) as {
      libraries?: ArduinoIndexEntry[];
    };
    const libraries = Array.isArray(parsed?.libraries) ? parsed.libraries : [];
    return compileArduinoLibraryIndex(libraries);
  })();

  if (!options?.fetchImpl && options?.cacheStorage === undefined) {
    inMemoryIndexFetchedAt = Date.now();
    inMemoryIndexPromise = loader.catch((err) => {
      inMemoryIndexPromise = null;
      throw err;
    });
  }

  return loader;
}

export function selectBestMatchingVersion(
  candidates: readonly ArduinoIndexEntry[],
  constraint?: string,
): ArduinoIndexEntry | null {
  const matching = candidates.filter((entry) =>
    satisfiesVersionConstraint(entry.version, constraint),
  );
  if (matching.length === 0) return null;
  matching.sort((a, b) => {
    const sa = parseSemver(a.version);
    const sb = parseSemver(b.version);
    if (sa && sb) return compareSemver(sb, sa);
    return b.version.localeCompare(a.version);
  });
  return matching[0] ?? null;
}

function findMatchingIndexEntries(
  index: CompiledArduinoIndex,
  query: { owner?: string; name?: string; githubRepo?: string },
): ArduinoIndexEntry[] {
  if (query.githubRepo) {
    const repoMatches = index.byGithubRepo.get(query.githubRepo.toLowerCase());
    if (repoMatches && repoMatches.length > 0) {
      return repoMatches;
    }
  }

  if (query.owner && query.name) {
    const guessedRepo = `${query.owner.toLowerCase()}/${query.name.toLowerCase()}`;
    const byGuessedRepo = index.byGithubRepo.get(guessedRepo);
    if (byGuessedRepo && byGuessedRepo.length > 0) {
      return byGuessedRepo;
    }
  }

  if (query.name) {
    const nameKey = query.name.toLowerCase();
    const byExactName = index.byName.get(nameKey);
    if (byExactName && byExactName.length > 0) {
      if (!query.owner) return byExactName;
      const ownerLower = query.owner.toLowerCase();
      const filteredByOwner = byExactName.filter((entry) => {
        const repoOwner = extractGithubOwnerRepo(entry.repository)?.split("/")[0];
        return (
          repoOwner === ownerLower ||
          entry.maintainer?.toLowerCase().includes(ownerLower) ||
          entry.author?.toLowerCase().includes(ownerLower)
        );
      });
      if (filteredByOwner.length > 0) return filteredByOwner;
    }
  }

  return [];
}

async function lookupPlatformIORegistryFallback(
  spec: Extract<ParsedLibDepSpec, { kind: "registry" }>,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<{ owner?: string; name?: string; githubRepo?: string } | null> {
  signal?.throwIfAborted();
  try {
    let owner = spec.owner;
    let name = spec.name;

    if (!owner) {
      const searchUrl = `${PIO_REGISTRY_API_BASE}/search?query=${encodeURIComponent(spec.name)}`;
      const searchResp = await fetchFn(searchUrl, { signal });
      if (searchResp.ok) {
        const data = (await searchResp.json()) as {
          items?: Array<{
            type?: string;
            name?: string;
            owner?: { username?: string };
            repository_url?: string;
          }>;
        };
        const libs = (data.items ?? []).filter((it) => !it.type || it.type === "library");
        const exact =
          libs.find((it) => it.name?.toLowerCase() === spec.name.toLowerCase()) ?? libs[0];
        if (!exact) return null;
        owner = exact.owner?.username;
        name = exact.name ?? spec.name;
        const directRepo = extractGithubOwnerRepo(exact.repository_url) ?? undefined;
        if (directRepo) {
          return { owner, name, githubRepo: directRepo };
        }
      }
    }

    if (owner && name) {
      const pkgUrl = `${PIO_REGISTRY_API_BASE}/packages/${encodeURIComponent(owner)}/library/${encodeURIComponent(name)}`;
      const resp = await fetchFn(pkgUrl, { signal });
      if (resp.ok) {
        const data = (await resp.json()) as {
          name?: string;
          repository?: { url?: string };
          repository_url?: string;
        };
        const githubRepo =
          extractGithubOwnerRepo(data.repository_url ?? data.repository?.url) ?? undefined;
        return { owner, name: data.name ?? name, githubRepo };
      }
    }
  } catch {
    signal?.throwIfAborted();
    // Offline or registry timeout; fall through cleanly.
  }
  return null;
}

export async function findResolvableRegistryEntries(
  spec: Extract<ParsedLibDepSpec, { kind: "registry" }>,
  index: CompiledArduinoIndex,
  fetchFn: typeof fetch = globalThis.fetch,
  signal?: AbortSignal,
): Promise<ArduinoIndexEntry[]> {
  let entries = findMatchingIndexEntries(index, { owner: spec.owner, name: spec.name });
  if (entries.length === 0) {
    const meta = await lookupPlatformIORegistryFallback(spec, fetchFn, signal);
    if (meta)
      entries = findMatchingIndexEntries(index, {
        owner: spec.owner ?? meta.owner,
        name: meta.name ?? spec.name,
        githubRepo: meta.githubRepo,
      });
  }
  return entries;
}

async function resolveSingleTarget(
  spec: ParsedLibDepSpec,
  index: CompiledArduinoIndex | null,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<ResolvedArchiveTarget | null> {
  if (spec.kind === "local") return null;

  if (spec.kind === "url") {
    const libName = sanitizeCacheSlug(spec.alias ?? spec.nameHint ?? "remote-lib");
    return {
      key: `url:${spec.url}`,
      name: libName,
      version: "url",
      url: spec.url,
      dependencies: [],
    };
  }

  if (!index) return null;

  if (spec.kind === "github") {
    const repoKey = `${spec.owner.toLowerCase()}/${spec.repo.toLowerCase()}`;
    const entries = findMatchingIndexEntries(index, {
      owner: spec.owner,
      name: spec.repo,
      githubRepo: repoKey,
    });
    const refVersion = spec.ref && parseSemver(spec.ref) ? spec.ref : undefined;
    const picked = selectBestMatchingVersion(entries, refVersion);
    if (!picked) return null;
    return {
      key: `lib:${picked.name.toLowerCase()}@${picked.version}`,
      name: picked.name,
      version: picked.version,
      url: picked.url,
      checksum: picked.checksum,
      dependencies: picked.dependencies ?? [],
    };
  }

  const entries = await findResolvableRegistryEntries(spec, index, fetchFn, signal);

  const picked = selectBestMatchingVersion(entries, spec.versionConstraint);
  if (!picked) return null;

  return {
    key: `lib:${picked.name.toLowerCase()}@${picked.version}`,
    name: picked.name,
    version: picked.version,
    url: picked.url,
    checksum: picked.checksum,
    dependencies: picked.dependencies ?? [],
  };
}

function cacheDirForLibrary(name: string, version: string): string {
  return `${VM_ARDUINO_LIB_CACHE_ROOT}/${sanitizeCacheSlug(name)}-${sanitizeCacheSlug(version)}`;
}

async function verifySha256IfPresent(
  bytes: Uint8Array,
  checksum: string | undefined,
): Promise<void> {
  if (!checksum) return;
  const match = /^SHA-256:([0-9a-fA-F]{64})$/.exec(checksum.trim());
  if (!match?.[1]) return;
  if (typeof globalThis.crypto?.subtle?.digest !== "function") return;

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", copy));
  const actualHex = Array.from(digest)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const expectedHex = match[1].toLowerCase();
  if (actualHex !== expectedHex) {
    throw new Error(`Checksum mismatch: expected ${expectedHex}, got ${actualHex}`);
  }
}

async function checkCachedDirectories(
  vm: KernelHandle,
  dirs: readonly string[],
  signal?: AbortSignal,
): Promise<Set<string>> {
  signal?.throwIfAborted();
  const ready = new Set<string>();
  if (dirs.length === 0) return ready;

  const quotedDirs = dirs.map(shellQuote).join(" ");
  const script = `for d in ${quotedDirs}; do
  if [ -f "$d/.embed-ide-complete" ]; then
    printf '%s\\n' "$d"
  fi
done`;

  const res = await vm.exec("bash", ["-lc", script], { signal });
  signal?.throwIfAborted();
  if (res.exitCode !== 0) return ready;
  for (const line of res.stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) ready.add(trimmed);
  }
  return ready;
}

async function extractZipIntoVmCache(
  vm: KernelHandle,
  zipBytes: Uint8Array,
  targetDir: string,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const script = `set -eu
mkdir -p ${shellQuote(VM_ARDUINO_LIB_CACHE_ROOT)}
TARGET_DIR=${shellQuote(targetDir)}
TMP_DIR="\${TARGET_DIR}.tmp.$$"
PY_SCRIPT="/tmp/embed-ide-extract-$$.py"
rm -rf "$TMP_DIR" "$PY_SCRIPT"
mkdir -p "$TMP_DIR"
trap 'rm -rf "$TMP_DIR" "$PY_SCRIPT"' EXIT
cat > "$PY_SCRIPT" <<'PY'
import io
import os
import posixpath
import stat
import sys
import tarfile
import zipfile

dest_dir = os.path.abspath(sys.argv[1])
payload = sys.stdin.buffer.read()

def safe_rel_parts(raw_name):
    raw_posix = raw_name.replace("\\\\", "/")
    if raw_posix.startswith("/"):
        raise RuntimeError(f"Refusing absolute archive entry: {raw_name}")
    norm = posixpath.normpath(raw_posix)
    parts = [p for p in norm.split("/") if p and p != "."]
    if not parts or parts[0] == ".." or ".." in parts:
        raise RuntimeError(f"Refusing path-traversal archive entry: {raw_name}")
    return parts

extracted_files = []
if payload[:2] == b"PK" and zipfile.is_zipfile(io.BytesIO(payload)):
    with zipfile.ZipFile(io.BytesIO(payload)) as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            unix_mode = (info.external_attr >> 16) & 0o170000
            if unix_mode == stat.S_IFLNK:
                raise RuntimeError(f"Refusing symlink in archive: {info.filename}")
            parts = safe_rel_parts(info.filename)
            with zf.open(info, "r") as src:
                extracted_files.append((parts, src.read()))
else:
    with tarfile.open(fileobj=io.BytesIO(payload), mode="r:*") as tf:
        for member in tf.getmembers():
            if member.issym() or member.islnk():
                raise RuntimeError(f"Refusing link in archive: {member.name}")
            if not member.isfile():
                continue
            parts = safe_rel_parts(member.name)
            fobj = tf.extractfile(member)
            if fobj is not None:
                extracted_files.append((parts, fobj.read()))

if not extracted_files:
    raise RuntimeError("Downloaded archive is empty")

top_dirs = {parts[0] for parts, _ in extracted_files if len(parts) > 1}
strip_top = len(top_dirs) == 1 and all(len(parts) > 1 for parts, _ in extracted_files)

for parts, data in extracted_files:
    rel_parts = parts[1:] if strip_top else parts
    if not rel_parts:
        continue
    out_path = os.path.abspath(os.path.join(dest_dir, *rel_parts))
    if not (out_path == dest_dir or out_path.startswith(dest_dir + os.sep)):
        raise RuntimeError(f"Archive path escaped target dir: {'/'.join(parts)}")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "wb") as dst:
        dst.write(data)
PY
/opt/toolchains/bin/python3 "$PY_SCRIPT" "$TMP_DIR"
: > "$TMP_DIR/.embed-ide-complete"
rm -rf "$TARGET_DIR"
mv "$TMP_DIR" "$TARGET_DIR"
rm -f "$PY_SCRIPT"
trap - EXIT`;

  const res = await vm.exec("bash", ["-lc", script], { input: zipBytes, signal });
  signal?.throwIfAborted();
  if (res.exitCode !== 0) {
    throw new Error(
      `Failed to extract library archive into ${targetDir}: ${res.stderr || res.stdout}`,
    );
  }
}

export async function ensurePlatformIOLibDeps(
  vm: KernelHandle,
  options: EnsurePlatformIOLibDepsOptions,
): Promise<EnsureLibDepsResult> {
  const {
    libDeps,
    boardFamily,
    localLibraryNames,
    installedLibdepNames,
    localLibDeps,
    onLog,
    fetchImpl,
    cacheStorage,
    preloadedIndex,
    strictTransitives,
    signal,
  } = options;

  signal?.throwIfAborted();

  const satisfiedLocal = new Set<string>();
  for (const name of localLibraryNames ?? []) satisfiedLocal.add(name.toLowerCase());
  for (const name of installedLibdepNames ?? []) satisfiedLocal.add(name.toLowerCase());
  for (const local of localLibDeps ?? []) {
    if (local.alias) satisfiedLocal.add(local.alias.toLowerCase());
    const base = local.path.split("/").pop();
    if (base && base !== "." && base !== "..") satisfiedLocal.add(base.toLowerCase());
  }

  const fetchFn = fetchImpl ?? globalThis.fetch;
  const unresolvedDeps: string[] = [];
  const parsedPending: ParsedLibDepSpec[] = [];

  for (const rawDep of libDeps) {
    const parsed = parseLibDepSpec(rawDep);
    if (parsed.kind === "local") continue;
    if (parsed.kind === "registry") {
      const lowerName = parsed.name.toLowerCase();
      const lowerAlias = parsed.alias?.toLowerCase();
      if (
        satisfiedLocal.has(lowerName) ||
        (lowerAlias && satisfiedLocal.has(lowerAlias)) ||
        isBuiltinLibraryName(lowerName, boardFamily)
      ) {
        continue;
      }
    } else if (parsed.kind === "github") {
      const lowerRepo = parsed.repo.toLowerCase();
      const lowerAlias = parsed.alias?.toLowerCase();
      if (satisfiedLocal.has(lowerRepo) || (lowerAlias && satisfiedLocal.has(lowerAlias))) {
        continue;
      }
    }
    parsedPending.push(parsed);
  }

  if (parsedPending.length === 0) {
    return { cachedLibDirs: [], unresolvedDeps: [] };
  }

  const needsIndex = parsedPending.some((spec) => spec.kind !== "url");
  let index: CompiledArduinoIndex | null = preloadedIndex ?? null;
  if (needsIndex && !index) {
    onLog?.("[embed-ide] Loading Arduino Library Index for lib_deps resolution...\n");
    try {
      index = await loadArduinoLibraryIndex({ fetchImpl, cacheStorage, signal });
    } catch (err) {
      signal?.throwIfAborted();
      onLog?.(
        `[embed-ide] Warning: could not load library index (${err instanceof Error ? err.message : String(err)}).\n`,
      );
      return {
        cachedLibDirs: [],
        unresolvedDeps: parsedPending.map((s) => s.raw),
      };
    }
  }

  const resolvedTargets: ResolvedArchiveTarget[] = [];
  const seenKeys = new Set<string>();
  const queue: Array<{ spec: ParsedLibDepSpec; depth: number; isRoot: boolean }> =
    parsedPending.map((spec) => ({ spec, depth: 0, isRoot: true }));

  while (queue.length > 0 && resolvedTargets.length < MAX_RESOLVED_LIBRARIES) {
    signal?.throwIfAborted();
    const item = queue.shift()!;
    const target = await resolveSingleTarget(item.spec, index, fetchFn, signal);
    if (!target) {
      if (item.isRoot || strictTransitives) unresolvedDeps.push(item.spec.raw);
      continue;
    }

    if (
      satisfiedLocal.has(target.name.toLowerCase()) ||
      isBuiltinLibraryName(target.name, boardFamily)
    ) {
      continue;
    }

    if (seenKeys.has(target.key)) continue;
    seenKeys.add(target.key);
    resolvedTargets.push(target);

    if (item.depth < MAX_TRANSITIVE_DEPTH) {
      for (const dep of target.dependencies) {
        if (!dep.name) continue;
        if (
          satisfiedLocal.has(dep.name.toLowerCase()) ||
          isBuiltinLibraryName(dep.name, boardFamily)
        ) {
          continue;
        }
        queue.push({
          spec: {
            kind: "registry",
            name: dep.name,
            ...(dep.version ? { versionConstraint: dep.version } : {}),
            raw: dep.name,
          },
          depth: item.depth + 1,
          isRoot: false,
        });
      }
    } else if (strictTransitives && target.dependencies.length > 0) {
      unresolvedDeps.push(...target.dependencies.map((dep) => dep.name));
    }
  }

  if (strictTransitives && queue.length > 0)
    unresolvedDeps.push(...queue.map((item) => item.spec.raw));

  if (resolvedTargets.length === 0) {
    return { cachedLibDirs: [], unresolvedDeps };
  }

  const targetCacheDirs = resolvedTargets.map((t) => cacheDirForLibrary(t.name, t.version));
  const alreadyCached = await checkCachedDirectories(vm, targetCacheDirs, signal);
  const cachedLibDirs: string[] = [];

  for (let i = 0; i < resolvedTargets.length; i += 1) {
    signal?.throwIfAborted();
    const target = resolvedTargets[i]!;
    const cacheDir = targetCacheDirs[i]!;
    if (alreadyCached.has(cacheDir)) {
      cachedLibDirs.push(cacheDir);
      continue;
    }

    onLog?.(`[embed-ide] Downloading ${target.name}@${target.version}...\n`);
    try {
      const resp = await fetchFn(target.url, { signal });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const bytes = new Uint8Array(await resp.arrayBuffer());
      signal?.throwIfAborted();
      await verifySha256IfPresent(bytes, target.checksum);
      await extractZipIntoVmCache(vm, bytes, cacheDir, signal);
      cachedLibDirs.push(cacheDir);
    } catch (err) {
      signal?.throwIfAborted();
      onLog?.(
        `[embed-ide] Failed to fetch ${target.name}@${target.version}: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      unresolvedDeps.push(target.name);
    }
  }

  return { cachedLibDirs, unresolvedDeps };
}
