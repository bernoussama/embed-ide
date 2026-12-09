export interface CppProjectContext {
  cacheKey: string;
  includeDirs: readonly string[];
  libraryRoots: readonly string[];
}

export interface CppSourceAccess {
  readText(path: string): Promise<string | null>;
  listDir(path: string): Promise<readonly { name: string; type: "file" | "dir" }[]>;
  openFile(path: string): Promise<void>;
}

export type CppSymbolKind =
  | "function"
  | "method"
  | "constructor"
  | "class"
  | "struct"
  | "enum"
  | "macro"
  | "variable"
  | "type";

export interface CppLocation {
  path: string;
  line: number;
  endLine: number;
  startColumn: number;
  endColumn: number;
}

export interface CppSymbol {
  name: string;
  kind: CppSymbolKind;
  signature: string;
  documentation: string;
  owner?: string;
  parameters: readonly string[];
  location: CppLocation;
}

interface IncludeRef {
  spec: string;
  quoted: boolean;
}

interface ParsedCppFile {
  symbols: CppSymbol[];
  includes: IncludeRef[];
}

export interface CppFileIndex {
  files: ReadonlyMap<string, ParsedCppFile>;
  texts: ReadonlyMap<string, string>;
  included: ReadonlySet<string>;
}

interface ScopeFrame {
  kind: "class" | "function";
  name: string;
  depth: number;
}

const HEADER_FILE = /\.(h|hpp|hh|hxx|inl)$/i;
const MAX_INDEX_FILES = 80;
const MAX_HEADER_FILES = 400;
const MAX_WALK_DIRS = 500;
const MAX_DIR_DEPTH = 5;
const MAX_FILE_CHARS = 400_000;
const MAX_STATEMENT_LINES = 16;
const MAX_REFERENCES = 100;
const MAX_COMPLETIONS = 160;
const ROOT_LIST_TTL_MS = 5_000;

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "examples",
  "example",
  "test",
  "tests",
  "extras",
  "docs",
  "doc",
  "build",
]);

const SKIP_CALLS = new Set([
  "if",
  "for",
  "while",
  "switch",
  "return",
  "catch",
  "sizeof",
  "alignof",
  "decltype",
  "static_assert",
  "case",
  "do",
  "else",
  "new",
  "delete",
]);

const parseCache = new Map<string, { text: string; parsed: ParsedCppFile }>();
const textCache = new Map<string, string>();
const headerCache = new Map<
  string,
  { checkedAt: number; signature: string; headers: Map<string, string[]> }
>();

export function clearCppIndexCache(): void {
  parseCache.clear();
  textCache.clear();
  headerCache.clear();
}

export function isCppPath(path: string): boolean {
  return /\.(ino|cpp|cc|cxx|c|h|hpp|hh|hxx)$/i.test(path);
}

export function displaySignature(symbol: CppSymbol): string {
  if (!symbol.owner || symbol.kind !== "method" || symbol.signature.includes("::")) {
    return symbol.signature;
  }
  const needle = `${symbol.name}(`;
  const at = symbol.signature.lastIndexOf(needle);
  if (at < 0) return symbol.signature;
  return `${symbol.signature.slice(0, at)}${symbol.owner}::${symbol.signature.slice(at)}`;
}

export function parseCppFile(path: string, text: string): ParsedCppFile {
  const cached = parseCache.get(path);
  if (cached && cached.text === text) return cached.parsed;

  const lines = text.split(/\r?\n/);
  const symbols: CppSymbol[] = [];
  const includes: IncludeRef[] = [];
  const scopes: ScopeFrame[] = [];
  let depth = 0;
  let pendingDoc = "";
  let pendingClass: string | undefined;
  let lineIndex = 0;

  while (lineIndex < lines.length && symbols.length < 4_000) {
    const raw = lines[lineIndex] ?? "";
    const trimmed = raw.trim();

    if (trimmed.startsWith("/*")) {
      const block: string[] = [];
      while (lineIndex < lines.length) {
        const blockLine = lines[lineIndex] ?? "";
        block.push(blockLine);
        lineIndex += 1;
        if (blockLine.includes("*/")) break;
      }
      pendingDoc = cleanBlockComment(block.join("\n"));
      continue;
    }

    if (trimmed.startsWith("///") || trimmed.startsWith("//!")) {
      const note = trimmed.replace(/^\/\/[/!]?\s?/, "").trim();
      pendingDoc = pendingDoc ? `${pendingDoc}\n${note}` : note;
      lineIndex += 1;
      continue;
    }

    if (
      trimmed === "" ||
      trimmed.startsWith("//") ||
      trimmed.startsWith("#if") ||
      trimmed.startsWith("#endif") ||
      trimmed.startsWith("#else") ||
      trimmed.startsWith("#elif") ||
      trimmed.startsWith("#pragma") ||
      trimmed.startsWith("#ifndef") ||
      trimmed.startsWith("#ifdef") ||
      trimmed.startsWith("#undef")
    ) {
      if (trimmed === "" || trimmed.startsWith("#")) pendingDoc = "";
      lineIndex += 1;
      continue;
    }

    const include = /^\s*#\s*include\s+(?:<([^>]+)>|"([^"]+)")/.exec(raw);
    if (include) {
      const spec = include[1] ?? include[2] ?? "";
      if (spec) includes.push({ spec, quoted: include[2] !== undefined });
      pendingDoc = "";
      lineIndex += 1;
      continue;
    }

    const statement = readStatement(lines, lineIndex);
    const parsed = statement
      ? parseStatement(path, statement, classOwner(scopes), pendingDoc)
      : null;
    if (parsed) {
      symbols.push(...parsed.symbols);
      pendingDoc = "";
    } else if (trimmed !== "" && !/^(public|private|protected)\s*:/.test(trimmed)) {
      pendingDoc = "";
    }

    if (statement) {
      const delta = braceDelta(statement.text);
      const nextDepth = Math.max(0, depth + delta);
      if (parsed?.scopeName && delta > 0) {
        scopes.push({ kind: parsed.scopeKind, name: parsed.scopeName, depth: nextDepth });
        pendingClass = undefined;
      } else if (parsed?.scopeKind === "class" && parsed.scopeName) {
        pendingClass = parsed.scopeName;
      } else if (pendingClass && delta > 0) {
        scopes.push({ kind: "class", name: pendingClass, depth: nextDepth });
        pendingClass = undefined;
      }
      depth = nextDepth;
      while (scopes.length > 0 && scopes[scopes.length - 1]!.depth > depth) scopes.pop();
      lineIndex = statement.nextLine;
    } else {
      lineIndex += 1;
    }
  }

  const parsed = { symbols, includes };
  parseCache.set(path, { text, parsed });
  return parsed;
}

interface Statement {
  text: string;
  startLine: number;
  nextLine: number;
  lines: string[];
}

interface ParsedStatement {
  symbols: CppSymbol[];
  scopeKind: "class" | "function";
  scopeName?: string;
}

function readStatement(lines: readonly string[], start: number): Statement | null {
  const first = lines[start] ?? "";
  if (first.trimStart().startsWith("#")) {
    return { text: first, startLine: start + 1, nextLine: start + 1, lines: [first] };
  }
  const collected: string[] = [];
  let depth = 0;
  let lineIndex = start;
  while (lineIndex < lines.length && collected.length < MAX_STATEMENT_LINES) {
    const raw = lines[lineIndex] ?? "";
    collected.push(raw);
    depth = parenDepth(collected.join("\n"));
    const end = stripComments(raw).trimEnd();
    lineIndex += 1;
    const continues = end.endsWith(",") || end.endsWith("\\") || depth > 0;
    if (!continues) break;
  }
  if (collected.length === 0) return null;
  return {
    text: collected.join("\n"),
    startLine: start + 1,
    nextLine: lineIndex,
    lines: collected,
  };
}

function parseStatement(
  path: string,
  statement: Statement,
  owner: string | undefined,
  documentation: string,
): ParsedStatement | null {
  const stripped = stripComments(statement.text).replace(/\s+/g, " ").trim();
  const head = stripped.split("{")[0]?.trim() ?? "";
  if (!head || /^(public|private|protected)\s*:/.test(head)) return null;

  const define = /^#\s*define\s+([A-Za-z_]\w*)(?:\(([^)]*)\))?(?:\s+(.*))?$/.exec(head);
  if (define) {
    const name = define[1] ?? "";
    const params = splitParams(define[2] ?? "");
    const located = locateName(statement, name);
    if (!located) return null;
    return {
      scopeKind: "function",
      symbols: [
        {
          name,
          kind: "macro",
          signature: head,
          documentation,
          parameters: params,
          location: nameLocation(path, located, name),
        },
      ],
    };
  }

  const withoutTemplate = stripTemplatePrefix(head);
  const typeMatch = /^(class|struct|union|enum(?:\s+class)?)\s+([A-Za-z_]\w*)/.exec(
    withoutTemplate,
  );
  if (typeMatch) {
    const keyword = typeMatch[1] ?? "";
    const name = typeMatch[2] ?? "";
    const located = locateName(statement, name);
    if (!located) return null;
    const kind: CppSymbolKind = keyword.startsWith("enum")
      ? "enum"
      : keyword === "struct"
        ? "struct"
        : keyword === "union"
          ? "type"
          : "class";
    return {
      scopeKind: "class",
      scopeName: keyword === "union" || keyword.startsWith("enum") ? undefined : name,
      symbols: [
        {
          name,
          kind,
          signature: head.replace(/\{\s*$/, "").trim(),
          documentation,
          owner,
          parameters: [],
          location: nameLocation(path, located, name),
        },
      ],
    };
  }

  const alias = /^(?:typedef\s+.+?\s+([A-Za-z_]\w*)|using\s+([A-Za-z_]\w*)\s*=\s*.+)$/.exec(
    head.replace(/;\s*$/, ""),
  );
  if (alias) {
    const name = alias[1] ?? alias[2] ?? "";
    const located = locateName(statement, name);
    if (!located) return null;
    return {
      scopeKind: "function",
      symbols: [
        {
          name,
          kind: "type",
          signature: head.replace(/;\s*$/, ""),
          documentation,
          parameters: [],
          location: nameLocation(path, located, name),
        },
      ],
    };
  }

  const call = parseCallLike(head);
  if (call && !SKIP_CALLS.has(call.name)) {
    const before = head.slice(0, call.nameIndex);
    const destructor = before.trimEnd().endsWith("~");
    const previous = before.slice(Math.max(0, before.length - 2));
    if (
      !previous.endsWith(".") &&
      !previous.endsWith("->") &&
      hasDeclarator(before, call.name, owner, destructor)
    ) {
      const kind: CppSymbolKind =
        destructor || (owner !== undefined && call.name === owner)
          ? "constructor"
          : owner
            ? "method"
            : "function";
      const located = locateName(statement, call.name);
      if (!located) return null;
      const opensBody = stripped.includes("{");
      return {
        scopeKind: "function",
        scopeName: opensBody ? call.name : undefined,
        symbols: [
          {
            name: call.name,
            kind,
            signature: head.replace(/;\s*$/, ""),
            documentation,
            owner: kind === "function" ? undefined : owner,
            parameters: call.parameters,
            location: nameLocation(path, located, call.name),
          },
        ],
      };
    }
  }

  const variable =
    /^((?:(?:static|const|constexpr|extern|volatile|mutable|unsigned|signed|struct|class)\s+)*)([A-Za-z_]\w*)\s*[&*]*\s+([A-Za-z_]\w*)\s*(?:=|;|$)/.exec(
      head,
    );
  if (variable && !head.includes("(")) {
    const name = variable[3] ?? "";
    const typeName = variable[2] ?? "";
    if (!SKIP_CALLS.has(name) && !SKIP_CALLS.has(typeName)) {
      const located = locateName(statement, name);
      if (located) {
        return {
          scopeKind: "function",
          symbols: [
            {
              name,
              kind: "variable",
              signature: head.replace(/;\s*$/, ""),
              documentation,
              parameters: [],
              location: nameLocation(path, located, name),
            },
          ],
        };
      }
    }
  }

  return null;
}

function parseCallLike(
  head: string,
): { name: string; nameIndex: number; parameters: string[] } | null {
  const open = findParamParen(head);
  if (open < 0) return null;
  const before = head.slice(0, open);
  const match = /([A-Za-z_]\w*)\s*$/.exec(before);
  if (!match || match.index === undefined) return null;
  const close = findMatchingParen(head, open);
  const params = splitParams(head.slice(open + 1, close));
  return { name: match[1] ?? "", nameIndex: match.index, parameters: params };
}

function hasDeclarator(
  beforeName: string,
  name: string,
  className: string | undefined,
  destructor: boolean,
): boolean {
  if (destructor) return true;
  if (className !== undefined && name === className) return true;
  const stripped = stripTemplatePrefix(beforeName)
    .replace(
      /\b(?:virtual|static|inline|explicit|constexpr|friend|const|volatile|mutable|unsigned|signed|long|short|typename)\b/g,
      " ",
    )
    .trim();
  return /[A-Za-z_]/.test(stripped);
}

function classOwner(scopes: readonly ScopeFrame[]): string | undefined {
  for (let index = scopes.length - 1; index >= 0; index -= 1) {
    const scope = scopes[index];
    if (scope?.kind === "class") return scope.name;
  }
  return undefined;
}

function locateName(statement: Statement, name: string): { line: number; column: number } | null {
  const pattern = new RegExp(`(?:^|[^\\w])${escapeRegExp(name)}(?=$|[^\\w])`);
  for (let offset = 0; offset < statement.lines.length; offset += 1) {
    const line = statement.lines[offset] ?? "";
    const match = pattern.exec(line);
    if (!match || match.index === undefined) continue;
    const column = line.indexOf(name, match.index) + 1;
    return { line: statement.startLine + offset, column };
  }
  return null;
}

function nameLocation(
  path: string,
  located: { line: number; column: number },
  name: string,
): CppLocation {
  return {
    path,
    line: located.line,
    endLine: located.line,
    startColumn: located.column,
    endColumn: located.column + name.length,
  };
}

function findParamParen(text: string): number {
  let depth = 0;
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (quote) {
      if (ch === "\\") {
        index += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "<") depth += 1;
    else if (ch === ">") depth = Math.max(0, depth - 1);
    else if (ch === "(" && depth === 0) return index;
  }
  return -1;
}

function findMatchingParen(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return text.length;
}

function splitParams(raw: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  for (let index = 0; index < raw.length; index += 1) {
    const ch = raw[index];
    if (ch === "(" || ch === "<" || ch === "[") depth += 1;
    else if (ch === ")" || ch === ">" || ch === "]") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      const trimmed = current.trim();
      if (trimmed && trimmed !== "void") parts.push(trimmed);
      current = "";
      continue;
    }
    current += ch ?? "";
  }
  const tail = current.trim();
  if (tail && tail !== "void") parts.push(tail);
  return parts;
}

function stripTemplatePrefix(text: string): string {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("template")) return trimmed;
  const start = trimmed.indexOf("<");
  if (start < 0) return trimmed;
  let depth = 0;
  for (let index = start; index < trimmed.length; index += 1) {
    const ch = trimmed[index];
    if (ch === "<") depth += 1;
    else if (ch === ">") {
      depth -= 1;
      if (depth === 0) return trimmed.slice(index + 1).trim();
    }
  }
  return trimmed;
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, "");
}

function cleanBlockComment(text: string): string {
  return text
    .replace(/^\/\*+/, "")
    .replace(/\*+\/$/, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\* ?/, "").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

function parenDepth(text: string): number {
  let depth = 0;
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (quote) {
      if (ch === "\\") {
        index += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "/" && text[index + 1] === "/") break;
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
  }
  return depth;
}

function braceDelta(text: string): number {
  const code = stripComments(text);
  let delta = 0;
  for (let index = 0; index < code.length; index += 1) {
    const ch = code[index];
    if (ch === "{") delta += 1;
    else if (ch === "}") delta -= 1;
  }
  return delta;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface HeaderCacheEntry {
  checkedAt: number;
  signature: string;
  headers: Map<string, string[]>;
}

async function headerIndex(
  reader: Pick<CppSourceAccess, "listDir">,
  roots: readonly string[],
  cacheKey: string,
  now: number,
): Promise<Map<string, string[]>> {
  const cached = headerCache.get(cacheKey) as HeaderCacheEntry | undefined;
  if (cached && now - cached.checkedAt < ROOT_LIST_TTL_MS) return cached.headers;

  const signature = await rootSignature(reader, roots);
  if (cached && cached.signature === signature) {
    cached.checkedAt = now;
    return cached.headers;
  }

  const headers = await collectHeaders(reader, roots);
  textCache.clear();
  headerCache.set(cacheKey, { checkedAt: now, signature, headers });
  return headers;
}

async function rootSignature(
  reader: Pick<CppSourceAccess, "listDir">,
  roots: readonly string[],
): Promise<string> {
  const parts: string[] = [];
  for (const root of roots) {
    const entries = await reader.listDir(root);
    const names = entries
      .filter((entry) => entry.type === "dir")
      .map((entry) => entry.name)
      .sort();
    parts.push(`${root}:${names.join(",")}`);
  }
  return parts.join("|");
}

async function collectHeaders(
  reader: Pick<CppSourceAccess, "listDir">,
  roots: readonly string[],
): Promise<Map<string, string[]>> {
  const headers = new Map<string, string[]>();
  let walkedDirs = 0;
  let found = 0;

  const addHeader = (filePath: string) => {
    if (found >= MAX_HEADER_FILES) return;
    found += 1;
    const base = filePath.split("/").pop()?.toLowerCase() ?? "";
    const list = headers.get(base) ?? [];
    if (!list.includes(filePath)) list.push(filePath);
    headers.set(base, list);
  };

  const walk = async (dir: string, depth: number) => {
    if (depth > MAX_DIR_DEPTH || walkedDirs >= MAX_WALK_DIRS || found >= MAX_HEADER_FILES) return;
    walkedDirs += 1;
    const entries = await reader.listDir(dir);
    for (const entry of entries) {
      if (found >= MAX_HEADER_FILES) return;
      const child = joinPath(dir, entry.name);
      if (entry.type === "dir") {
        if (SKIP_DIRS.has(entry.name.toLowerCase())) continue;
        if (entry.name.startsWith(".") && depth > 0) continue;
        await walk(child, depth + 1);
      } else if (HEADER_FILE.test(entry.name)) {
        addHeader(child);
      }
    }
  };

  for (const root of roots) {
    await walk(root, 0);
  }
  return headers;
}

export async function indexTranslationUnit(
  reader: Pick<CppSourceAccess, "readText" | "listDir">,
  path: string,
  text: string,
  project: CppProjectContext,
  now = Date.now(),
): Promise<CppFileIndex> {
  const headers = await headerIndex(reader, project.libraryRoots, project.cacheKey, now);
  const files = new Map<string, ParsedCppFile>();
  const texts = new Map<string, string>();
  const included = new Set<string>();
  const pending: Array<{ path: string; text: string; depth: number }> = [{ path, text, depth: 0 }];
  let guard = 0;

  while (pending.length > 0 && files.size < MAX_INDEX_FILES && guard < MAX_INDEX_FILES * 2) {
    guard += 1;
    const current = pending.shift();
    if (!current || files.has(current.path) || current.text.length > MAX_FILE_CHARS) continue;
    const parsed = parseCppFile(current.path, current.text);
    files.set(current.path, parsed);
    texts.set(current.path, current.text);
    included.add(current.path);
    if (current.depth >= MAX_DIR_DEPTH) continue;

    for (const include of parsed.includes) {
      if (files.size + pending.length >= MAX_INDEX_FILES) break;
      const resolved = await resolveInclude(
        reader,
        include,
        current.path,
        project.includeDirs,
        headers,
      );
      if (!resolved || files.has(resolved) || pending.some((item) => item.path === resolved))
        continue;
      const includedText = await readCached(reader, resolved);
      if (includedText == null) continue;
      pending.push({ path: resolved, text: includedText, depth: current.depth + 1 });
    }
  }

  return { files, texts, included };
}

async function readCached(
  reader: Pick<CppSourceAccess, "readText">,
  path: string,
): Promise<string | null> {
  const cached = textCache.get(path);
  if (cached !== undefined) return cached;
  const text = await reader.readText(path);
  if (text == null || text.length > MAX_FILE_CHARS) return null;
  textCache.set(path, text);
  return text;
}

async function resolveInclude(
  reader: Pick<CppSourceAccess, "readText">,
  include: IncludeRef,
  fromFile: string,
  includeDirs: readonly string[],
  headers: ReadonlyMap<string, string[]>,
): Promise<string | null> {
  const candidates: string[] = [];
  const push = (candidate: string | null) => {
    if (candidate && candidate !== fromFile && !candidates.includes(candidate))
      candidates.push(candidate);
  };

  if (include.quoted) push(resolveRelative(parentPath(fromFile), include.spec));
  for (const dir of includeDirs) push(resolveRelative(dir, include.spec));
  if (!include.quoted) push(resolveRelative(parentPath(fromFile), include.spec));

  const base = include.spec.split("/").pop()?.toLowerCase() ?? include.spec.toLowerCase();
  const known = [...(headers.get(base) ?? [])];
  const suffix = `/${include.spec}`.toLowerCase();
  known.sort((left, right) => rankHeader(left, suffix) - rankHeader(right, suffix));
  for (const header of known) push(header);

  for (const candidate of candidates) {
    if (headersHas(headers, candidate) || (await reader.readText(candidate)) != null)
      return candidate;
  }
  return null;
}

function headersHas(headers: ReadonlyMap<string, string[]>, candidate: string): boolean {
  const base = candidate.split("/").pop()?.toLowerCase() ?? "";
  return (headers.get(base) ?? []).includes(candidate);
}

function rankHeader(path: string, suffix: string): number {
  const lower = path.toLowerCase();
  const exact = lower.endsWith(suffix) ? 0 : 1;
  const src = lower.includes("/src/") ? 0 : 1;
  return exact * 2 + src;
}

function joinPath(dir: string, name: string): string {
  if (dir === "/") return `/${name}`;
  return `${dir.replace(/\/+$/g, "")}/${name}`;
}

function parentPath(path: string): string {
  const index = path.lastIndexOf("/");
  if (index <= 0) return "/";
  return path.slice(0, index);
}

function resolveRelative(dir: string, spec: string): string | null {
  const out = dir === "/" ? [] : dir.split("/").filter(Boolean);
  for (const segment of spec.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else {
      out.push(segment);
    }
  }
  return `/${out.join("/")}`;
}

export function ownerBefore(index: CppFileIndex, path: string, before: string): string | undefined {
  const match = /([A-Za-z_]\w*)\s*(?:::|\.|->)\s*$/.exec(before);
  const name = match?.[1];
  if (!name) return undefined;
  if (isTypeName(index, name)) return name;

  const text = index.texts.get(path) ?? "";
  const decl = new RegExp(`([A-Za-z_]\\w*)\\s*[&*]*\\s+${escapeRegExp(name)}\\b`, "g");
  let found: string | undefined;
  for (const hit of text.matchAll(decl)) {
    const typeName = hit[1];
    if (typeName && isTypeName(index, typeName)) found = typeName;
  }
  return found;
}

function isTypeName(index: CppFileIndex, name: string): boolean {
  for (const file of index.files.values()) {
    for (const symbol of file.symbols) {
      if (
        symbol.name === name &&
        (symbol.kind === "class" ||
          symbol.kind === "struct" ||
          symbol.kind === "enum" ||
          symbol.kind === "type")
      ) {
        return true;
      }
    }
  }
  return false;
}

export function symbolAt(
  index: CppFileIndex,
  fromPath: string,
  name: string,
  options?: { owner?: string; call?: boolean },
): CppSymbol | undefined {
  const matches: CppSymbol[] = [];
  for (const file of index.files.values()) {
    for (const symbol of file.symbols) {
      if (symbol.name !== name) continue;
      if (options?.owner && symbol.owner !== options.owner && symbol.name !== options.owner)
        continue;
      matches.push(symbol);
    }
  }
  if (matches.length === 0) return undefined;
  matches.sort(
    (left, right) =>
      scoreSymbol(right, index, fromPath, options) - scoreSymbol(left, index, fromPath, options),
  );
  return matches[0];
}

function scoreSymbol(
  symbol: CppSymbol,
  index: CppFileIndex,
  fromPath: string,
  options?: { owner?: string; call?: boolean },
): number {
  let score = 0;
  if (symbol.location.path === fromPath) score += 5;
  if (index.included.has(symbol.location.path)) score += 4;
  if (symbol.documentation) score += 1;
  if (options?.owner && symbol.owner === options.owner) score += 6;
  const callable =
    symbol.kind === "function" || symbol.kind === "method" || symbol.kind === "constructor";
  if (options?.call && callable) score += 3;
  if (!options?.call && !callable) score += 3;
  return score;
}

export function completionSymbols(
  index: CppFileIndex,
  fromPath: string,
  owner: string | undefined,
): CppSymbol[] {
  const chosen = new Map<string, CppSymbol>();
  for (const file of index.files.values()) {
    for (const symbol of file.symbols) {
      if (owner && symbol.owner !== owner) continue;
      if (!owner && (symbol.kind === "method" || symbol.kind === "constructor")) continue;
      const key = `${symbol.owner ?? ""}:${symbol.kind}:${symbol.name}`;
      const existing = chosen.get(key);
      if (
        !existing ||
        scoreSymbol(symbol, index, fromPath, { owner }) >
          scoreSymbol(existing, index, fromPath, { owner })
      ) {
        chosen.set(key, symbol);
      }
      if (chosen.size >= MAX_COMPLETIONS) return [...chosen.values()];
    }
  }
  return [...chosen.values()];
}

export function referenceLocations(index: CppFileIndex, name: string): CppLocation[] {
  const pattern = new RegExp(`\\b${escapeRegExp(name)}\\b`, "g");
  const locations: CppLocation[] = [];
  for (const [path, text] of index.texts) {
    const lines = text.split(/\r?\n/);
    for (
      let lineIndex = 0;
      lineIndex < lines.length && locations.length < MAX_REFERENCES;
      lineIndex += 1
    ) {
      const line = lines[lineIndex] ?? "";
      pattern.lastIndex = 0;
      for (const match of line.matchAll(pattern)) {
        if (match.index === undefined || locations.length >= MAX_REFERENCES) break;
        const column = match.index + 1;
        locations.push({
          path,
          line: lineIndex + 1,
          endLine: lineIndex + 1,
          startColumn: column,
          endColumn: column + name.length,
        });
      }
    }
  }
  return locations;
}

export function signatureAt(
  index: CppFileIndex,
  path: string,
  lineText: string,
  column: number,
): { symbol: CppSymbol; activeParameter: number } | undefined {
  const call = activeCall(lineText, column);
  if (!call) return undefined;
  const before = lineText.slice(0, Math.max(0, column - 1));
  const owner = ownerBefore(index, path, before.slice(0, before.lastIndexOf(call.name)));
  const symbol = symbolAt(index, path, call.name, { owner, call: true });
  if (!symbol) return undefined;
  return {
    symbol,
    activeParameter: Math.min(call.activeParameter, Math.max(0, symbol.parameters.length - 1)),
  };
}

function activeCall(
  line: string,
  column: number,
): { name: string; activeParameter: number } | null {
  const upto = line.slice(0, Math.max(0, column - 1));
  let depth = 0;
  for (let index = upto.length - 1; index >= 0; index -= 1) {
    const ch = upto[index];
    if (ch === ")") depth += 1;
    else if (ch === "(") {
      if (depth === 0) {
        const name = /([A-Za-z_]\w*)\s*$/.exec(upto.slice(0, index))?.[1];
        if (!name || SKIP_CALLS.has(name)) return null;
        let commas = 0;
        let nested = 0;
        for (const arg of upto.slice(index + 1)) {
          if (arg === "(" || arg === "<") nested += 1;
          else if (arg === ")" || arg === ">") nested = Math.max(0, nested - 1);
          else if (arg === "," && nested === 0) commas += 1;
        }
        return { name, activeParameter: commas };
      }
      depth -= 1;
    }
  }
  return null;
}

export function symbolsInFile(index: CppFileIndex, path: string): readonly CppSymbol[] {
  return index.files.get(path)?.symbols ?? [];
}
