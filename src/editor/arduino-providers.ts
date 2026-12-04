import type * as Monaco from "monaco-editor";

// Monaco uses the cpp language ID for sketches, C++ files, and C files.
function supportsArduino(path: string, projectDir: string | null): boolean {
  const lowerPath = path.toLowerCase();
  return lowerPath.endsWith(".ino") || (
    projectDir !== null &&
    path.startsWith(projectDir === "/" ? "/" : `${projectDir}/`) &&
    !lowerPath.endsWith(".c")
  );
}

export function registerArduinoLanguage(
  { languages }: typeof Monaco,
  getArduinoProjectDir: () => string | null,
): Monaco.IDisposable[] {
  const completion = languages.registerCompletionItemProvider("cpp", {
    triggerCharacters: ["."],
    async provideCompletionItems(model, position, _context, token) {
      if (!supportsArduino(model.uri.path, getArduinoProjectDir())) return;
      const { getArduinoCompletions } = await import("./arduino-language.ts");
      if (token.isCancellationRequested || model.isDisposed() ||
          !supportsArduino(model.uri.path, getArduinoProjectDir())) return;
      return getArduinoCompletions(languages, model, position);
    },
  });

  const hover = languages.registerHoverProvider("cpp", {
    async provideHover(model, position, token) {
      if (!supportsArduino(model.uri.path, getArduinoProjectDir())) return;
      const { getArduinoHover } = await import("./arduino-language.ts");
      if (token.isCancellationRequested || model.isDisposed() ||
          !supportsArduino(model.uri.path, getArduinoProjectDir())) return;
      return getArduinoHover(model, position);
    },
  });

  return [completion, hover];
}
