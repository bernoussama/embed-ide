import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vite-plus/test";

// UI code must style through design tokens (src/styles.css @theme) and src/ui primitives.
// Tailwind's default palette is cleared, so these classes would silently render nothing.
const RAW_HEX_CLASS = /-\[#[0-9a-fA-F]{3,8}\]/g;
const PALETTE_CLASS =
  /\b(?:bg|text|border|ring|outline|fill|stroke|from|to|via|divide|shadow|decoration|accent|caret|placeholder)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g;

const SRC = join(import.meta.dirname, "..");

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? tsxFiles(join(dir, e.name))
      : e.name.endsWith(".tsx")
        ? [join(dir, e.name)]
        : [],
  );
}

describe("design system", () => {
  it("components use design tokens instead of raw hex or default-palette classes", () => {
    const offenders = tsxFiles(SRC).flatMap((file) => {
      const text = readFileSync(file, "utf8");
      const hits = [...(text.match(RAW_HEX_CLASS) ?? []), ...(text.match(PALETTE_CLASS) ?? [])];
      return hits.map((hit) => `${relative(SRC, file)}: ${hit}`);
    });
    expect(offenders).toEqual([]);
  });
});
