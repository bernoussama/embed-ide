import { describe, expect, it, vi } from "vite-plus/test";
import type { KernelHandle } from "unkernel/web";
import { compileArduinoLibraryIndex } from "./platformio-libdeps.ts";
import {
  installArduinoLibrary,
  searchArduinoLibraries,
  searchPlatformIOLibraries,
} from "./library-manager.ts";

const index = compileArduinoLibraryIndex([
  {
    name: "Example",
    version: "1.0.0",
    sentence: "Debounces mechanical pushbuttons on Arduino pins.",
    url: "https://example.test/1.zip",
    repository: "https://github.com/acme/Example",
    dependencies: [{ name: "Helper" }],
  },
  {
    name: "Example",
    version: "2.0.0",
    url: "https://example.test/2.zip",
    repository: "https://github.com/acme/Example",
  },
  { name: "Helper", version: "1.0.0", url: "https://example.test/helper.zip" },
  {
    name: "Adafruit NeoPixel",
    version: "1.12.0",
    url: "https://example.test/neopixel.zip",
    repository: "https://github.com/adafruit/Adafruit_NeoPixel",
  },
]);

describe("library manager", () => {
  it("lists Arduino versions in resolver order with descriptions", async () => {
    expect(await searchArduinoLibraries("example", { preloadedIndex: index })).toMatchObject([
      {
        name: "Example",
        description: "Debounces mechanical pushbuttons on Arduino pins.",
        versions: ["2.0.0", "1.0.0"],
        availability: "available",
      },
    ]);
    expect(await searchArduinoLibraries("debounces", { preloadedIndex: index })).toMatchObject([
      { name: "Example" },
    ]);
  });

  it("matches headers with underscores against spaced library names", async () => {
    expect(
      await searchArduinoLibraries("Adafruit_NeoPixel", { preloadedIndex: index }),
    ).toMatchObject([{ name: "Adafruit NeoPixel", latestVersion: "1.12.0" }]);
  });

  it("matches missing header names against library titles with spaces or suffixes", async () => {
    const titled = compileArduinoLibraryIndex([
      { name: "Adafruit SSD1306", version: "2.5.9", url: "https://example.test/a.zip" },
      { name: "Adafruit SSD1306 EMULATOR", version: "0.1.0", url: "https://example.test/c.zip" },
      { name: "Adafruit GFX Library", version: "2.0.1", url: "https://example.test/b.zip" },
      { name: "BitBang_LiquidCrystal_I2C", version: "1.1.0", url: "https://example.test/d.zip" },
      { name: "LiquidCrystal_I2C", version: "2.0.0", url: "https://example.test/e.zip" },
    ]);
    expect(
      (await searchArduinoLibraries("Adafruit_SSD1306", { preloadedIndex: titled })).map(
        (entry) => entry.name,
      ),
    ).toEqual(["Adafruit SSD1306", "Adafruit SSD1306 EMULATOR"]);
    expect(
      (await searchArduinoLibraries("Adafruit_GFX", { preloadedIndex: titled })).map(
        (entry) => entry.name,
      ),
    ).toEqual(["Adafruit GFX Library"]);
    expect(
      (await searchArduinoLibraries("LiquidCrystal_I2C", { preloadedIndex: titled })).map(
        (entry) => entry.name,
      ),
    ).toEqual(["LiquidCrystal_I2C", "BitBang_LiquidCrystal_I2C"]);
  });

  it("marks PlatformIO packages absent from the resolver as unavailable", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/search?"))
        return Response.json({
          items: [
            { type: "library", name: "Example", owner: { username: "acme" } },
            {
              type: "library",
              name: "Missing",
              owner: { username: "acme" },
              version: { name: "3.0.0" },
            },
          ],
        });
      if (String(url).endsWith("/acme/library/Example"))
        return Response.json({ versions: [{ name: "3.0.0" }, { name: "2.0" }] });
      return new Response("", { status: 404 });
    }) as typeof fetch;
    expect(
      await searchPlatformIOLibraries("ex", { preloadedIndex: index, fetchImpl }),
    ).toMatchObject([
      { name: "Example", versions: ["2.0"], availability: "available" },
      { name: "Missing", versions: [], latestVersion: "3.0.0", availability: "unavailable" },
    ]);
  });

  it("installs the selected archive and transitives without overwriting project paths", async () => {
    const exec = vi.fn(async (_command: string, _args: string[]) => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    const vm = { exec } as unknown as KernelHandle;
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array([1]))) as typeof fetch;
    const result = await installArduinoLibrary(vm, {
      name: "Example",
      version: "1.0.0",
      preloadedIndex: index,
      fetchImpl,
    });
    expect(result.installed).toEqual(["Example-1.0.0", "Helper-1.0.0"]);
    const script = exec.mock.calls.at(-1)?.[1]?.[1] as string;
    expect(script).toContain("Library already exists:");
    expect(script).toContain("trap rollback EXIT");
    expect(script).toContain("/workspace/libraries/Example-1.0.0");
    expect(script).toContain("/workspace/libraries/Helper-1.0.0");
  });

  it("does not write when a transitive dependency cannot be resolved", async () => {
    const missing = compileArduinoLibraryIndex([
      {
        name: "Example",
        version: "1.0.0",
        url: "https://example.test/a.zip",
        dependencies: [{ name: "Missing" }],
      },
    ]);
    const exec = vi.fn(async (_command: string, _args: string[]) => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array([1]))) as typeof fetch;
    const result = await installArduinoLibrary({ exec } as unknown as KernelHandle, {
      name: "Example",
      version: "1.0.0",
      preloadedIndex: missing,
      fetchImpl,
    });
    expect(result.unresolvedDeps).toContain("Missing");
    expect(
      exec.mock.calls.every((args) => !String(args[1]?.[1]).includes("/workspace/libraries")),
    ).toBe(true);
  });
});
