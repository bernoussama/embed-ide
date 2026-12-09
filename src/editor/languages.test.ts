import { describe, expect, it, vi } from "vite-plus/test";
import { detectLanguageId, detectLanguageLabel } from "./languages.ts";
import {
  registerTomlLanguage,
  TOML_LANGUAGE_CONFIG,
  TOML_LANGUAGE_ID,
  TOML_MONARCH_TOKENS,
  type TomlLanguageRegistry,
} from "./toml-language.ts";

describe("editor languages", () => {
  it("detects Monaco language IDs for Rust, TOML, embedded C/C++, Python, SVD/XML, and config formats", () => {
    expect(detectLanguageId("/src/main.rs")).toBe("rust");
    expect(detectLanguageId("/Cargo.toml")).toBe("toml");
    expect(detectLanguageId("/Cargo.lock")).toBe("toml");
    expect(detectLanguageId("/.cargo/config.toml")).toBe("toml");
    expect(detectLanguageId("/blink-avr/blink-avr.ino")).toBe("cpp");
    expect(detectLanguageId("/src/driver.cpp")).toBe("cpp");
    expect(detectLanguageId("/src/hal.c")).toBe("cpp");
    expect(detectLanguageId("/include/pins.h")).toBe("cpp");
    expect(detectLanguageId("/tools/flash.py")).toBe("python");
    expect(detectLanguageId("/chips/STM32F401.svd")).toBe("xml");
    expect(detectLanguageId("/memory.xml")).toBe("xml");
    expect(detectLanguageId("/package.json")).toBe("json");
    expect(detectLanguageId("/sketch.yaml")).toBe("yaml");
    expect(detectLanguageId("/README.md")).toBe("markdown");
    expect(detectLanguageId("/scripts/build.sh")).toBe("shell");
    expect(detectLanguageId("/platformio.ini")).toBe("ini");
    expect(detectLanguageId("/NOTES")).toBe("plaintext");
  });

  it("formats status-bar language labels cleanly", () => {
    expect(detectLanguageLabel(null)).toBe("Plain Text");
    expect(detectLanguageLabel("/src/main.rs")).toBe("Rust");
    expect(detectLanguageLabel("/Cargo.toml")).toBe("TOML");
    expect(detectLanguageLabel("/Cargo.lock")).toBe("TOML");
    expect(detectLanguageLabel("/src/main.ino")).toBe("C++");
    expect(detectLanguageLabel("/src/hal.c")).toBe("C");
    expect(detectLanguageLabel("/include/pins.h")).toBe("C/C++");
    expect(detectLanguageLabel("/tools/gen.py")).toBe("Python");
    expect(detectLanguageLabel("/chips/esp32c3.svd")).toBe("XML");
    expect(detectLanguageLabel("/README.md")).toBe("Markdown");
  });

  it("registers the TOML language idempotently with valid Monarch regex rules", () => {
    const registered: Array<{ id: string }> = [];
    const registerSpy = vi.fn((lang: { id: string }) => {
      registered.push(lang);
    });
    const configSpy = vi.fn();
    const tokensSpy = vi.fn();

    const registry: TomlLanguageRegistry = {
      getLanguages: () => registered,
      register: registerSpy,
      setLanguageConfiguration: configSpy,
      setMonarchTokensProvider: tokensSpy,
    };

    registerTomlLanguage({ languages: registry });
    registerTomlLanguage({ languages: registry });

    expect(registerSpy).toHaveBeenCalledTimes(1);
    expect(registerSpy).toHaveBeenCalledWith({
      id: TOML_LANGUAGE_ID,
      extensions: [".toml"],
      filenames: ["Cargo.lock"],
      aliases: ["TOML", "toml"],
    });
    expect(configSpy).toHaveBeenCalledWith(TOML_LANGUAGE_ID, TOML_LANGUAGE_CONFIG);
    expect(tokensSpy).toHaveBeenCalledWith(TOML_LANGUAGE_ID, TOML_MONARCH_TOKENS);

    for (const rules of Object.values(TOML_MONARCH_TOKENS.tokenizer)) {
      expect(Array.isArray(rules)).toBe(true);
      for (const rule of rules) {
        if (Array.isArray(rule)) {
          const pattern: unknown = rule[0];
          if (pattern instanceof RegExp) {
            expect(() => new RegExp(pattern.source, pattern.flags)).not.toThrow();
          }
        }
      }
    }
  });
});
