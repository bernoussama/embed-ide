import type { KernelHandle } from "unkernel/web";
import type * as Monaco from "monaco-editor";
import type {
  CppFileIndex,
  CppLocation,
  CppProjectContext,
  CppSourceAccess,
  CppSymbol,
  CppSymbolKind,
} from "./cpp-index.ts";
import { isClangdEnabled } from "../lsp/clangd-preference.ts";
import { lspLanguageId } from "../lsp/paths.ts";
import { detectLanguageId } from "./languages.ts";

// Monaco uses the cpp language ID for sketches, C++ files, and C files.
function supportsArduino(path: string, projectDir: string | null): boolean {
  const lowerPath = path.toLowerCase();
  return (
    lowerPath.endsWith(".ino") ||
    (projectDir !== null &&
      path.startsWith(projectDir === "/" ? "/" : `${projectDir}/`) &&
      !lowerPath.endsWith(".c"))
  );
}

export interface ArduinoLanguageDeps {
  getArduinoProjectDir: () => string | null;
  getProject: () => CppProjectContext;
  getAccess: () => CppSourceAccess;
  getKernel: () => KernelHandle | null;
  getTargetFamily: () => "avr" | "esp32" | null;
  /** Overrides the persisted clangd opt-in preference (defaults to isClangdEnabled()). */
  isClangdEnabled?: () => boolean;
  onStatus?: (message: string | null) => void;
}

interface SelectionLike {
  startLineNumber?: number;
  startColumn?: number;
  endLineNumber?: number;
  endColumn?: number;
  lineNumber?: number;
  column?: number;
}

export function registerArduinoLanguage(
  monaco: typeof Monaco,
  deps: ArduinoLanguageDeps,
): Monaco.IDisposable[] {
  const { languages } = monaco;

  const loadIndex = async (
    model: Monaco.editor.ITextModel,
    token: Monaco.CancellationToken,
  ): Promise<CppFileIndex | undefined> => {
    if (token.isCancellationRequested || model.isDisposed()) return;
    const project = deps.getProject();
    const access = deps.getAccess();
    const cpp = await import("./cpp-index.ts");
    if (token.isCancellationRequested || model.isDisposed()) return;
    return cpp.indexTranslationUnit(
      {
        readText: (path) => readModelOrFile(monaco, access, path),
        listDir: (path) => access.listDir(path),
      },
      model.uri.path,
      model.getValue(),
      project,
    );
  };

  const completion = languages.registerCompletionItemProvider("cpp", {
    triggerCharacters: [".", ":", ">"],
    async provideCompletionItems(model, position, _context, token) {
      const fromClangd = await clangdCompletions(monaco, deps, languages, model, position);
      if (fromClangd && fromClangd.length > 0) return { suggestions: fromClangd };
      const projectDir = deps.getArduinoProjectDir();
      const indexed = await indexedCompletions(
        languages,
        model,
        position,
        await loadIndex(model, token),
      );
      if (token.isCancellationRequested || model.isDisposed()) return;
      const core = supportsArduino(model.uri.path, projectDir)
        ? (await import("./arduino-language.ts")).getArduinoCompletions(languages, model, position)
        : undefined;
      const suggestions = mergeSuggestions(indexed, core?.suggestions ?? []);
      if (suggestions.length === 0) return;
      return { suggestions };
    },
  });

  const hover = languages.registerHoverProvider("cpp", {
    async provideHover(model, position, token) {
      const fromClangd = await clangdHover(monaco, deps, model, position);
      if (fromClangd) return fromClangd;
      const index = await loadIndex(model, token);
      if (!index || token.isCancellationRequested || model.isDisposed()) return;
      const cpp = await import("./cpp-index.ts");
      const symbol = symbolUnderCursor(cpp, index, model, position);
      if (symbol) {
        const word = model.getWordAtPosition(position);
        return {
          range: word ? wordRange(position.lineNumber, word) : undefined,
          contents: [
            { value: `\`\`\`cpp\n${cpp.displaySignature(symbol)}\n\`\`\`` },
            {
              value: [symbol.documentation, `\`${symbol.location.path}\``]
                .filter(Boolean)
                .join("\n\n"),
            },
          ],
        };
      }
      if (!supportsArduino(model.uri.path, deps.getArduinoProjectDir())) return;
      return (await import("./arduino-language.ts")).getArduinoHover(model, position);
    },
  });

  const definition = languages.registerDefinitionProvider("cpp", {
    provideDefinition: (model, position, token) =>
      definitionAt(monaco, deps, model, position, token),
  });
  const declaration = languages.registerDeclarationProvider("cpp", {
    provideDeclaration: (model, position, token) =>
      definitionAt(monaco, deps, model, position, token),
  });

  const references = languages.registerReferenceProvider("cpp", {
    async provideReferences(model, position, context, token) {
      const fromClangd = await clangdReferences(monaco, deps, model, position);
      if (fromClangd) return fromClangd;
      const index = await loadIndex(model, token);
      if (!index || token.isCancellationRequested || model.isDisposed()) return;
      const word = model.getWordAtPosition(position);
      if (!word) return;
      const cpp = await import("./cpp-index.ts");
      const symbol = symbolUnderCursor(cpp, index, model, position);
      let locations = cpp.referenceLocations(index, word.word);
      if (!context.includeDeclaration && symbol) {
        locations = locations.filter((location) => !sameSpot(location, symbol.location));
      }
      const paths = [...new Set(locations.map((location) => location.path))].slice(0, 20);
      for (const path of paths) {
        if (token.isCancellationRequested) return;
        await ensureModel(monaco, deps.getAccess(), path);
      }
      return locations.map((location) => ({
        uri: workspaceUri(monaco, location.path),
        range: toRange(location),
      }));
    },
  });

  const signature = languages.registerSignatureHelpProvider("cpp", {
    signatureHelpTriggerCharacters: ["(", ","],
    signatureHelpRetriggerCharacters: [","],
    async provideSignatureHelp(model, position, token) {
      const fromClangd = await clangdSignature(monaco, deps, model, position);
      if (fromClangd) return fromClangd;
      const index = await loadIndex(model, token);
      if (!index || token.isCancellationRequested || model.isDisposed()) return;
      const cpp = await import("./cpp-index.ts");
      const found = cpp.signatureAt(
        index,
        model.uri.path,
        model.getLineContent(position.lineNumber),
        position.column,
      );
      if (!found) return;
      return {
        value: {
          signatures: [
            {
              label: cpp.displaySignature(found.symbol),
              documentation: found.symbol.documentation,
              parameters: found.symbol.parameters.map((parameter) => ({ label: parameter })),
            },
          ],
          activeSignature: 0,
          activeParameter: found.activeParameter,
        },
        dispose() {},
      };
    },
  });

  const rename = languages.registerRenameProvider("cpp", {
    async provideRenameEdits(model, position, newName, token) {
      if (token.isCancellationRequested || model.isDisposed()) return;
      const session = await readyClangd(monaco, deps);
      if (!session) return;
      const edits = await session.rename(
        model.uri.path,
        lspLanguageId(model.uri.path),
        model.getValue(),
        position.lineNumber,
        position.column,
        newName,
      );
      const changes: Monaco.languages.IWorkspaceTextEdit[] = [];
      for (const edit of edits) {
        if (!(await ensureModel(monaco, deps.getAccess(), edit.path))) continue;
        const target = monaco.editor.getModel(workspaceUri(monaco, edit.path));
        if (!target) continue;
        changes.push({
          resource: target.uri,
          versionId: target.getVersionId(),
          textEdit: {
            range: {
              startLineNumber: edit.line,
              startColumn: edit.column,
              endLineNumber: edit.endLine,
              endColumn: edit.endColumn,
            },
            text: edit.newText,
          },
        });
      }
      if (changes.length === 0) return;
      return { edits: changes };
    },
  });

  const documentSymbols = languages.registerDocumentSymbolProvider("cpp", {
    async provideDocumentSymbols(model, token) {
      const fromClangd = await clangdSymbols(monaco, deps, languages, model);
      if (fromClangd) return fromClangd;
      const index = await loadIndex(model, token);
      if (!index || token.isCancellationRequested || model.isDisposed()) return;
      const cpp = await import("./cpp-index.ts");
      return cpp.symbolsInFile(index, model.uri.path).map((symbol) => ({
        name: symbol.name,
        detail: cpp.displaySignature(symbol),
        kind: symbolKind(languages, symbol.kind),
        tags: [],
        range: toRange(symbol.location),
        selectionRange: toRange(symbol.location),
      }));
    },
  });

  const opener = monaco.editor.registerEditorOpener({
    async openCodeEditor(source, resource, selectionOrPosition) {
      if (resource.scheme !== "inmemory" || resource.authority !== "workspace") return false;
      const access = deps.getAccess();
      const ready = await ensureModel(monaco, access, resource.path);
      if (!ready) return false;
      await access.openFile(resource.path);
      const model = monaco.editor.getModel(resource);
      if (!model || source.getModel()?.isDisposed()) return false;
      if (source.getModel() !== model) source.setModel(model);
      reveal(source, selectionOrPosition as SelectionLike | undefined);
      return true;
    },
  });

  return [
    completion,
    hover,
    definition,
    declaration,
    references,
    signature,
    documentSymbols,
    rename,
    opener,
  ];
}

async function definitionAt(
  monaco: typeof Monaco,
  deps: ArduinoLanguageDeps,
  model: Monaco.editor.ITextModel,
  position: Monaco.Position,
  token: Monaco.CancellationToken,
): Promise<Monaco.languages.Location | undefined> {
  if (token.isCancellationRequested || model.isDisposed()) return;
  const fromClangd = await clangdDefinition(monaco, deps, model, position);
  if (fromClangd) return fromClangd;
  const cpp = await import("./cpp-index.ts");
  const index = await cpp.indexTranslationUnit(
    {
      readText: (path) => readModelOrFile(monaco, deps.getAccess(), path),
      listDir: (path) => deps.getAccess().listDir(path),
    },
    model.uri.path,
    model.getValue(),
    deps.getProject(),
  );
  if (token.isCancellationRequested || model.isDisposed()) return;
  const symbol = symbolUnderCursor(cpp, index, model, position);
  if (!symbol) return;
  await ensureModel(monaco, deps.getAccess(), symbol.location.path);
  return { uri: workspaceUri(monaco, symbol.location.path), range: toRange(symbol.location) };
}

function symbolUnderCursor(
  cpp: typeof import("./cpp-index.ts"),
  index: CppFileIndex,
  model: Monaco.editor.ITextModel,
  position: Monaco.Position,
): CppSymbol | undefined {
  const word = model.getWordAtPosition(position);
  if (!word) return;
  const line = model.getLineContent(position.lineNumber);
  const owner = cpp.ownerBefore(index, model.uri.path, line.slice(0, word.startColumn - 1));
  const call = line
    .slice(word.endColumn - 1)
    .trimStart()
    .startsWith("(");
  return cpp.symbolAt(index, model.uri.path, word.word, { owner, call });
}

async function indexedCompletions(
  languages: typeof Monaco.languages,
  model: Monaco.editor.ITextModel,
  position: Monaco.Position,
  index: CppFileIndex | undefined,
): Promise<Monaco.languages.CompletionItem[]> {
  if (!index) return [];
  const cpp = await import("./cpp-index.ts");
  const word = model.getWordUntilPosition(position);
  const line = model.getLineContent(position.lineNumber);
  const owner = cpp.ownerBefore(index, model.uri.path, line.slice(0, word.startColumn - 1));
  const endColumn = model.getWordAtPosition(position)?.endColumn ?? position.column;
  const hasArguments = line
    .slice(endColumn - 1)
    .trimStart()
    .startsWith("(");
  const range = {
    startLineNumber: position.lineNumber,
    endLineNumber: position.lineNumber,
    startColumn: word.startColumn,
    endColumn,
  };
  return cpp.completionSymbols(index, model.uri.path, owner).map((symbol) => ({
    label: symbol.name,
    kind: completionKind(languages, symbol.kind),
    detail: cpp.displaySignature(symbol),
    documentation: symbol.documentation,
    insertText: snippetFor(symbol, hasArguments),
    insertTextRules: languages.CompletionItemInsertTextRule.InsertAsSnippet,
    range,
  }));
}

function mergeSuggestions(
  indexed: readonly Monaco.languages.CompletionItem[],
  core: readonly Monaco.languages.CompletionItem[],
): Monaco.languages.CompletionItem[] {
  const seen = new Set(indexed.map((item) => item.label));
  const merged = [...indexed];
  for (const item of core) {
    if (seen.has(item.label)) continue;
    seen.add(item.label);
    merged.push(item);
  }
  return merged;
}

function snippetFor(symbol: CppSymbol, hasArguments: boolean): string {
  const callable =
    symbol.kind === "function" ||
    symbol.kind === "method" ||
    symbol.kind === "constructor" ||
    (symbol.kind === "macro" && symbol.parameters.length > 0);
  if (!callable || hasArguments) return symbol.name;
  const args = symbol.parameters.map(
    (parameter, index) => `\${${index + 1}:${escapeSnippet(parameter)}}`,
  );
  return args.length > 0 ? `${symbol.name}(${args.join(", ")})$0` : `${symbol.name}()$0`;
}

function escapeSnippet(value: string): string {
  return value.replace(/[$}\\]/g, "\\$&");
}

function workspaceUri(monaco: typeof Monaco, path: string): Monaco.Uri {
  return monaco.Uri.from({ scheme: "inmemory", authority: "workspace", path });
}

async function readModelOrFile(
  monaco: typeof Monaco,
  access: CppSourceAccess,
  path: string,
): Promise<string | null> {
  const model = monaco.editor.getModel(workspaceUri(monaco, path));
  if (model && !model.isDisposed()) return model.getValue();
  try {
    return await access.readText(path);
  } catch {
    return null;
  }
}

async function ensureModel(
  monaco: typeof Monaco,
  access: CppSourceAccess,
  path: string,
): Promise<boolean> {
  const uri = workspaceUri(monaco, path);
  if (monaco.editor.getModel(uri)) return true;
  const text = await readModelOrFile(monaco, access, path);
  if (text == null) return false;
  if (!monaco.editor.getModel(uri)) {
    monaco.editor.createModel(text, detectLanguageId(path), uri);
  }
  return true;
}

function toRange(location: CppLocation): Monaco.IRange {
  return {
    startLineNumber: location.line,
    startColumn: location.startColumn,
    endLineNumber: location.endLine,
    endColumn: location.endColumn,
  };
}

function wordRange(
  lineNumber: number,
  word: { startColumn: number; endColumn: number },
): Monaco.IRange {
  return {
    startLineNumber: lineNumber,
    endLineNumber: lineNumber,
    startColumn: word.startColumn,
    endColumn: word.endColumn,
  };
}

function sameSpot(left: CppLocation, right: CppLocation): boolean {
  return (
    left.path === right.path && left.line === right.line && left.startColumn === right.startColumn
  );
}

function reveal(source: Monaco.editor.ICodeEditor, selection: SelectionLike | undefined): void {
  if (!selection) return;
  if (
    typeof selection.startLineNumber === "number" &&
    typeof selection.endLineNumber === "number"
  ) {
    const range = {
      startLineNumber: selection.startLineNumber,
      startColumn: selection.startColumn ?? 1,
      endLineNumber: selection.endLineNumber,
      endColumn: selection.endColumn ?? selection.startColumn ?? 1,
    };
    source.setSelection(range);
    source.revealRangeInCenter(range);
    return;
  }
  if (typeof selection.lineNumber === "number") {
    const position = { lineNumber: selection.lineNumber, column: selection.column ?? 1 };
    source.setPosition(position);
    source.revealPositionInCenter(position);
  }
}

function completionKind(
  languages: typeof Monaco.languages,
  kind: CppSymbolKind,
): Monaco.languages.CompletionItemKind {
  switch (kind) {
    case "function":
    case "method":
      return languages.CompletionItemKind.Function;
    case "constructor":
      return languages.CompletionItemKind.Constructor;
    case "class":
    case "struct":
    case "type":
      return languages.CompletionItemKind.Class;
    case "enum":
      return languages.CompletionItemKind.Enum;
    case "macro":
      return languages.CompletionItemKind.Constant;
    case "variable":
      return languages.CompletionItemKind.Variable;
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

function symbolKind(
  languages: typeof Monaco.languages,
  kind: CppSymbolKind,
): Monaco.languages.SymbolKind {
  switch (kind) {
    case "function":
      return languages.SymbolKind.Function;
    case "method":
      return languages.SymbolKind.Method;
    case "constructor":
      return languages.SymbolKind.Constructor;
    case "class":
      return languages.SymbolKind.Class;
    case "struct":
      return languages.SymbolKind.Struct;
    case "type":
      return languages.SymbolKind.Class;
    case "enum":
      return languages.SymbolKind.Enum;
    case "macro":
      return languages.SymbolKind.Constant;
    case "variable":
      return languages.SymbolKind.Variable;
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

async function readyClangd(
  monaco: typeof Monaco,
  deps: ArduinoLanguageDeps,
): Promise<import("../lsp/clangd-session.ts").ClangdSession | null> {
  const enabled = deps.isClangdEnabled ? deps.isClangdEnabled() : isClangdEnabled();
  if (!enabled) return null;
  const vm = deps.getKernel();
  if (!vm) return null;
  const mod = await import("../lsp/clangd-session.ts");
  const already = mod.peekClangd(vm);
  if (already) return already;
  void mod.acquireClangd(vm, {
    project: deps.getProject(),
    access: deps.getAccess(),
    targetFamily: deps.getTargetFamily(),
    assetUrl: mod.clangdAssetUrl(),
    onStatus: (message) => deps.onStatus?.(message),
    onDiagnostics: (path, items) => {
      const model = monaco.editor.getModel(workspaceUri(monaco, path));
      if (!model) return;
      monaco.editor.setModelMarkers(
        model,
        "clangd",
        items.map((item) => ({
          severity: markerSeverity(monaco, item.severity),
          message: item.message,
          startLineNumber: item.startLine,
          startColumn: item.startColumn,
          endLineNumber: item.endLine,
          endColumn: item.endColumn,
        })),
      );
    },
  });
  return null;
}

function markerSeverity(
  monaco: typeof Monaco,
  severity: "error" | "warning" | "info" | "hint",
): Monaco.MarkerSeverity {
  switch (severity) {
    case "error":
      return monaco.MarkerSeverity.Error;
    case "warning":
      return monaco.MarkerSeverity.Warning;
    case "info":
      return monaco.MarkerSeverity.Info;
    case "hint":
      return monaco.MarkerSeverity.Hint;
    default: {
      const unreachable: never = severity;
      return unreachable;
    }
  }
}

async function clangdHover(
  monaco: typeof Monaco,
  deps: ArduinoLanguageDeps,
  model: Monaco.editor.ITextModel,
  position: Monaco.Position,
): Promise<Monaco.languages.Hover | undefined> {
  const session = await readyClangd(monaco, deps);
  if (!session) return;
  const text = await session.hover(
    model.uri.path,
    lspLanguageId(model.uri.path),
    model.getValue(),
    position.lineNumber,
    position.column,
  );
  if (!text) return;
  const word = model.getWordAtPosition(position);
  return {
    contents: [{ value: text }],
    range: word ? wordRange(position.lineNumber, word) : undefined,
  };
}

async function clangdCompletions(
  monaco: typeof Monaco,
  deps: ArduinoLanguageDeps,
  languages: typeof Monaco.languages,
  model: Monaco.editor.ITextModel,
  position: Monaco.Position,
): Promise<Monaco.languages.CompletionItem[] | undefined> {
  const session = await readyClangd(monaco, deps);
  if (!session) return;
  const items = await session.completion(
    model.uri.path,
    lspLanguageId(model.uri.path),
    model.getValue(),
    position.lineNumber,
    position.column,
  );
  return items.map((item) => ({
    label: item.label,
    kind: completionKindFromLsp(languages, item.kind),
    detail: item.detail,
    documentation: item.documentation,
    insertText: item.insertText,
    insertTextRules: item.snippet
      ? languages.CompletionItemInsertTextRule.InsertAsSnippet
      : undefined,
    range: wordRange(position.lineNumber, model.getWordUntilPosition(position)),
  }));
}

async function clangdDefinition(
  monaco: typeof Monaco,
  deps: ArduinoLanguageDeps,
  model: Monaco.editor.ITextModel,
  position: Monaco.Position,
): Promise<Monaco.languages.Location | undefined> {
  const session = await readyClangd(monaco, deps);
  if (!session) return;
  const hit = await session.definition(
    model.uri.path,
    lspLanguageId(model.uri.path),
    model.getValue(),
    position.lineNumber,
    position.column,
  );
  if (!hit || !(await ensureModel(monaco, deps.getAccess(), hit.path))) return;
  return { uri: workspaceUri(monaco, hit.path), range: locationRange(hit) };
}

async function clangdReferences(
  monaco: typeof Monaco,
  deps: ArduinoLanguageDeps,
  model: Monaco.editor.ITextModel,
  position: Monaco.Position,
): Promise<Monaco.languages.Location[] | undefined> {
  const session = await readyClangd(monaco, deps);
  if (!session) return;
  const hits = await session.references(
    model.uri.path,
    lspLanguageId(model.uri.path),
    model.getValue(),
    position.lineNumber,
    position.column,
  );
  if (hits.length === 0) return;
  const locations: Monaco.languages.Location[] = [];
  for (const hit of hits.slice(0, 40)) {
    if (!(await ensureModel(monaco, deps.getAccess(), hit.path))) continue;
    locations.push({ uri: workspaceUri(monaco, hit.path), range: locationRange(hit) });
  }
  return locations;
}

async function clangdSignature(
  monaco: typeof Monaco,
  deps: ArduinoLanguageDeps,
  model: Monaco.editor.ITextModel,
  position: Monaco.Position,
): Promise<Monaco.languages.SignatureHelpResult | undefined> {
  const session = await readyClangd(monaco, deps);
  if (!session) return;
  const help = await session.signatureHelp(
    model.uri.path,
    lspLanguageId(model.uri.path),
    model.getValue(),
    position.lineNumber,
    position.column,
  );
  if (!help) return;
  return {
    value: {
      signatures: [
        {
          label: help.label,
          documentation: help.documentation,
          parameters: help.parameters.map((parameter) => ({ label: parameter })),
        },
      ],
      activeSignature: 0,
      activeParameter: help.activeParameter,
    },
    dispose() {},
  };
}

async function clangdSymbols(
  monaco: typeof Monaco,
  deps: ArduinoLanguageDeps,
  languages: typeof Monaco.languages,
  model: Monaco.editor.ITextModel,
): Promise<Monaco.languages.DocumentSymbol[] | undefined> {
  const session = await readyClangd(monaco, deps);
  if (!session) return;
  const symbols = await session.documentSymbols(
    model.uri.path,
    lspLanguageId(model.uri.path),
    model.getValue(),
  );
  if (symbols.length === 0) return;
  return symbols.map((symbol) => ({
    name: symbol.name,
    detail: symbol.detail,
    kind: symbolKindFromLsp(languages, symbol.kind),
    tags: [],
    range: locationRange(symbol),
    selectionRange: locationRange(symbol),
  }));
}

function locationRange(hit: {
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}): Monaco.IRange {
  return {
    startLineNumber: hit.line,
    startColumn: hit.column,
    endLineNumber: hit.endLine,
    endColumn: hit.endColumn,
  };
}

function completionKindFromLsp(
  languages: typeof Monaco.languages,
  kind: number,
): Monaco.languages.CompletionItemKind {
  switch (kind) {
    case 2:
      return languages.CompletionItemKind.Method;
    case 3:
      return languages.CompletionItemKind.Function;
    case 4:
      return languages.CompletionItemKind.Constructor;
    case 5:
      return languages.CompletionItemKind.Field;
    case 6:
      return languages.CompletionItemKind.Variable;
    case 7:
    case 8:
    case 22:
    case 25:
      return languages.CompletionItemKind.Class;
    case 13:
    case 20:
      return languages.CompletionItemKind.Enum;
    case 21:
      return languages.CompletionItemKind.Constant;
    default:
      return languages.CompletionItemKind.Text;
  }
}

function symbolKindFromLsp(
  languages: typeof Monaco.languages,
  kind: number,
): Monaco.languages.SymbolKind {
  switch (kind) {
    case 5:
      return languages.SymbolKind.Class;
    case 6:
      return languages.SymbolKind.Method;
    case 9:
      return languages.SymbolKind.Constructor;
    case 10:
      return languages.SymbolKind.Enum;
    case 12:
      return languages.SymbolKind.Function;
    case 13:
      return languages.SymbolKind.Variable;
    case 14:
      return languages.SymbolKind.Constant;
    case 23:
      return languages.SymbolKind.Struct;
    default:
      return languages.SymbolKind.Variable;
  }
}
