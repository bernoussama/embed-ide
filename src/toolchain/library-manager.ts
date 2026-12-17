import type { KernelHandle } from "unkernel/web";
import {
  compareSemver,
  ensurePlatformIOLibDeps,
  findResolvableRegistryEntries,
  loadArduinoLibraryIndex,
  parseLibDepSpec,
  parseSemver,
  PIO_REGISTRY_API_BASE,
  selectBestMatchingVersion,
  type ArduinoIndexEntry,
  type CompiledArduinoIndex,
} from "./platformio-libdeps.ts";

export interface LibrarySearchResult {
  name: string;
  owner?: string;
  description?: string;
  versions: string[];
  latestVersion: string;
  availability: "available" | "unavailable";
}

export interface LibrarySearchOptions {
  fetchImpl?: typeof fetch;
  cacheStorage?: CacheStorage | null;
  preloadedIndex?: CompiledArduinoIndex;
  signal?: AbortSignal;
}

function versionsOf(entries: readonly ArduinoIndexEntry[]): string[] {
  return [
    ...new Set(
      entries
        .map((entry) => entry.version)
        .filter(
          (version) =>
            parseSemver(version) &&
            selectBestMatchingVersion(entries, version)?.version === version,
        ),
    ),
  ].sort((a, b) => {
    return compareSemver(parseSemver(b)!, parseSemver(a)!);
  });
}

async function indexFor(options: LibrarySearchOptions): Promise<CompiledArduinoIndex> {
  options.signal?.throwIfAborted();
  const index =
    options.preloadedIndex ??
    (await loadArduinoLibraryIndex({
      fetchImpl: options.fetchImpl,
      cacheStorage: options.cacheStorage,
    }));
  options.signal?.throwIfAborted();
  return index;
}

function compactLibraryText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export async function searchArduinoLibraries(
  query: string,
  options: LibrarySearchOptions = {},
): Promise<LibrarySearchResult[]> {
  const index = await indexFor(options);
  const term = query.trim().toLowerCase();
  const compactTerm = compactLibraryText(term);
  const rank = (name: string): number => {
    if (!term) return 0;
    const lower = name.toLowerCase();
    const compact = compactLibraryText(lower);
    if (lower === term) return 0;
    if (compact === compactTerm) return 1;
    if (compact.startsWith(compactTerm)) return 2;
    if (lower.includes(term)) return 3;
    return 4;
  };
  return [...index.byName.values()]
    .flatMap((entries) => {
      const entry = entries[0];
      if (!entry) return [];
      const searchable =
        `${entry.name} ${entry.author ?? ""} ${entry.maintainer ?? ""} ${entry.sentence ?? ""}`.toLowerCase();
      if (
        term &&
        !searchable.includes(term) &&
        !compactLibraryText(searchable).includes(compactTerm)
      )
        return [];
      const versions = versionsOf(entries);
      if (!versions.length) return [];
      return [
        {
          name: entry.name,
          owner: entry.maintainer ?? entry.author,
          description: entry.sentence,
          versions,
          latestVersion: versions[0]!,
          availability: "available" as const,
        },
      ];
    })
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
    .slice(0, 50);
}

export async function searchPlatformIOLibraries(
  query: string,
  options: LibrarySearchOptions = {},
): Promise<LibrarySearchResult[]> {
  const index = await indexFor(options);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchFn(
    `${PIO_REGISTRY_API_BASE}/search?query=${encodeURIComponent(query.trim())}`,
    { signal: options.signal },
  );
  if (!response.ok) throw new Error(`PlatformIO registry search failed (HTTP ${response.status})`);
  const data = (await response.json()) as {
    items?: Array<{
      type?: string;
      name?: string;
      owner?: { username?: string };
      description?: string;
      version?: { name?: string };
    }>;
  };
  return Promise.all(
    (data.items ?? [])
      .filter((item) => item.type === "library" && item.name && item.owner?.username)
      .map(async (item) => {
        options.signal?.throwIfAborted();
        const name = item.name!;
        const owner = item.owner!.username!;
        const entries = await findResolvableRegistryEntries(
          { kind: "registry", name, owner, raw: `${owner}/${name}` },
          index,
          fetchFn,
        );
        options.signal?.throwIfAborted();
        const versions: string[] = [];
        if (entries.length > 0) {
          const metadata = await fetchFn(
            `${PIO_REGISTRY_API_BASE}/packages/${encodeURIComponent(owner)}/library/${encodeURIComponent(name)}`,
            { signal: options.signal },
          );
          if (metadata.ok) {
            const pkg = (await metadata.json()) as { versions?: Array<{ name: string }> };
            for (const release of pkg.versions ?? []) {
              const version = parseSemver(release.name);
              const matching = selectBestMatchingVersion(entries, release.name);
              const resolved = matching && parseSemver(matching.version);
              if (version && resolved && compareSemver(version, resolved) === 0)
                versions.push(release.name);
            }
            versions.sort((a, b) => compareSemver(parseSemver(b)!, parseSemver(a)!));
          } else {
            throw new Error(
              `Could not load versions for ${owner}/${name} (HTTP ${metadata.status})`,
            );
          }
        }
        return {
          name,
          owner,
          description: item.description,
          versions,
          latestVersion: versions[0] ?? item.version?.name ?? "",
          availability: versions.length ? ("available" as const) : ("unavailable" as const),
        };
      }),
  );
}

export interface InstallArduinoLibraryOptions extends LibrarySearchOptions {
  name: string;
  version: string;
  isCurrent?: () => boolean;
  onLog?: (chunk: string) => void;
}

function quote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export async function installArduinoLibrary(
  vm: KernelHandle,
  options: InstallArduinoLibraryOptions,
): Promise<{ installed: string[]; unresolvedDeps: string[] }> {
  const index = await indexFor(options);
  const entries = index.byName.get(options.name.toLowerCase()) ?? [];
  const spec = parseLibDepSpec(`${options.name}@${options.version}`);
  if (
    spec.kind !== "registry" ||
    spec.owner ||
    spec.name !== options.name ||
    spec.versionConstraint !== options.version ||
    !entries.some(
      (entry) =>
        entry.name === options.name &&
        entry.version === options.version &&
        parseSemver(entry.version),
    ) ||
    selectBestMatchingVersion(entries, options.version)?.version !== options.version
  ) {
    return { installed: [], unresolvedDeps: [`${options.name}@${options.version}`] };
  }
  const result = await ensurePlatformIOLibDeps(vm, {
    libDeps: [`${options.name}@${options.version}`],
    boardFamily: null,
    fetchImpl: options.fetchImpl,
    preloadedIndex: index,
    strictTransitives: true,
    onLog: options.onLog,
  });
  if (result.unresolvedDeps.length) return { installed: [], unresolvedDeps: result.unresolvedDeps };
  options.signal?.throwIfAborted();
  if (options.isCurrent && !options.isCurrent())
    throw new Error("Workspace changed before library installation");
  const names = result.cachedLibDirs.map((dir) => dir.split("/").pop()!);
  const script = `set -eu
if [ -L /workspace/libraries ]; then
  echo 'The project libraries folder must be a directory.' >&2
  exit 1
fi
mkdir -p /workspace/libraries
created=()
rollback() {
  for path in "\${created[@]}"; do rm -rf -- "$path"; done
}
trap rollback EXIT
install_library() {
  local source="$1" dest="$2"
  if [ -d "$dest" ] && [ ! -L "$dest" ] && diff -qr -x .embed-ide-complete "$source" "$dest" >/dev/null; then
    return
  fi
  if [ -e "$dest" ] || [ -L "$dest" ]; then
    printf 'Library already exists: %s\\n' "$dest" >&2
    return 1
  fi
  mkdir -- "$dest"
  created+=("$dest")
  cp -R -- "$source/." "$dest/"
  rm -f -- "$dest/.embed-ide-complete"
}
${result.cachedLibDirs.map((dir, i) => `install_library ${quote(dir)} ${quote(`/workspace/libraries/${names[i]}`)}`).join("\n")}
trap - EXIT`;
  const copy = await vm.exec("bash", ["-lc", script]);
  if (copy.exitCode !== 0)
    throw new Error(`Could not install libraries: ${copy.stderr || copy.stdout}`);
  return { installed: names, unresolvedDeps: [] };
}
