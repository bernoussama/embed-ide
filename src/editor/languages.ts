export function detectLanguageId(filePath: string): string {
  const lower = filePath.toLowerCase();
  const base = lower.split("/").pop() ?? "";
  if (lower.endsWith(".rs")) return "rust";
  if (lower.endsWith(".toml") || base === "cargo.lock") return "toml";
  if (
    lower.endsWith(".ino") ||
    lower.endsWith(".cpp") ||
    lower.endsWith(".cc") ||
    lower.endsWith(".cxx") ||
    lower.endsWith(".c") ||
    lower.endsWith(".h") ||
    lower.endsWith(".hpp") ||
    lower.endsWith(".hh") ||
    lower.endsWith(".hxx")
  ) {
    return "cpp";
  }
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "json";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "yaml";
  if (lower.endsWith(".xml") || lower.endsWith(".svd")) return "xml";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh")) return "shell";
  if (lower.endsWith(".ini") || lower.endsWith(".cfg") || lower.endsWith(".conf")) return "ini";
  return "plaintext";
}

export function detectLanguageLabel(filePath: string | null): string {
  if (!filePath) return "Plain Text";
  const lower = filePath.toLowerCase();
  const base = lower.split("/").pop() ?? "";
  if (lower.endsWith(".rs")) return "Rust";
  if (lower.endsWith(".toml") || base === "cargo.lock") return "TOML";
  if (
    lower.endsWith(".ino") ||
    lower.endsWith(".cpp") ||
    lower.endsWith(".cc") ||
    lower.endsWith(".cxx") ||
    lower.endsWith(".hpp") ||
    lower.endsWith(".hh") ||
    lower.endsWith(".hxx")
  ) {
    return "C++";
  }
  if (lower.endsWith(".c")) return "C";
  if (lower.endsWith(".h")) return "C/C++";
  if (lower.endsWith(".py")) return "Python";
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "JSON";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "YAML";
  if (lower.endsWith(".xml") || lower.endsWith(".svd")) return "XML";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "Markdown";
  if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh")) return "Shell";
  if (lower.endsWith(".ini") || lower.endsWith(".cfg") || lower.endsWith(".conf")) return "INI";
  return "Plain Text";
}
