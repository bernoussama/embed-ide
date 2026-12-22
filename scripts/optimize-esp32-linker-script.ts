/**
 * Rewrites an ESP32 SDK's sections.ld so the linker does far less file-name
 * matching, with the same result.
 *
 * GNU ld takes every input section, finds all statements whose section pattern
 * matches, and globs each statement's file pattern and exclusions against the
 * file. ESP-IDF's script has hundreds of statements like
 * `*libc.a:libc_a-abs.*(.text .text.*)`, so each of the thousands of `.text.x`
 * sections costs hundreds of globs. The SDK's archives never change, so:
 *   1. an exclusion is dropped when earlier statements already claim every
 *      section it would keep out (the first matching statement wins);
 *   2. section wildcards of a statement for one SDK object are replaced by the
 *      sections that object has.
 * The script then checks that every section of every SDK object, and of objects
 * outside the SDK, is still claimed by the same statement.
 *
 * Usage: node scripts/optimize-esp32-linker-script.ts <sections.ld> <out.ld> <lib dir>...
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

interface InputObject {
  archive: string | null;
  name: string;
  sections: string[];
}
interface SectionSpec {
  exclude: string[];
  glob: string;
}
interface Statement {
  start: number;
  end: number;
  exclude: string[];
  file: string;
  specs: SectionSpec[];
  /** Has SORT or KEEP inside; left as it is. */
  complex: boolean;
}

const isWild = (glob: string) => /[*?[]/.test(glob);
const regexes = new Map<string, RegExp>();
function globMatches(glob: string, value: string): boolean {
  const wild = glob.search(/[*?[]/);
  if (wild < 0) return glob === value;
  if (wild === glob.length - 1 && glob.endsWith("*")) return value.startsWith(glob.slice(0, -1));
  let re = regexes.get(glob);
  if (!re) {
    const source = glob
      .replace(/[.+^${}()|\\]/g, "\\$&")
      .replaceAll("*", ".*")
      .replaceAll("?", ".");
    regexes.set(glob, (re = new RegExp(`^${source}$`, "s")));
  }
  return re.test(value);
}

/**
 * ld's rules: `archive:member` matches a member, `archive:` a whole archive and
 * `:file` only files outside archives. Without a colon the pattern is for the
 * file's own name, and inside EXCLUDE_FILE for its archive's name too.
 */
function fileMatches(spec: string, object: InputObject, exclusion: boolean): boolean {
  const colon = spec.indexOf(":");
  if (colon < 0) {
    if (globMatches(spec, object.name)) return true;
    return exclusion && object.archive !== null && globMatches(spec, object.archive);
  }
  const archive = spec.slice(0, colon);
  const member = spec.slice(colon + 1);
  if (archive === "" ? object.archive !== null : object.archive === null) return false;
  if (archive !== "" && !globMatches(archive, object.archive!)) return false;
  return member === "" || globMatches(member, object.name);
}

function elfSections(elf: Buffer): string[] {
  if (elf.length < 52 || elf.readUInt32BE(0) !== 0x7f454c46) return [];
  const table = elf.readUInt32LE(32);
  const entrySize = elf.readUInt16LE(46);
  const count = elf.readUInt16LE(48);
  const header = (i: number) => table + i * entrySize;
  const names = elf.readUInt32LE(header(elf.readUInt16LE(50)) + 16);
  const out = new Set<string>();
  for (let i = 1; i < count; i++) {
    const start = names + elf.readUInt32LE(header(i));
    const name = elf.toString("latin1", start, elf.indexOf(0, start));
    // Relocations and debug info never go through the file-name statements.
    if (!name.startsWith(".rela") && !name.startsWith(".debug")) out.add(name);
  }
  // ld names common symbols COMMON; any object may have them.
  out.add("COMMON");
  return [...out];
}

function readArchive(file: string): InputObject[] {
  const data = readFileSync(file);
  if (data.toString("latin1", 0, 8) !== "!<arch>\n") return [];
  const archive = path.basename(file);
  const objects: InputObject[] = [];
  let longNames = "";
  for (let at = 8; at + 60 <= data.length;) {
    const rawName = data.toString("latin1", at, at + 16).trimEnd();
    const size = Number(data.toString("latin1", at + 48, at + 58));
    const body = data.subarray(at + 60, at + 60 + size);
    at += 60 + size + (size & 1);
    if (rawName === "//") longNames = body.toString("latin1");
    if (rawName.startsWith("/") && !/^\/\d/.test(rawName)) continue;
    const offset = rawName.startsWith("/") ? Number(rawName.slice(1)) : -1;
    const name = offset < 0 ? rawName : longNames.slice(offset, longNames.indexOf("\n", offset));
    objects.push({ archive, name: name.replace(/\/$/, ""), sections: elfSections(body) });
  }
  return objects;
}

const EXCLUDE = String.raw`EXCLUDE_FILE\s*\(([^()]*)\)\s*`;
const words = (text: string | undefined) => (text ?? "").split(/\s+/).filter(Boolean);

function parseStatements(script: string): Statement[] {
  // Blank out comments, keeping offsets.
  const text = script.replace(/\/\*[\s\S]*?\*\//g, (c) => " ".repeat(c.length));
  const statements: Statement[] = [];
  const open = new RegExp(`(?:${EXCLUDE})?(?<![\\w.)*])(\\*[^\\s();,]*)\\(`, "g");
  open.lastIndex = text.indexOf("SECTIONS");
  for (let m = open.exec(text); m; m = open.exec(text)) {
    const bodyStart = open.lastIndex;
    let end = bodyStart;
    for (let depth = 1; depth > 0; end++) {
      if (text[end] === "(") depth++;
      else if (text[end] === ")") depth--;
    }
    const body = text.slice(bodyStart, end - 1);
    const complex = /SORT|KEEP/.test(body);
    const flat = body.replace(/(?:SORT\w*|KEEP)\s*\(/g, " ");
    const specs = [...flat.matchAll(new RegExp(`(?:${EXCLUDE})?([^\\s()]+)`, "g"))].map((s) => ({
      exclude: words(s[1]),
      glob: s[2]!,
    }));
    statements.push({ start: m.index, end, exclude: words(m[1]), file: m[2]!, specs, complex });
    open.lastIndex = end;
  }
  return statements;
}

/** The wildcards of `statements` that match a section, worked out once per section name. */
function sectionMatcher(statements: readonly Statement[]): (section: string) => string[] {
  const globs = [...new Set(statements.flatMap((s) => s.specs.map((x) => x.glob)))].filter(isWild);
  const known = new Map<string, string[]>();
  return (section) => {
    let hits = known.get(section);
    if (!hits) known.set(section, (hits = globs.filter((glob) => globMatches(glob, section))));
    return hits;
  };
}

type FileMatcher = (spec: string, object: InputObject, exclusion?: boolean) => boolean;
function fileMatcher(): FileMatcher {
  const known = new Map<string, WeakMap<InputObject, boolean>>();
  return (spec, object, exclusion = false) => {
    const key = exclusion ? `!${spec}` : spec;
    let byObject = known.get(key);
    if (!byObject) known.set(key, (byObject = new WeakMap()));
    let hit = byObject.get(object);
    if (hit === undefined) byObject.set(object, (hit = fileMatches(spec, object, exclusion)));
    return hit;
  };
}

/** Per archive, the statements whose file pattern can match one of its objects. */
const reachable = new WeakMap<readonly Statement[], Map<string | null, number[]>>();
function reachableStatements(statements: readonly Statement[], archive: string | null): number[] {
  let byArchive = reachable.get(statements);
  if (!byArchive) reachable.set(statements, (byArchive = new Map()));
  let list = byArchive.get(archive);
  if (!list) {
    list = statements.flatMap(({ file }, i) => {
      const colon = file.indexOf(":");
      const possible =
        colon <= 0 || (archive !== null && globMatches(file.slice(0, colon), archive));
      return possible ? [i] : [];
    });
    byArchive.set(archive, list);
  }
  return list;
}

/** Index of the statement that claims each section of `object`, or -1. */
function claims(
  statements: readonly Statement[],
  object: InputObject,
  matches: FileMatcher,
  wildcards: (section: string) => string[],
): number[] {
  const first = new Map<string, number>();
  for (const i of reachableStatements(statements, object.archive)) {
    const s = statements[i]!;
    if (!matches(s.file, object) || s.exclude.some((x) => matches(x, object, true))) continue;
    for (const spec of s.specs) {
      if (!first.has(spec.glob) && !spec.exclude.some((x) => matches(x, object, true))) {
        first.set(spec.glob, i);
      }
    }
  }
  return object.sections.map((section) => {
    let claim = first.get(section) ?? Infinity;
    for (const glob of wildcards(section)) claim = Math.min(claim, first.get(glob) ?? Infinity);
    return claim === Infinity ? -1 : claim;
  });
}

function optimize(
  statements: readonly Statement[],
  sdk: readonly InputObject[],
  matches: FileMatcher,
): Statement[] {
  const wildcards = sectionMatcher(statements);
  const claimed = sdk.map((object) => claims(statements, object, matches, wildcards));
  const objectsOf = new Map<string, number[]>();
  const objectsMatching = (spec: string, exclusion: boolean) => {
    const key = exclusion ? `!${spec}` : spec;
    let list = objectsOf.get(key);
    if (!list) {
      list = sdk.flatMap((object, o) => (matches(spec, object, exclusion) ? [o] : []));
      objectsOf.set(key, list);
    }
    return list;
  };
  return statements.map((statement, index) => {
    if (statement.complex) return statement;
    const globs = new Set(statement.specs.map((s) => s.glob));
    const wants = (section: string) =>
      globs.has(section) || wildcards(section).some((glob) => globs.has(glob));
    const needed = (exclusion: string) =>
      objectsMatching(exclusion, true).some((o) =>
        sdk[o]!.sections.some((section, s) => {
          const by = claimed[o]![s]!;
          return (by < 0 || by >= index) && wants(section);
        }),
      );
    const exclusions = new Set([
      ...statement.exclude,
      ...statement.specs.flatMap((s) => s.exclude),
    ]);
    const keep = new Set([...exclusions].filter(needed));
    let specs = statement.specs.map((s) => ({
      ...s,
      exclude: s.exclude.filter((x) => keep.has(x)),
    }));
    if (statement.file.includes(":") && specs.some((s) => isWild(s.glob)) && keep.size === 0) {
      const objects = objectsMatching(statement.file, false);
      const present = new Set(objects.flatMap((o) => sdk[o]!.sections.filter(wants)));
      // The list can't be empty: a statement with nothing to claim keeps its plain names.
      if (present.size === 0) for (const glob of globs) if (!isWild(glob)) present.add(glob);
      if (present.size > 0) specs = [...present].sort().map((glob) => ({ exclude: [], glob }));
    }
    return { ...statement, exclude: statement.exclude.filter((x) => keep.has(x)), specs };
  });
}

function render(s: Statement): string {
  const exclude = (list: string[]) => (list.length ? `EXCLUDE_FILE(${list.join(" ")}) ` : "");
  const specs = s.specs.map((spec) => exclude(spec.exclude) + spec.glob).join(" ");
  return `${exclude(s.exclude)}${s.file}(${specs})`;
}

/** File-name globs ld does for these objects. */
function matchCost(statements: readonly Statement[], objects: readonly InputObject[]): number {
  const wildcards = sectionMatcher(statements);
  const cost = new Map<string, number>();
  for (const s of statements) {
    for (const x of s.specs) {
      const files = s.exclude.length + x.exclude.length + (s.file === "*" ? 0 : 1);
      cost.set(x.glob, (cost.get(x.glob) ?? 0) + files);
    }
  }
  let total = 0;
  for (const object of objects) {
    for (const section of object.sections) {
      total += cost.get(section) ?? 0;
      for (const glob of wildcards(section)) total += cost.get(glob) ?? 0;
    }
  }
  return total;
}

function main(): void {
  const [input, output, ...libDirs] = process.argv.slice(2);
  if (!input || !output || libDirs.length === 0) {
    throw new Error("Usage: optimize-esp32-linker-script.ts <sections.ld> <out.ld> <lib dir>...");
  }
  const script = readFileSync(input, "utf8");
  const sdk = libDirs.flatMap((dir) =>
    readdirSync(dir)
      .filter((f) => f.endsWith(".a"))
      .sort()
      .flatMap((f) => readArchive(path.join(dir, f))),
  );
  const before = parseStatements(script);
  const matches = fileMatcher();
  const after = optimize(before, sdk, matches);
  let result = script;
  for (let i = before.length - 1; i >= 0; i--) {
    const text = render(after[i]!);
    if (text !== render(before[i]!)) {
      result = result.slice(0, before[i]!.start) + text + result.slice(before[i]!.end);
    }
  }

  // Check the file as written, not the in-memory statements.
  const reparsed = parseStatements(result);
  const everySection = [...new Set(sdk.flatMap((o) => o.sections))];
  const outside = [
    [null, "sketch.ino.cpp.o"],
    ["core.a", "main.cpp.o"],
    ["libuser.a", "abs.c.obj"],
  ].map(([archive, name]) => ({ archive: archive!, name: name!, sections: everySection }));
  const wildcardsBefore = sectionMatcher(before);
  const wildcardsAfter = sectionMatcher(reparsed);
  let checked = 0;
  for (const object of [...sdk, ...outside]) {
    const old = claims(before, object, matches, wildcardsBefore);
    const now = claims(reparsed, object, matches, wildcardsAfter);
    old.forEach((claim, i) => {
      if (claim !== now[i]) {
        throw new Error(
          `${object.archive}:${object.name} ${object.sections[i]} moved from statement ${claim} to ${now[i]}`,
        );
      }
    });
    checked += old.length;
  }
  const hash = createHash("sha256").update(script).digest("hex");
  const header = `/* Generated by scripts/optimize-esp32-linker-script.ts from the ESP32 SDK's sections.ld,
   sha256:${hash}. Apache-2.0, Espressif Systems. */
`;
  writeFileSync(output, header + result);
  console.log(
    `${sdk.length} SDK objects, ${checked} sections keep their place; ` +
      `file-name matches over the whole SDK: ${matchCost(before, sdk)} -> ${matchCost(reparsed, sdk)}; ` +
      `${script.length} -> ${result.length} bytes`,
  );
}

main();
