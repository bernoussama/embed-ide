import type { KernelHandle } from "unkernel/web";
import { cacheCargoCrate, type LockedCrate } from "./cargo-crate-cache.ts";

const FIND_MISSING_CRATES = `
import json
import pathlib
import sys
import tomllib

lockfile, bundled, vendor = map(pathlib.Path, sys.argv[1:])
if not lockfile.is_file():
    print("[]")
    sys.exit(0)

with lockfile.open("rb") as f:
    packages = tomllib.load(f).get("package", [])

def checksum(crate):
    with (crate / ".cargo-checksum.json").open() as f:
        return json.load(f)["package"]

available = {checksum(crate) for crate in bundled.iterdir() if crate.is_dir()}
if vendor.is_dir():
    available.update(checksum(crate) for crate in vendor.iterdir()
                     if crate.is_dir() and not crate.name.startswith("."))
missing = [
    package for package in packages
    if package.get("source") == "registry+https://github.com/rust-lang/crates.io-index"
    and package.get("checksum") not in available
]
print(json.dumps(missing))
`;

function validateCrate(crate: LockedCrate): void {
  if (
    !/^[A-Za-z0-9_-]+$/.test(crate.name) ||
    !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(crate.version) ||
    !/^[a-f0-9]{64}$/i.test(crate.checksum)
  ) {
    throw new Error("Cargo.lock contains an invalid crates.io package name, version, or checksum.");
  }
}

export async function prepareCargoDependencies(
  vm: KernelHandle,
  options: {
    cargo: string;
    cargoHome: string;
    bundledVendor: string;
    target: string;
    cwd: string;
    env: Record<string, string>;
    onLog: (text: string) => void;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    cacheStorage?: CacheStorage | null;
  },
): Promise<number> {
  const {
    cargo,
    cargoHome,
    bundledVendor,
    target,
    cwd,
    env,
    onLog,
    signal,
    fetchImpl,
    cacheStorage,
  } = options;
  signal?.throwIfAborted();
  const vendor = `${cargoHome}/vendor`;
  const probe = await vm.exec(cargo, ["fetch", "--offline", "--locked", "--target", target], {
    cwd,
    env,
    signal,
  });
  signal?.throwIfAborted();
  if (probe.exitCode === 0) return 0;
  // Cargo projects can configure their own source replacement. Leave it in effect.
  if (![vendor, bundledVendor].some((dir) => probe.stderr.includes(`directory source \`${dir}\``)))
    return 0;

  const located = await vm.exec(
    cargo,
    ["locate-project", "--workspace", "--message-format", "plain"],
    { cwd, env, signal },
  );
  signal?.throwIfAborted();
  const rootManifest = located.stdout.trimEnd();
  if (
    located.exitCode !== 0 ||
    !rootManifest.startsWith("/workspace/") ||
    !rootManifest.endsWith("/Cargo.toml")
  )
    return 0;
  const lockfile = `${rootManifest.slice(0, -"Cargo.toml".length)}Cargo.lock`;
  const missing = await vm.exec(
    "/opt/toolchains/bin/python3",
    ["-c", FIND_MISSING_CRATES, lockfile, bundledVendor, vendor],
    { signal },
  );
  signal?.throwIfAborted();
  if (missing.exitCode !== 0)
    throw new Error(`Could not read Cargo.lock: ${missing.stderr.trim()}`);
  const crates = JSON.parse(missing.stdout) as LockedCrate[];
  if (crates.length === 0) return 0;
  for (const crate of crates) validateCrate(crate);

  const prepared = await vm.exec(
    "bash",
    [
      "-c",
      `set -eu
mkdir -p "$2"
find "$2" -maxdepth 1 -type l ! -exec test -e {} \\; -delete
for crate in "$1"/*; do
  [ -d "$crate" ] || continue
  name=\${crate##*/}
  [ -e "$2/$name" ] || ln -s "$crate" "$2/$name"
done`,
      "--",
      bundledVendor,
      vendor,
    ],
    { signal },
  );
  signal?.throwIfAborted();
  if (prepared.exitCode !== 0)
    throw new Error(`Could not prepare the Cargo vendor directory: ${prepared.stderr.trim()}`);

  const configured = await vm.exec(
    "sed",
    ["-i", `s|^directory = .*|directory = "${vendor}"|`, `${cargoHome}/config.toml`],
    { signal },
  );
  signal?.throwIfAborted();
  if (configured.exitCode !== 0)
    throw new Error(`Could not configure the Cargo crate cache: ${configured.stderr.trim()}`);

  for (const crate of crates) {
    await cacheCargoCrate(vm, crate, vendor, {
      fetchImpl,
      cacheStorage,
      signal,
      onSource: (source) => {
        if (source === "cache") {
          onLog(`[embed-ide] Restoring ${crate.name} ${crate.version} from browser cache.\n`);
        } else {
          onLog(`[embed-ide] Downloading ${crate.name} ${crate.version} from crates.io.\n`);
        }
      },
    });
    signal?.throwIfAborted();
  }

  return crates.length;
}
