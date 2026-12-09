import type { KernelHandle } from "unkernel/web";

export interface LockedCrate {
  name: string;
  version: string;
  checksum: string;
}

// The archive is verified and unpacked in the guest so the same SHA-256
// implementation works even when the browser has no secure crypto context.
const INSTALL_SCRIPT = `
import hashlib
import io
import json
import os
import shutil
import sys
import tarfile
import tempfile

vendor, crate_dir, expected = sys.argv[1:]
target = os.path.join(vendor, crate_dir)

def completed():
    try:
        with open(os.path.join(target, ".cargo-checksum.json"), encoding="utf-8") as f:
            return json.load(f).get("package") == expected
    except (OSError, ValueError, AttributeError):
        return False

if os.path.lexists(target):
    if completed():
        sys.exit(0)
    raise RuntimeError("existing vendor directory is incomplete or has a different checksum")

payload = sys.stdin.buffer.read()
actual = hashlib.sha256(payload).hexdigest()
if actual != expected:
    raise RuntimeError(f"checksum mismatch: expected {expected}, got {actual}")

os.makedirs(vendor, exist_ok=True)
tmp = tempfile.mkdtemp(prefix=".crate-", dir=vendor)
try:
    files = {}
    with tarfile.open(fileobj=io.BytesIO(payload), mode="r:gz") as archive:
        for member in archive:
            parts = member.name.split("/")
            if (member.name.startswith("/") or "\\\\" in member.name or
                any(part in ("", ".", "..") for part in parts) or parts[0] != crate_dir):
                raise RuntimeError(f"unsafe archive path: {member.name}")
            if len(parts) == 1:
                if not member.isdir():
                    raise RuntimeError(f"invalid archive root: {member.name}")
                continue
            rel = "/".join(parts[1:])
            if rel == ".cargo-checksum.json":
                raise RuntimeError("archive contains reserved checksum file")
            path = os.path.join(tmp, *parts[1:])
            if member.isdir():
                os.makedirs(path, exist_ok=True)
            elif member.isfile():
                if rel in files:
                    raise RuntimeError(f"duplicate archive entry: {member.name}")
                os.makedirs(os.path.dirname(path), exist_ok=True)
                src = archive.extractfile(member)
                if src is None:
                    raise RuntimeError(f"cannot read archive entry: {member.name}")
                digest = hashlib.sha256()
                with src, open(path, "xb") as dst:
                    while chunk := src.read(1024 * 1024):
                        digest.update(chunk)
                        dst.write(chunk)
                os.chmod(path, member.mode & 0o777)
                files[rel] = digest.hexdigest()
            else:
                raise RuntimeError(f"unsupported archive entry: {member.name}")
    if not files:
        raise RuntimeError("archive contains no files")
    with open(os.path.join(tmp, ".cargo-checksum.json"), "x", encoding="utf-8") as f:
        json.dump({"files": files, "package": expected}, f)
    try:
        os.rename(tmp, target)
    except OSError:
        if not completed():
            raise
finally:
    shutil.rmtree(tmp, ignore_errors=True)
`;

export const CARGO_CRATE_CACHE_NAME = "embed-ide-cargo-crates-v1";

export interface CacheCargoCrateOptions {
  fetchImpl?: typeof fetch;
  cacheStorage?: CacheStorage | null;
  signal?: AbortSignal;
  onSource?: (source: "cache" | "network") => void;
}

function getDefaultCacheStorage(): CacheStorage | null {
  return typeof globalThis.caches !== "undefined" ? globalThis.caches : null;
}

async function openCrateCache(cacheStorage: CacheStorage | null): Promise<Cache | null> {
  if (!cacheStorage) return null;
  try {
    return await cacheStorage.open(CARGO_CRATE_CACHE_NAME);
  } catch {
    return null;
  }
}

async function fetchCrateBytes(
  url: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const response = await fetchImpl(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function installCrateIntoVm(
  vm: KernelHandle,
  vendorDir: string,
  identity: string,
  checksum: string,
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<void> {
  const result = await vm.exec(
    "/opt/toolchains/bin/python3",
    ["-c", INSTALL_SCRIPT, vendorDir, identity, checksum],
    { input: bytes, signal },
  );
  signal?.throwIfAborted();
  if (result.exitCode !== 0)
    throw new Error(result.stderr || result.stdout || "installation failed");
}

/** Fetch and install a locked crates.io package into a Cargo directory source. */
export async function cacheCargoCrate(
  vm: KernelHandle,
  crate: LockedCrate,
  vendorDir: string,
  fetchImplOrOptions: typeof fetch | CacheCargoCrateOptions = globalThis.fetch,
  signalArg?: AbortSignal,
): Promise<void> {
  const options: CacheCargoCrateOptions =
    typeof fetchImplOrOptions === "function"
      ? { fetchImpl: fetchImplOrOptions, signal: signalArg }
      : fetchImplOrOptions;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const signal = options.signal ?? signalArg;
  const cacheStorage =
    options.cacheStorage === undefined ? getDefaultCacheStorage() : options.cacheStorage;

  const identity = `${crate.name}-${crate.version}`;
  const checksum = crate.checksum.toLowerCase();
  try {
    signal?.throwIfAborted();
    const url = `https://static.crates.io/crates/${encodeURIComponent(crate.name)}/${encodeURIComponent(identity)}.crate`;
    const cache = await openCrateCache(cacheStorage);
    const cachedResponse = cache ? await cache.match(url).catch(() => undefined) : undefined;
    signal?.throwIfAborted();

    if (cachedResponse?.ok) {
      const cachedBytes = new Uint8Array(await cachedResponse.arrayBuffer());
      signal?.throwIfAborted();
      options.onSource?.("cache");
      try {
        await installCrateIntoVm(vm, vendorDir, identity, checksum, cachedBytes, signal);
        return;
      } catch (cacheError) {
        signal?.throwIfAborted();
        await cache?.delete(url).catch(() => false);
        if (!(cacheError instanceof Error) || !cacheError.message.includes("checksum mismatch")) {
          throw cacheError;
        }
      }
    }

    options.onSource?.("network");
    const bytes = await fetchCrateBytes(url, fetchImpl, signal);
    signal?.throwIfAborted();
    await installCrateIntoVm(vm, vendorDir, identity, checksum, bytes, signal);
    if (cache) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      await cache
        .put(
          url,
          new Response(copy, {
            status: 200,
            headers: { "Content-Type": "application/gzip" },
          }),
        )
        .catch(() => undefined);
    }
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(
      `Failed to cache crate ${identity}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
