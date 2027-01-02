import "monaco-editor/features/codicon/register.js";
import "monaco-editor/features/find/register.js";
import "monaco-editor/features/hover/register.js";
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
import "monaco-editor/editor/contrib/documentSymbols/browser/documentSymbols.js";
import "monaco-editor/editor/contrib/gotoSymbol/browser/goToCommands.js";
import "monaco-editor/editor/contrib/gotoSymbol/browser/link/goToDefinitionAtPosition.js";
import "monaco-editor/editor/contrib/parameterHints/browser/parameterHints.js";
import "monaco-editor/editor/contrib/suggest/browser/suggestController.js";
import "monaco-editor/editor/contrib/wordHighlighter/browser/wordHighlighter.js";
import "monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js";
import "monaco-editor/editor/standalone/browser/quickAccess/standaloneCommandsQuickAccess.js";
import "monaco-editor/editor/standalone/browser/quickAccess/standaloneGotoLineQuickAccess.js";
import "monaco-editor/editor/standalone/browser/quickAccess/standaloneGotoSymbolQuickAccess.js";
import "monaco-editor/languages/definitions/cpp/register.js";
import "monaco-editor/languages/definitions/rust/register.js";
import "monaco-editor/languages/definitions/python/register.js";
import "monaco-editor/languages/definitions/xml/register.js";
import "monaco-editor/languages/definitions/yaml/register.js";
import "monaco-editor/languages/definitions/markdown/register.js";
import "monaco-editor/languages/definitions/shell/register.js";
import "monaco-editor/languages/definitions/ini/register.js";
import "monaco-editor/languages/features/json/register.js";

import * as monaco from "monaco-editor/editor/editor.api.js";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import { useEffect, useRef } from "react";
import { registerArduinoLanguage } from "../editor/arduino-providers.ts";
import type { CppProjectContext, CppSourceAccess } from "../editor/cpp-index.ts";
import type { KernelHandle } from "unkernel/web";
import { detectLanguageId } from "../editor/languages.ts";
import { registerTomlLanguage } from "../editor/toml-language.ts";
import type { EditorTab } from "./MonacoEditorPane.tsx";

const MONO_FONT_FAMILY =
  '"Cascadia Code", "JetBrains Mono", "Fira Code", ui-monospace, Menlo, Consolas, monospace';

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
    registerTomlLanguage(monaco);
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

interface MonacoCanvasProps {
  tabs: readonly EditorTab[];
  activePath: string | null;
  hasActiveTab: boolean;
  arduinoProjectDir: string | null;
  cppProject: CppProjectContext;
  getSourceAccess: () => CppSourceAccess;
  getKernel: () => KernelHandle | null;
  getTargetFamily: () => "avr" | "esp32" | null;
  onStatus?: (message: string | null) => void;
  onChangeContent: (path: string, value: string) => void;
  onSaveFile: (path: string) => void;
  onCursorChange?: (pos: { line: number; column: number }) => void;
}

export default function MonacoCanvas({
  tabs,
  activePath,
  hasActiveTab,
  arduinoProjectDir,
  cppProject,
  getSourceAccess,
  getKernel,
  getTargetFamily,
  onStatus,
  onChangeContent,
  onSaveFile,
  onCursorChange,
}: MonacoCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const modelsRef = useRef<Map<string, monaco.editor.ITextModel>>(new Map());
  const suppressingChangeRef = useRef(false);
  // Values already sent to React. A render can echo an older one while the user is still typing;
  // writing that back into the model resets the cursor and cancels completion.
  const emittedContentRef = useRef<Map<string, string[]>>(new Map());
  const activePathRef = useRef<string | null>(activePath);
  const arduinoProjectDirRef = useRef(arduinoProjectDir);
  const cppProjectRef = useRef(cppProject);
  const sourceAccessRef = useRef(getSourceAccess);
  const kernelRef = useRef(getKernel);
  const targetFamilyRef = useRef(getTargetFamily);
  const statusRef = useRef(onStatus);
  const callbacksRef = useRef({ onChangeContent, onSaveFile, onCursorChange });

  activePathRef.current = activePath;
  arduinoProjectDirRef.current = arduinoProjectDir;
  cppProjectRef.current = cppProject;
  sourceAccessRef.current = getSourceAccess;
  kernelRef.current = getKernel;
  targetFamilyRef.current = getTargetFamily;
  statusRef.current = onStatus;
  callbacksRef.current = { onChangeContent, onSaveFile, onCursorChange };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    ensureMonacoEnvironment();
    const arduinoProviders = registerArduinoLanguage(monaco, {
      getArduinoProjectDir: () => arduinoProjectDirRef.current,
      getProject: () => cppProjectRef.current,
      getAccess: () => sourceAccessRef.current(),
      getKernel: () => kernelRef.current(),
      getTargetFamily: () => targetFamilyRef.current(),
      onStatus: (message) => statusRef.current?.(message),
    });

    const editor = monaco.editor.create(el, {
      theme: "embed-dark-modern",
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 14,
      lineHeight: 22,
      // Keep in sync with --font-mono in styles.css.
      fontFamily: MONO_FONT_FAMILY,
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
        const value = model.getValue();
        const emitted = emittedContentRef.current.get(path) ?? [];
        emitted.push(value);
        emittedContentRef.current.set(path, emitted);
        callbacksRef.current.onChangeContent(path, value);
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
      for (const provider of arduinoProviders) provider.dispose();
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
        emittedContentRef.current.delete(path);
      }
    }

    for (const tab of tabs) {
      const targetLang = detectLanguageId(tab.path);
      let model = models.get(tab.path);
      if (!model) {
        const uri = monaco.Uri.from({ scheme: "inmemory", authority: "workspace", path: tab.path });
        model =
          monaco.editor.getModel(uri) ?? monaco.editor.createModel(tab.content, targetLang, uri);
        if (model.getLanguageId() !== targetLang) {
          monaco.editor.setModelLanguage(model, targetLang);
        }
        models.set(tab.path, model);
      } else {
        if (model.getLanguageId() !== targetLang) {
          monaco.editor.setModelLanguage(model, targetLang);
        }
        const emitted = emittedContentRef.current.get(tab.path);
        const echoIndex = emitted?.lastIndexOf(tab.content) ?? -1;
        if (emitted && echoIndex >= 0) emitted.splice(0, echoIndex + 1);
        if (model.getValue() !== tab.content && echoIndex < 0) {
          suppressingChangeRef.current = true;
          model.setValue(tab.content);
          suppressingChangeRef.current = false;
          emittedContentRef.current.set(tab.path, []);
        }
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

  // "nokey" stops the simulator's React Flow from taking Space and Delete typed in the editor.
  return (
    <div ref={containerRef} className={`nokey h-full w-full ${hasActiveTab ? "" : "hidden"}`} />
  );
}
