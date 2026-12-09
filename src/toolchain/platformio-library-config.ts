import { parsePlatformIOIni } from "./platformio.ts";
import { parseLibDepSpec } from "./platformio-libdeps.ts";

/** Add or update a registry dependency in one environment without editing shared sections. */
export function upsertPlatformIOLibrary(
  ini: string,
  library: { environment: string; owner: string; name: string; version: string },
): string {
  const { environment, owner, name, version } = library;
  if (
    ![owner, name, version].every(
      (value) => value.trim() === value && value.length > 0 && !/[\r\n,;#@]/.test(value),
    ) ||
    /\//.test(owner) ||
    /\//.test(name)
  ) {
    throw new Error("Invalid registry dependency.");
  }
  const project = parsePlatformIOIni(ini);
  const env = project.environments.find(
    (entry) => entry.name.toLowerCase() === environment.toLowerCase(),
  );
  if (!env) throw new Error(`PlatformIO environment not found: ${environment}`);
  if (
    env.envDiagnostics.some(
      (diagnostic) =>
        diagnostic.code === "unresolved-interpolation" || diagnostic.code === "missing-extends",
    )
  ) {
    throw new Error("Cannot edit dependencies with unresolved configuration references.");
  }
  const spec = `${owner}/${name}@${version}`;
  const matches = (value: string) => {
    const parsed = parseLibDepSpec(value);
    return (
      parsed.kind === "registry" &&
      (!parsed.owner || parsed.owner.toLowerCase() === owner.toLowerCase()) &&
      parsed.name.toLowerCase() === name.toLowerCase()
    );
  };
  const existing = env.libDeps.filter(matches);
  if (
    existing.length === 1 &&
    parseLibDepSpec(existing[0]!).kind === "registry" &&
    existing[0]!.trim().toLowerCase() === spec.toLowerCase()
  )
    return ini;
  if (existing.length > 1) throw new Error("Dependency is already listed more than once.");

  const newline = ini.includes("\r\n") ? "\r\n" : "\n";
  const lines = ini.split(/\r?\n/);
  const section = lines.findIndex(
    (line) =>
      /^\s*\[([^\]]+)\]\s*(?:[;#].*)?$/.exec(line)?.[1]?.trim().toLowerCase() ===
      `env:${environment}`.toLowerCase(),
  );
  if (section < 0) throw new Error(`PlatformIO environment not found: ${environment}`);
  let end = section + 1;
  while (end < lines.length && !/^\s*\[/.test(lines[end]!)) end++;
  let key = -1;
  for (let i = section + 1; i < end; i++) {
    if (/^\s*lib_deps\s*[=:]/i.test(lines[i]!)) key = i;
  }
  if (key < 0) {
    // An environment override would otherwise discard inherited dependencies.
    const deps = env.libDeps.map((dep) => {
      if (!matches(dep)) return dep;
      const alias = parseLibDepSpec(dep).alias;
      return alias ? `${alias}=${spec}` : spec;
    });
    if (!existing.length) deps.push(spec);
    const insert = [`lib_deps =`, ...deps.map((dep) => `  ${dep}`)];
    lines.splice(section + 1, 0, ...insert);
    return lines.join(newline);
  }
  const indent = /^\s*/.exec(lines[key]!)![0].length;
  let after = key + 1;
  while (after < end) {
    const line = lines[after]!;
    if (!line.trim() || /^\s*[;#]/.test(line)) {
      after++;
      continue;
    }
    if (/^\s*/.exec(line)![0].length <= indent) break;
    after++;
  }
  if (existing.length) {
    for (let i = key; i < after; i++) {
      const line = lines[i]!;
      if (i !== key && /^\s*[;#]/.test(line)) continue;
      const offset = i === key ? line.search(/[=:]/) + 1 : 0;
      const prefix = line.slice(0, offset);
      const body = line.slice(offset);
      const commentAt = body.search(/\s[;#]/);
      const value = commentAt < 0 ? body : body.slice(0, commentAt);
      const comment = commentAt < 0 ? "" : body.slice(commentAt);
      const segments = value.split(",");
      const index = segments.findIndex((segment) => matches(segment.trim()));
      if (index >= 0) {
        const alias = parseLibDepSpec(segments[index]!.trim()).alias;
        segments[index] = segments[index]!.replace(/\S(?:.*\S)?/, () =>
          alias ? `${alias}=${spec}` : spec,
        );
        lines[i] = prefix + segments.join(",") + comment;
        return lines.join(newline);
      }
    }
    throw new Error(
      "Cannot update a dependency through an interpolation; update its source explicitly.",
    );
  }
  const continuation = lines
    .slice(key + 1, after)
    .find((line) => line.trim() && !/^\s*[;#]/.test(line));
  const padding = continuation?.match(/^\s*/)?.[0] ?? `${" ".repeat(indent)}  `;
  while (after > key + 1 && !lines[after - 1]!.trim()) after--;
  lines.splice(after, 0, `${padding}${spec}`);
  return lines.join(newline);
}
