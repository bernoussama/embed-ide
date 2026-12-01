import type * as monaco from "monaco-editor/editor/editor.api.js";

export const TOML_LANGUAGE_ID = "toml";

export const TOML_LANGUAGE_CONFIG: monaco.languages.LanguageConfiguration = {
  comments: {
    lineComment: "#",
  },
  brackets: [
    ["{", "}"],
    ["[", "]"],
  ],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: '"', close: '"', notIn: ["string"] },
    { open: "'", close: "'", notIn: ["string"] },
  ],
  surroundingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: '"', close: '"' },
    { open: "'", close: "'" },
  ],
};

export const TOML_MONARCH_TOKENS: monaco.languages.IMonarchLanguage = {
  defaultToken: "",
  tokenPostfix: ".toml",
  tokenizer: {
    root: [
      [/#.*$/, "comment"],
      [/^\s*\[\[/, { token: "delimiter.bracket", bracket: "@open", next: "@arrayTableHeader" }],
      [/^\s*\[/, { token: "delimiter.bracket", bracket: "@open", next: "@tableHeader" }],
      [/"""/, { token: "string.quote", bracket: "@open", next: "@multiBasicString" }],
      [/'''/, { token: "string.quote", bracket: "@open", next: "@multiLiteralString" }],
      [/("(?:[^"\\]|\\.)*"|'[^']*')(\s*)(=)/, ["attribute.name", "", "operator"]],
      [/([A-Za-z0-9_-]+(?:\s*\.\s*[A-Za-z0-9_-]+)*)(\s*)(=)/, ["attribute.name", "", "operator"]],
      [/"/, { token: "string.quote", bracket: "@open", next: "@basicString" }],
      [/'/, { token: "string.quote", bracket: "@open", next: "@literalString" }],
      [/\b(?:true|false)\b/, "keyword"],
      [/[+-]?\b(?:inf|nan)\b/, "number.float"],
      [/\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?/, "number"],
      [/\d{2}:\d{2}:\d{2}(?:\.\d+)?/, "number"],
      [/0x[0-9a-fA-F_]+/, "number.hex"],
      [/0o[0-7_]+/, "number.octal"],
      [/0b[01_]+/, "number.binary"],
      [/[+-]?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?/, "number"],
      [/[{}[\]]/, "@brackets"],
      [/[,.=]/, "delimiter"],
      [/[ \t\r\n]+/, ""],
    ],
    tableHeader: [
      [/#.*$/, "comment"],
      [/'[^']*'/, "string"],
      [/"(?:[^"\\]|\\.)*"/, "string"],
      [/[A-Za-z0-9_-]+/, "type.identifier"],
      [/\./, "delimiter"],
      [/\]/, { token: "delimiter.bracket", bracket: "@close", next: "@pop" }],
      [/[ \t]+/, ""],
      [/$/, "", "@pop"],
    ],
    arrayTableHeader: [
      [/#.*$/, "comment"],
      [/'[^']*'/, "string"],
      [/"(?:[^"\\]|\\.)*"/, "string"],
      [/[A-Za-z0-9_-]+/, "type.identifier"],
      [/\./, "delimiter"],
      [/\]\]/, { token: "delimiter.bracket", bracket: "@close", next: "@pop" }],
      [/\]/, { token: "delimiter.bracket", bracket: "@close", next: "@pop" }],
      [/[ \t]+/, ""],
      [/$/, "", "@pop"],
    ],
    basicString: [
      [/[^\\"]+/, "string"],
      [/\\(?:[btnfr"\\]|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8})/, "string.escape"],
      [/\\./, "string.escape.invalid"],
      [/"/, { token: "string.quote", bracket: "@close", next: "@pop" }],
      [/$/, "string.invalid", "@pop"],
    ],
    literalString: [
      [/[^']+/, "string"],
      [/'/, { token: "string.quote", bracket: "@close", next: "@pop" }],
      [/$/, "string.invalid", "@pop"],
    ],
    multiBasicString: [
      [/[^\\"]+/, "string"],
      [/\\(?:[btnfr"\\]|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|[\r\n])/, "string.escape"],
      [/\\./, "string.escape.invalid"],
      [/"""/, { token: "string.quote", bracket: "@close", next: "@pop" }],
      [/"/, "string"],
    ],
    multiLiteralString: [
      [/[^']+/, "string"],
      [/'''/, { token: "string.quote", bracket: "@close", next: "@pop" }],
      [/'/, "string"],
    ],
  },
};

export interface TomlLanguageRegistry {
  getLanguages(): ReadonlyArray<{ id: string }>;
  register(language: {
    id: string;
    extensions?: string[];
    filenames?: string[];
    aliases?: string[];
  }): void;
  setLanguageConfiguration(
    languageId: string,
    configuration: monaco.languages.LanguageConfiguration,
  ): void;
  setMonarchTokensProvider(
    languageId: string,
    languageDef: monaco.languages.IMonarchLanguage,
  ): void;
}

export function registerTomlLanguage(monacoApi: { languages: TomlLanguageRegistry }): void {
  const alreadyRegistered = monacoApi.languages
    .getLanguages()
    .some((lang) => lang.id === TOML_LANGUAGE_ID);
  if (alreadyRegistered) return;

  monacoApi.languages.register({
    id: TOML_LANGUAGE_ID,
    extensions: [".toml"],
    filenames: ["Cargo.lock"],
    aliases: ["TOML", "toml"],
  });
  monacoApi.languages.setLanguageConfiguration(TOML_LANGUAGE_ID, TOML_LANGUAGE_CONFIG);
  monacoApi.languages.setMonarchTokensProvider(TOML_LANGUAGE_ID, TOML_MONARCH_TOKENS);
}
