import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import { useEffect, useRef } from "react";

let monacoEnvInitialized = false;

function ensureMonacoEnvironment(): void {
  if (monacoEnvInitialized || typeof self === "undefined") return;
  monacoEnvInitialized = true;
  (self as unknown as { MonacoEnvironment?: monaco.Environment }).MonacoEnvironment = {
    getWorker(_workerId: string, label: string) {
      if (label === "json") {
        return new JsonWorker();
      }
      return new EditorWorker();
    },
  };
}

function detectLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (
    lower.endsWith(".ino") ||
    lower.endsWith(".cpp") ||
    lower.endsWith(".cc") ||
    lower.endsWith(".cxx") ||
    lower.endsWith(".c") ||
    lower.endsWith(".h") ||
    lower.endsWith(".hpp")
  ) {
    return "cpp";
  }
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "yaml";
  if (lower.endsWith(".md")) return "markdown";
  if (lower.endsWith(".sh")) return "shell";
  return "plaintext";
}

export interface EditorTab {
  path: string;
  name: string;
  content: string;
  savedContent: string;
  externalConflict: boolean;
}

interface MonacoEditorPaneProps {
  tabs: readonly EditorTab[];
  activePath: string | null;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onChangeContent: (path: string, value: string) => void;
  onSaveFile: (path: string) => void;
  onResolveConflict: (path: string, action: "reload" | "keep") => void;
}

export function MonacoEditorPane({
  tabs,
  activePath,
  onSelectTab,
  onCloseTab,
  onChangeContent,
  onSaveFile,
  onResolveConflict,
}: MonacoEditorPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const modelsRef = useRef<Map<string, monaco.editor.ITextModel>>(new Map());
  const suppressingChangeRef = useRef(false);
  const activePathRef = useRef<string | null>(activePath);
  const callbacksRef = useRef({ onChangeContent, onSaveFile });

  activePathRef.current = activePath;
  callbacksRef.current = { onChangeContent, onSaveFile };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    ensureMonacoEnvironment();

    const editor = monaco.editor.create(el, {
      theme: "vs-dark",
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
      tabSize: 2,
      scrollBeyondLastLine: false,
      padding: { top: 10 },
    });

    editorRef.current = editor;

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      const path = activePathRef.current;
      if (path) {
        callbacksRef.current.onSaveFile(path);
      }
    });

    const disposable = editor.onDidChangeModelContent(() => {
      if (suppressingChangeRef.current) return;
      const model = editor.getModel();
      const path = activePathRef.current;
      if (model && path) {
        callbacksRef.current.onChangeContent(path, model.getValue());
      }
    });

    return () => {
      disposable.dispose();
      editor.dispose();
      editorRef.current = null;
      for (const model of modelsRef.current.values()) {
        model.dispose();
      }
      modelsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const models = modelsRef.current;
    const openPaths = new Set(tabs.map((t) => t.path));
    for (const [path, model] of models.entries()) {
      if (!openPaths.has(path)) {
        model.dispose();
        models.delete(path);
      }
    }

    for (const tab of tabs) {
      let model = models.get(tab.path);
      if (!model) {
        const uri = monaco.Uri.parse(`inmemory://workspace${tab.path}`);
        model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(tab.content, detectLanguage(tab.path), uri);
        models.set(tab.path, model);
      } else if (model.getValue() !== tab.content) {
        suppressingChangeRef.current = true;
        model.setValue(tab.content);
        suppressingChangeRef.current = false;
      }
    }

    const editor = editorRef.current;
    if (!editor) return;
    if (activePath) {
      const targetModel = models.get(activePath) ?? null;
      if (editor.getModel() !== targetModel) {
        editor.setModel(targetModel);
      }
    } else {
      editor.setModel(null);
    }
  }, [tabs, activePath]);

  const activeTab = tabs.find((t) => t.path === activePath) ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-zinc-950">
      <div className="flex h-9 items-center gap-0.5 overflow-x-auto border-b border-zinc-800 bg-zinc-900/70 px-2">
        {tabs.length === 0 ? (
          <span className="px-2 text-xs text-zinc-500">Select a file from the explorer</span>
        ) : (
          tabs.map((tab) => {
            const isActive = tab.path === activePath;
            const isDirty = tab.content !== tab.savedContent;
            return (
              <div
                key={tab.path}
                className={`group flex h-7 shrink-0 items-center gap-1.5 rounded px-2.5 text-xs transition ${
                  isActive
                    ? "bg-zinc-800 text-zinc-100"
                    : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectTab(tab.path)}
                  className="flex items-center gap-1.5"
                >
                  <span>{tab.name}</span>
                  {isDirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" title="Unsaved edits" />}
                </button>
                <button
                  type="button"
                  onClick={() => onCloseTab(tab.path)}
                  className="rounded px-0.5 text-zinc-500 hover:bg-zinc-700 hover:text-zinc-200"
                  aria-label={`Close ${tab.name}`}
                >
                  ×
                </button>
              </div>
            );
          })
        )}

        {activeTab && activeTab.content !== activeTab.savedContent && (
          <button
            type="button"
            onClick={() => onSaveFile(activeTab.path)}
            className="ml-auto shrink-0 rounded bg-emerald-600/20 px-2 py-0.5 text-xs font-medium text-emerald-300 hover:bg-emerald-600/30"
          >
            Save (Ctrl/⌘S)
          </button>
        )}
      </div>

      {activeTab?.externalConflict && (
        <div className="flex items-center justify-between border-b border-amber-500/30 bg-amber-950/50 px-3 py-1.5 text-xs text-amber-200">
          <span>
            <strong>{activeTab.path}</strong> changed on disk while you have unsaved edits.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onResolveConflict(activeTab.path, "reload")}
              className="rounded bg-amber-500/20 px-2 py-0.5 font-medium text-amber-100 hover:bg-amber-500/30"
            >
              Reload from disk
            </button>
            <button
              type="button"
              onClick={() => onResolveConflict(activeTab.path, "keep")}
              className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-200 hover:bg-zinc-700"
            >
              Keep mine
            </button>
          </div>
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        <div ref={containerRef} className={`h-full w-full ${activeTab ? "" : "hidden"}`} />
        {!activeTab && (
          <div className="flex h-full items-center justify-center text-sm text-zinc-500">
            Open a file in the explorer to begin editing firmware.
          </div>
        )}
      </div>
    </div>
  );
}
