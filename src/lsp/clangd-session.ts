import { workspacePath, toGuestPath } from "../fs/guest-path.ts";
import type { KernelHandle, Subprocess } from "unkernel/web";
import type { CppProjectContext, CppSourceAccess } from "../editor/cpp-index.ts";
import { formatDownloadProgress } from "../kernel/boot-progress.ts";
import { resolveImageAssetUrl } from "../kernel/runtime.ts";
import {
  encodeMessage,
  isRequest,
  isResponse,
  LspFrameParser,
  type JsonRpcMessage,
} from "./jsonrpc.ts";
import {
  CLANGD_ARGS,
  CLANGD_ASSET_PATH,
  CLANGD_BIN,
  CLANGD_LIB_DIR,
  CLANGD_ROOT,
  clangdConfigYaml,
  shellQuote,
  lspLanguageId,
  uriToPath,
  workspacePathToUri,
} from "./paths.ts";

export interface ClangdDiagnostic {
  path: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  severity: "error" | "warning" | "info" | "hint";
  message: string;
}

export interface ClangdCompletion {
  label: string;
  detail: string;
  documentation: string;
  insertText: string;
  snippet: boolean;
  kind: number;
}

export interface ClangdLocation {
  path: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export interface ClangdSignature {
  label: string;
  documentation: string;
  parameters: readonly string[];
  activeParameter: number;
}

export interface ClangdSymbol {
  name: string;
  detail: string;
  kind: number;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export interface ClangdTextEdit {
  path: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  newText: string;
}

export interface ClangdStartOptions {
  project: CppProjectContext;
  access: Pick<CppSourceAccess, "listDir">;
  targetFamily: "avr" | "esp32" | null;
  assetUrl: string;
  fetchImpl?: typeof fetch;
  /** Progress message, or null when the server is ready and the banner should clear. */
  onStatus?: (message: string | null) => void;
  onDiagnostics?: (path: string, diagnostics: readonly ClangdDiagnostic[]) => void;
  /** Overrides the startup timeout (used by tests). */
  initTimeoutMs?: number;
}

interface LspPosition {
  line: number;
  character: number;
}

interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

const openDocuments = new Map<string, { version: number; text: string }>();

export class ClangdSession {
  #connection: LspConnection;
  #onDiagnostics: ClangdStartOptions["onDiagnostics"];

  constructor(connection: LspConnection, onDiagnostics: ClangdStartOptions["onDiagnostics"]) {
    this.#connection = connection;
    this.#onDiagnostics = onDiagnostics;
    connection.onNotification((method, params) => {
      if (method !== "textDocument/publishDiagnostics") return;
      const note = params as { uri?: string; diagnostics?: unknown[] } | undefined;
      const path = note?.uri ? uriToPath(note.uri) : null;
      if (!path || !note?.diagnostics) return;
      this.#onDiagnostics?.(
        path,
        note.diagnostics.map((item) => ({ ...toDiagnostic(item), path })),
      );
    });
  }

  async hover(
    path: string,
    languageId: string,
    text: string,
    line: number,
    column: number,
  ): Promise<string | null> {
    await this.#sync(path, languageId || lspLanguageId(path), text);
    const result = await this.#connection.request("textDocument/hover", {
      textDocument: { uri: workspacePathToUri(path) },
      position: toLsp(line, column),
    });
    return hoverText(result);
  }

  async completion(
    path: string,
    languageId: string,
    text: string,
    line: number,
    column: number,
  ): Promise<ClangdCompletion[]> {
    await this.#sync(path, languageId || lspLanguageId(path), text);
    const result = await this.#connection.request("textDocument/completion", {
      textDocument: { uri: workspacePathToUri(path) },
      position: toLsp(line, column),
    });
    const items = Array.isArray(result)
      ? result
      : ((result as { items?: unknown[] } | null)?.items ?? []);
    return items.slice(0, 80).map(toCompletion);
  }

  async definition(
    path: string,
    languageId: string,
    text: string,
    line: number,
    column: number,
  ): Promise<ClangdLocation | null> {
    await this.#sync(path, languageId || lspLanguageId(path), text);
    const result = await this.#connection.request("textDocument/definition", {
      textDocument: { uri: workspacePathToUri(path) },
      position: toLsp(line, column),
    });
    const locations = locationsFrom(result);
    return locations[0] ?? null;
  }

  async references(
    path: string,
    languageId: string,
    text: string,
    line: number,
    column: number,
  ): Promise<ClangdLocation[]> {
    await this.#sync(path, languageId || lspLanguageId(path), text);
    const result = await this.#connection.request("textDocument/references", {
      textDocument: { uri: workspacePathToUri(path) },
      position: toLsp(line, column),
      context: { includeDeclaration: true },
    });
    return locationsFrom(result);
  }

  async signatureHelp(
    path: string,
    languageId: string,
    text: string,
    line: number,
    column: number,
  ): Promise<ClangdSignature | null> {
    await this.#sync(path, languageId || lspLanguageId(path), text);
    const result = (await this.#connection.request("textDocument/signatureHelp", {
      textDocument: { uri: workspacePathToUri(path) },
      position: toLsp(line, column),
    })) as {
      signatures?: Array<{
        label?: string;
        documentation?: unknown;
        parameters?: Array<{ label?: string | [number, number] }>;
      }>;
      activeSignature?: number;
      activeParameter?: number;
    } | null;
    const signature = result?.signatures?.[result.activeSignature ?? 0];
    if (!signature?.label) return null;
    return {
      label: signature.label,
      documentation: markup(signature.documentation),
      parameters: (signature.parameters ?? []).map((parameter) =>
        Array.isArray(parameter.label)
          ? signature.label!.slice(parameter.label[0], parameter.label[1])
          : (parameter.label ?? ""),
      ),
      activeParameter: result?.activeParameter ?? 0,
    };
  }

  async documentSymbols(path: string, languageId: string, text: string): Promise<ClangdSymbol[]> {
    await this.#sync(path, languageId || lspLanguageId(path), text);
    const result = await this.#connection.request("textDocument/documentSymbol", {
      textDocument: { uri: workspacePathToUri(path) },
    });
    const symbols: ClangdSymbol[] = [];
    flattenSymbols(result, symbols);
    return symbols;
  }

  async rename(
    path: string,
    languageId: string,
    text: string,
    line: number,
    column: number,
    newName: string,
  ): Promise<ClangdTextEdit[]> {
    await this.#sync(path, languageId || lspLanguageId(path), text);
    const result = (await this.#connection.request("textDocument/rename", {
      textDocument: { uri: workspacePathToUri(path) },
      position: toLsp(line, column),
      newName,
    })) as { changes?: Record<string, Array<{ range: LspRange; newText: string }>> } | null;
    const edits: ClangdTextEdit[] = [];
    for (const [uri, changes] of Object.entries(result?.changes ?? {})) {
      const editPath = uriToPath(uri);
      if (!editPath || editPath.startsWith("/opt/") || editPath.startsWith("/usr/")) continue;
      for (const change of changes) {
        edits.push({
          path: editPath,
          line: change.range.start.line + 1,
          column: change.range.start.character + 1,
          endLine: change.range.end.line + 1,
          endColumn: change.range.end.character + 1,
          newText: change.newText,
        });
      }
    }
    return edits;
  }

  async #sync(path: string, languageId: string, text: string): Promise<void> {
    const uri = workspacePathToUri(path);
    const current = openDocuments.get(path);
    if (!current) {
      openDocuments.set(path, { version: 1, text });
      this.#connection.notify("textDocument/didOpen", {
        textDocument: { uri, languageId, version: 1, text },
      });
      return;
    }
    if (current.text === text) return;
    current.version += 1;
    current.text = text;
    this.#connection.notify("textDocument/didChange", {
      textDocument: { uri, version: current.version },
      contentChanges: [{ text }],
    });
  }
}

class LspConnection {
  #nextId = 1;
  #pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  #parser = new LspFrameParser();
  #writeChain: Promise<void> = Promise.resolve();
  #notificationHandlers = new Set<(method: string, params: unknown) => void>();
  #writer: WritableStreamDefaultWriter<Uint8Array | string>;

  constructor(stdin: WritableStream<Uint8Array | string>, stdout: ReadableStream<Uint8Array>) {
    this.#writer = stdin.getWriter();
    void this.#read(stdout);
  }

  onNotification(handler: (method: string, params: unknown) => void): void {
    this.#notificationHandlers.add(handler);
  }

  request(method: string, params?: unknown): Promise<unknown> {
    const id = this.#nextId;
    this.#nextId += 1;
    const promise = new Promise<unknown>((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
    });
    void this.#send({ jsonrpc: "2.0", id, method, params }).catch((error: unknown) => {
      const pending = this.#pending.get(id);
      this.#pending.delete(id);
      pending?.reject(error instanceof Error ? error : new Error(String(error)));
    });
    return promise;
  }

  notify(method: string, params?: unknown): void {
    void this.#send({ jsonrpc: "2.0", method, params }).catch(() => undefined);
  }

  async #send(message: JsonRpcMessage): Promise<void> {
    const bytes = encodeMessage(message);
    this.#writeChain = this.#writeChain.then(() => this.#writer.write(bytes));
    await this.#writeChain;
  }

  async #read(stdout: ReadableStream<Uint8Array>): Promise<void> {
    const reader = stdout.getReader();
    try {
      let guard = 0;
      while (guard < 1_000_000) {
        guard += 1;
        const chunk = await reader.read();
        if (chunk.done) break;
        if (chunk.value) this.#parser.push(chunk.value);
        for (const message of this.#parser.take()) this.#dispatch(message);
      }
    } catch (error) {
      this.#failAll(error instanceof Error ? error : new Error(String(error)));
    } finally {
      this.#failAll(new Error("clangd closed"));
    }
  }

  #dispatch(message: JsonRpcMessage): void {
    if (isResponse(message)) {
      const pending = this.#pending.get(message.id);
      this.#pending.delete(message.id);
      if (!pending) return;
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
      return;
    }
    if (isRequest(message)) {
      const result = message.method === "workspace/configuration" ? [] : null;
      void this.#send({ jsonrpc: "2.0", id: message.id, result });
      return;
    }
    for (const handler of this.#notificationHandlers)
      handler(message.method, "params" in message ? message.params : undefined);
  }

  #failAll(error: Error): void {
    for (const pending of this.#pending.values()) pending.reject(error);
    this.#pending.clear();
  }
}

const CLANGD_START_TIMEOUT_MS = 30_000;

let activeVm: KernelHandle | null = null;
let pendingSession: Promise<ClangdSession | null> | null = null;
let readySession: ClangdSession | null = null;
let failedVm: KernelHandle | null = null;

export function peekClangd(vm: KernelHandle | null): ClangdSession | null {
  return vm && vm === activeVm ? readySession : null;
}

export function acquireClangd(
  vm: KernelHandle,
  options: ClangdStartOptions,
): Promise<ClangdSession | null> {
  if (readySession && activeVm === vm) return Promise.resolve(readySession);
  if (failedVm === vm) return Promise.resolve(null);
  if (pendingSession && activeVm === vm) return pendingSession;
  activeVm = vm;
  readySession = null;
  failedVm = null;
  openDocuments.clear();
  pendingSession = startClangd(vm, options)
    .then((session) => {
      readySession = session;
      return session;
    })
    .catch((error: unknown) => {
      pendingSession = null;
      readySession = null;
      failedVm = vm;
      const detail = error instanceof Error ? error.message : String(error);
      options.onStatus?.(`Language server unavailable: ${detail}. Editing still works.`);
      return null;
    });
  return pendingSession;
}

async function startClangd(vm: KernelHandle, options: ClangdStartOptions): Promise<ClangdSession> {
  await ensureInstalled(vm, options.fetchImpl ?? fetch, options.assetUrl, options.onStatus);
  options.onStatus?.("Starting clangd…");
  const timeoutMs = options.initTimeoutMs ?? CLANGD_START_TIMEOUT_MS;
  const state: { proc: Subprocess | null } = { proc: null };
  const startup = (async () => {
    const includeDirs = await guestIncludeDirs(options.access, options.project);
    const compiler = await findCompiler(vm, options.targetFamily);
    const config = clangdConfigYaml(includeDirs, compiler);
    const wrote = await vm.exec(
      "bash",
      ["-lc", "mkdir -p /home/user/.config/clangd && cat > /home/user/.config/clangd/config.yaml"],
      { input: config },
    );
    if (wrote.exitCode !== 0) {
      throw new Error("Could not write the clangd config");
    }

    const spawned = await vm.spawn(CLANGD_BIN, [...CLANGD_ARGS], {
      pty: false,
      cwd: "/workspace",
      env: { LD_LIBRARY_PATH: CLANGD_LIB_DIR },
    });
    state.proc = spawned;
    void pump(spawned.stderr, options.onStatus);
    const connection = new LspConnection(spawned.stdin, spawned.stdout);
    const initialize = connection.request("initialize", {
      processId: null,
      rootUri: "file:///workspace",
      capabilities: {
        textDocument: {
          hover: { contentFormat: ["markdown", "plaintext"] },
          completion: {
            completionItem: {
              snippetSupport: true,
              documentationFormat: ["plaintext", "markdown"],
            },
          },
          signatureHelp: {
            signatureInformation: { documentationFormat: ["plaintext", "markdown"] },
          },
          definition: { linkSupport: true },
          references: {},
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          rename: { prepareSupport: false },
          publishDiagnostics: {},
          synchronization: { didSave: false, dynamicRegistration: false },
        },
        workspace: { configuration: true },
      },
      workspaceFolders: [{ uri: "file:///workspace", name: "workspace" }],
    });
    await guardedStartup(initialize, {
      exit: spawned.ended,
      exitMessage: "clangd exited while starting",
    });
    connection.notify("initialized", {});
    return new ClangdSession(connection, options.onDiagnostics);
  })();
  try {
    const session = await guardedStartup(startup, {
      timeoutMs,
      timeoutMessage: "clangd timed out while starting",
    });
    options.onStatus?.(null);
    return session;
  } catch (error) {
    void state.proc?.close().catch(() => undefined);
    throw error;
  }
}

/** Rejects when the work fails, the process exits first, or the timeout elapses. */
function guardedStartup<T>(
  work: Promise<T>,
  guard: {
    timeoutMs?: number;
    timeoutMessage?: string;
    exit?: Promise<unknown>;
    exitMessage?: string;
  },
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      action();
    };
    if (guard.timeoutMs !== undefined) {
      timer = setTimeout(
        () => finish(() => reject(new Error(guard.timeoutMessage ?? "clangd startup timed out"))),
        guard.timeoutMs,
      );
    }
    if (guard.exit) {
      const exited = () =>
        finish(() => reject(new Error(guard.exitMessage ?? "clangd exited while starting")));
      void guard.exit.then(exited, exited);
    }
    work.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) =>
        finish(() => reject(error instanceof Error ? error : new Error(String(error)))),
    );
  });
}

const PROGRESS_STEP_BYTES = 512 * 1024;

async function readResponseBytes(
  response: Response,
  onProgress?: (loadedBytes: number, totalBytes: number) => void,
): Promise<Uint8Array> {
  const totalBytes = Number(response.headers?.get("content-length") ?? "0") || 0;
  if (!response.body || typeof response.body.getReader !== "function") {
    const bytes = new Uint8Array(await response.arrayBuffer());
    onProgress?.(bytes.byteLength, totalBytes || bytes.byteLength);
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;
  let lastReportedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      chunks.push(value);
      loadedBytes += value.byteLength;
      if (loadedBytes - lastReportedBytes >= PROGRESS_STEP_BYTES) {
        lastReportedBytes = loadedBytes;
        onProgress?.(loadedBytes, totalBytes);
      }
    }
  } finally {
    reader.releaseLock();
  }
  onProgress?.(loadedBytes, totalBytes);
  const out = new Uint8Array(loadedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function ensureInstalled(
  vm: KernelHandle,
  fetchImpl: typeof fetch,
  assetUrl: string,
  onStatus?: (message: string | null) => void,
): Promise<void> {
  const check = await vm.exec("bash", ["-lc", `test -x ${shellQuote(CLANGD_BIN)} && printf ok`]);
  if (check.exitCode === 0 && check.stdout.includes("ok")) return;
  onStatus?.("Downloading clangd…");
  const response = await fetchImpl(assetUrl);
  if (!response.ok) {
    throw new Error(`clangd download failed (${response.status})`);
  }
  const bytes = await readResponseBytes(response, (loadedBytes, totalBytes) => {
    onStatus?.(`Downloading clangd… ${formatDownloadProgress({ loadedBytes, totalBytes })}`);
  });
  onStatus?.("Installing clangd…");
  const unpack = await vm.exec(
    "bash",
    [
      "-lc",
      `set -eu
sudo mkdir -p ${shellQuote(CLANGD_ROOT)}
sudo chown -R user:user ${shellQuote(CLANGD_ROOT)}
tar -xzf - -C ${shellQuote(CLANGD_ROOT)}
test -x ${shellQuote(CLANGD_BIN)}`,
    ],
    { input: bytes, maxBuffer: 1_000_000 },
  );
  if (unpack.exitCode !== 0) {
    throw new Error("Could not unpack clangd");
  }
}

async function findCompiler(
  vm: KernelHandle,
  family: "avr" | "esp32" | null,
): Promise<string | null> {
  const names =
    family === "esp32"
      ? ["xtensa-esp32-elf-g++", "xtensa-esp32s3-elf-g++", "riscv32-esp-elf-g++"]
      : ["avr-g++"];
  const pattern = names.map((name) => `-name ${shellQuote(name)}`).join(" -o ");
  const found = await vm.exec("bash", [
    "-lc",
    `find /opt/toolchains/arduino15/packages -type f \\( ${pattern} \\) | head -n 1`,
  ]);
  const path = found.stdout.trim().split("\n")[0] ?? "";
  return path.startsWith("/") ? path : null;
}

async function guestIncludeDirs(
  access: Pick<CppSourceAccess, "listDir">,
  project: CppProjectContext,
): Promise<string[]> {
  const dirs: string[] = [];
  const add = (dir: string) => {
    const guest =
      dir.startsWith("/opt/") || dir.startsWith("/usr/") ? dir : toGuestPath(workspacePath(dir));
    if (!dirs.includes(guest)) dirs.push(guest);
  };
  for (const dir of project.includeDirs) add(dir);
  for (const root of project.libraryRoots) {
    add(root);
    add(`${root}/src`);
    const entries = await access.listDir(root);
    for (const entry of entries) {
      if (entry.type !== "dir" || entry.name.startsWith(".")) continue;
      add(`${root}/${entry.name}`);
      add(`${root}/${entry.name}/src`);
    }
  }
  return dirs;
}

async function pump(
  stream: ReadableStream<Uint8Array>,
  onStatus?: (message: string | null) => void,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let kept = "";
  let guard = 0;
  while (guard < 100_000) {
    guard += 1;
    const chunk = await reader.read();
    if (chunk.done) return;
    if (!chunk.value) continue;
    kept = `${kept}${decoder.decode(chunk.value, { stream: true })}`.slice(-4000);
    if (kept.includes("error:") || kept.includes("cannot open"))
      onStatus?.(kept.trim().split("\n").at(-1) ?? kept);
  }
}

function toLsp(line: number, column: number): LspPosition {
  return { line: Math.max(0, line - 1), character: Math.max(0, column - 1) };
}

function fromRange(range: LspRange, path: string): ClangdLocation {
  return {
    path,
    line: range.start.line + 1,
    column: range.start.character + 1,
    endLine: range.end.line + 1,
    endColumn: range.end.character + 1,
  };
}

function locationsFrom(result: unknown): ClangdLocation[] {
  const items = Array.isArray(result) ? result : result ? [result] : [];
  const locations: ClangdLocation[] = [];
  for (const item of items) {
    const record = item as {
      uri?: string;
      range?: LspRange;
      targetUri?: string;
      targetSelectionRange?: LspRange;
      targetRange?: LspRange;
    };
    const uri = record.targetUri ?? record.uri;
    const range = record.targetSelectionRange ?? record.targetRange ?? record.range;
    const path = uri ? uriToPath(uri) : null;
    if (!path || !range) continue;
    locations.push(fromRange(range, path));
  }
  return locations;
}

function hoverText(result: unknown): string | null {
  if (!result || typeof result !== "object") return null;
  const contents = (result as { contents?: unknown }).contents;
  const text = markup(contents).trim();
  return text.length > 0 ? text : null;
}

function markup(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(markup).filter(Boolean).join("\n\n");
  if (value && typeof value === "object" && "value" in value && typeof value.value === "string")
    return value.value;
  return "";
}

function toCompletion(item: unknown): ClangdCompletion {
  const record = item as {
    label?: string | { label?: string };
    detail?: string;
    documentation?: unknown;
    insertText?: string;
    insertTextFormat?: number;
    kind?: number;
    textEdit?: { newText?: string };
  };
  const label = typeof record.label === "string" ? record.label : (record.label?.label ?? "");
  return {
    label,
    detail: record.detail ?? "",
    documentation: markup(record.documentation),
    insertText: record.textEdit?.newText || record.insertText || label,
    snippet: record.insertTextFormat === 2,
    kind: record.kind ?? 1,
  };
}

function toDiagnostic(item: unknown): ClangdDiagnostic {
  const record = item as { range?: LspRange; severity?: number; message?: string };
  const range = record.range ?? {
    start: { line: 0, character: 0 },
    end: { line: 0, character: 0 },
  };
  const severity =
    record.severity === 1
      ? "error"
      : record.severity === 2
        ? "warning"
        : record.severity === 4
          ? "hint"
          : "info";
  return {
    path: "",
    startLine: range.start.line + 1,
    startColumn: range.start.character + 1,
    endLine: range.end.line + 1,
    endColumn: range.end.character + 1,
    severity,
    message: record.message ?? "",
  };
}

function flattenSymbols(value: unknown, out: ClangdSymbol[]): void {
  if (!Array.isArray(value) || out.length >= 400) return;
  for (const item of value) {
    if (out.length >= 400) return;
    const record = item as {
      name?: string;
      detail?: string;
      kind?: number;
      range?: LspRange;
      selectionRange?: LspRange;
      children?: unknown;
      location?: { uri?: string; range?: LspRange };
    };
    const range = record.selectionRange ?? record.range ?? record.location?.range;
    if (record.name && range) {
      out.push({
        name: record.name,
        detail: record.detail ?? "",
        kind: record.kind ?? 12,
        line: range.start.line + 1,
        column: range.start.character + 1,
        endLine: range.end.line + 1,
        endColumn: range.end.character + 1,
      });
    }
    if (record.children) flattenSymbols(record.children, out);
  }
}

export function clangdAssetUrl(): string {
  return resolveImageAssetUrl(CLANGD_ASSET_PATH, {
    baseUrl: import.meta.env.VITE_IMAGES_BASE_URL,
    isProd: import.meta.env.PROD,
  });
}
