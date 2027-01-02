import { describe, expect, it, vi } from "vite-plus/test";
import type { KernelHandle } from "unkernel/web";
import type * as Monaco from "monaco-editor";
import { registerArduinoLanguage } from "./arduino-providers.ts";

describe("registerArduinoLanguage clangd gating", () => {
  it("never triggers clangd download or VM exec on hover/completion when clangd is disabled", async () => {
    let hoverProvider: Monaco.languages.HoverProvider | undefined;
    let completionProvider: Monaco.languages.CompletionItemProvider | undefined;

    const monacoStub = {
      languages: {
        CompletionItemKind: {
          Function: 1,
          Constructor: 2,
          Class: 3,
          Enum: 4,
          Constant: 5,
          Variable: 6,
        },
        SymbolKind: {
          Function: 1,
          Method: 2,
          Constructor: 3,
          Class: 4,
          Struct: 5,
          Enum: 6,
          Constant: 7,
          Variable: 8,
        },
        CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
        registerCompletionItemProvider: vi.fn((_lang, provider) => {
          completionProvider = provider;
          return { dispose() {} };
        }),
        registerHoverProvider: vi.fn((_lang, provider) => {
          hoverProvider = provider;
          return { dispose() {} };
        }),
        registerDefinitionProvider: vi.fn(() => ({ dispose() {} })),
        registerDeclarationProvider: vi.fn(() => ({ dispose() {} })),
        registerReferenceProvider: vi.fn(() => ({ dispose() {} })),
        registerSignatureHelpProvider: vi.fn(() => ({ dispose() {} })),
        registerRenameProvider: vi.fn(() => ({ dispose() {} })),
        registerDocumentSymbolProvider: vi.fn(() => ({ dispose() {} })),
      },
      editor: {
        registerEditorOpener: vi.fn(() => ({ dispose() {} })),
        getModel: vi.fn(() => null),
        createModel: vi.fn(),
        setModelMarkers: vi.fn(),
      },
      Uri: {
        from: (parts: { path: string }) => ({ path: parts.path }),
      },
    } as unknown as typeof Monaco;

    const execSpy = vi.fn();
    const spawnSpy = vi.fn();
    const vmStub = { exec: execSpy, spawn: spawnSpy } as unknown as KernelHandle;
    const statusSpy = vi.fn();

    registerArduinoLanguage(monacoStub, {
      getArduinoProjectDir: () => "/blink",
      getProject: () => ({ cacheKey: "k", includeDirs: ["/blink"], libraryRoots: [] }),
      getAccess: () => ({
        readText: async () => null,
        listDir: async () => [],
        openFile: async () => {},
      }),
      getKernel: () => vmStub,
      getTargetFamily: () => "avr",
      isClangdEnabled: () => false,
      onStatus: statusSpy,
    });

    const source = "void setup() { pinMode(13, OUTPUT); }\n";
    const model = {
      uri: { path: "/blink/blink.ino" },
      isDisposed: () => false,
      getValue: () => source,
      getLineContent: () => source.trimEnd(),
      getWordAtPosition: () => ({ word: "pinMode", startColumn: 16, endColumn: 23 }),
      getWordUntilPosition: () => ({ word: "pin", startColumn: 16, endColumn: 19 }),
    } as unknown as Monaco.editor.ITextModel;
    const position = { lineNumber: 1, column: 18 } as Monaco.Position;
    const token = { isCancellationRequested: false } as Monaco.CancellationToken;

    const hover = await hoverProvider?.provideHover(model, position, token);
    const completion = await completionProvider?.provideCompletionItems(
      model,
      position,
      {} as Monaco.languages.CompletionContext,
      token,
    );

    expect(hover).toBeTruthy();
    expect(completion?.suggestions.length).toBeGreaterThan(0);
    expect(execSpy).not.toHaveBeenCalled();
    expect(spawnSpy).not.toHaveBeenCalled();
    expect(statusSpy).not.toHaveBeenCalled();
  });
});
