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

/** Fetch and install a locked crates.io package into a Cargo directory source. */
export async function cacheCargoCrate(
  vm: KernelHandle,
  crate: LockedCrate,
  vendorDir: string,
  fetchImpl: typeof fetch = globalThis.fetch,
  signal?: AbortSignal,
): Promise<void> {
  const identity = `${crate.name}-${crate.version}`;
  const checksum = crate.checksum.toLowerCase();
  try {
    signal?.throwIfAborted();
    const url = `https://static.crates.io/crates/${encodeURIComponent(crate.name)}/${encodeURIComponent(identity)}.crate`;
    const response = await fetchImpl(url, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    signal?.throwIfAborted();
    const result = await vm.exec("/opt/toolchains/bin/python3", [
      "-c", INSTALL_SCRIPT, vendorDir, identity, checksum,
    ], { input: bytes, signal });
    signal?.throwIfAborted();
    if (result.exitCode !== 0) throw new Error(result.stderr || result.stdout || "installation failed");
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(`Failed to cache crate ${identity}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
