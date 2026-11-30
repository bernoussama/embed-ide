import "monaco-editor/features/codicon/register.js";
import "monaco-editor/features/find/register.js";
import "monaco-editor/editor/browser/coreCommands.js";
import "monaco-editor/editor/browser/widget/codeEditor/codeEditorWidget.js";
import "monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching.js";
import "monaco-editor/editor/contrib/clipboard/browser/clipboard.js";
import "monaco-editor/editor/contrib/comment/browser/comment.js";
import "monaco-editor/editor/contrib/contextmenu/browser/contextmenu.js";
import "monaco-editor/editor/contrib/cursorUndo/browser/cursorUndo.js";
import "monaco-editor/editor/contrib/folding/browser/folding.js";
import "monaco-editor/editor/contrib/indentation/browser/indentation.js";
import "monaco-editor/editor/contrib/lineSelection/browser/lineSelection.js";
import "monaco-editor/editor/contrib/linesOperations/browser/linesOperations.js";
import "monaco-editor/editor/contrib/multicursor/browser/multicursor.js";
import "monaco-editor/editor/contrib/smartSelect/browser/smartSelect.js";
import "monaco-editor/editor/contrib/suggest/browser/suggestController.js";
import "monaco-editor/editor/contrib/wordHighlighter/browser/wordHighlighter.js";
import "monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js";
import "monaco-editor/editor/standalone/browser/quickAccess/standaloneCommandsQuickAccess.js";
import "monaco-editor/editor/standalone/browser/quickAccess/standaloneGotoLineQuickAccess.js";
import "monaco-editor/languages/definitions/cpp/register.js";
import "monaco-editor/languages/definitions/yaml/register.js";
import "monaco-editor/languages/definitions/markdown/register.js";
import "monaco-editor/languages/definitions/shell/register.js";
import "monaco-editor/languages/definitions/ini/register.js";
import "monaco-editor/languages/features/json/register.js";

import * as monaco from "monaco-editor/editor/editor.api.js";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import { useEffect, useRef } from "react";
import type { EditorTab } from "./MonacoEditorPane.tsx";

let monacoEnvInitialized = false;
let themeRegistered = false;

function ensureMonacoEnvironment(): void {
  if (typeof self === "undefined") return;
  if (!monacoEnvInitialized) {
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
  if (!themeRegistered) {
    themeRegistered = true;
    monaco.editor.defineTheme("embed-dark-modern", {
      base: "vs-dark",
      inherit: true,
      rules: [],
      colors: {
        "editor.background": "#1f1f1f",
        "editorGutter.background": "#1f1f1f",
        "editorLineNumber.foreground": "#6e7681",
        "editorLineNumber.activeForeground": "#cccccc",
        "editor.lineHighlightBackground": "#262626",
        "editor.selectionBackground": "#264f78",
        "editorWidget.background": "#202020",
        "editorWidget.border": "#2b2b2b",
      },
    });
  }
}

export function detectLanguageLabel(filePath: string | null): string {
  if (!filePath) return "Plain Text";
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
    return "C++";
  }
  if (lower.endsWith(".json")) return "JSON";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "YAML";
  if (lower.endsWith(".md")) return "Markdown";
  if (lower.endsWith(".sh")) return "Shell";
  if (lower.endsWith(".ini")) return "INI";
  return "Plain Text";
}

function detectLanguageId(filePath: string): string {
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
  if (lower.endsWith(".ini")) return "ini";
  return "plaintext";
}

interface MonacoCanvasProps {
  tabs: readonly EditorTab[];
  activePath: string | null;
  hasActiveTab: boolean;
  onChangeContent: (path: string, value: string) => void;
  onSaveFile: (path: string) => void;
  onCursorChange?: (pos: { line: number; column: number }) => void;
}

export default function MonacoCanvas({
  tabs,
  activePath,
  hasActiveTab,
  onChangeContent,
  onSaveFile,
  onCursorChange,
}: MonacoCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const modelsRef = useRef<Map<string, monaco.editor.ITextModel>>(new Map());
  const suppressingChangeRef = useRef(false);
  const activePathRef = useRef<string | null>(activePath);
  const callbacksRef = useRef({ onChangeContent, onSaveFile, onCursorChange });

  activePathRef.current = activePath;
  callbacksRef.current = { onChangeContent, onSaveFile, onCursorChange };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    ensureMonacoEnvironment();

    const editor = monaco.editor.create(el, {
      theme: "embed-dark-modern",
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      lineHeight: 20,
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

    const contentDisp = editor.onDidChangeModelContent(() => {
      if (suppressingChangeRef.current) return;
      const model = editor.getModel();
      const path = activePathRef.current;
      if (model && path) {
        callbacksRef.current.onChangeContent(path, model.getValue());
      }
    });

    const cursorDisp = editor.onDidChangeCursorPosition((event) => {
      callbacksRef.current.onCursorChange?.({
        line: event.position.lineNumber,
        column: event.position.column,
      });
    });

    return () => {
      contentDisp.dispose();
      cursorDisp.dispose();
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
        model =
          monaco.editor.getModel(uri) ??
          monaco.editor.createModel(tab.content, detectLanguageId(tab.path), uri);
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

  return <div ref={containerRef} className={`h-full w-full ${hasActiveTab ? "" : "hidden"}`} />;
}
