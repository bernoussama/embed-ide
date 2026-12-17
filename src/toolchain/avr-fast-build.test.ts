import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { KernelHandle } from "unkernel/web";
import { describe, expect, it, vi } from "vite-plus/test";
import { ArduinoCliAdapter } from "./arduino-cli.ts";
import {
  INO_PREPROCESS_AWK,
  buildCoreNoltoWarmupScript,
  buildFastAvrCompileScript,
  getFastAvrBoardConfig,
} from "./avr-fast-build.ts";

function runInoPreprocess(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "embed-ide-ino-"));
  try {
    const awkPath = path.join(dir, "preproc.awk");
    writeFileSync(awkPath, INO_PREPROCESS_AWK, "utf8");
    const filePaths = Object.entries(files).map(([name, content]) => {
      const full = path.join(dir, name);
      writeFileSync(full, content, "utf8");
      return full;
    });
    return execFileSync("awk", ["-f", awkPath, ...filePaths], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("getFastAvrBoardConfig", () => {
  it("supports standard Uno and Nano with isolated slugs and variants", () => {
    const uno = getFastAvrBoardConfig("arduino:avr:uno");
    const nano = getFastAvrBoardConfig("arduino:avr:nano");
    expect(uno).toMatchObject({
      fqbn: "arduino:avr:uno",
      slug: "arduino_avr_uno",
      variant: "standard",
      coreCacheSlug: "arduino_avr_uno",
    });
    expect(nano).toMatchObject({
      fqbn: "arduino:avr:nano",
      slug: "arduino_avr_nano",
      variant: "eightanaloginputs",
    });
    expect(nano?.coreCacheSlug).toBeUndefined();
    expect(uno?.slug).not.toBe(nano?.slug);
  });

  it("returns null for ESP32 and unsupported or customized AVR FQBNs", () => {
    expect(getFastAvrBoardConfig("esp32:esp32:esp32")).toBeNull();
    expect(getFastAvrBoardConfig("arduino:avr:mega")).toBeNull();
    expect(getFastAvrBoardConfig("arduino:avr:nano:cpu=atmega328old")).toBeNull();
  });
});

describe("INO_PREPROCESS_AWK", () => {
  it("injects #include <Arduino.h>, #line directives, and top-level prototypes before the first function", () => {
    const out = runInoPreprocess({
      "sketch.ino": [
        "struct Color { byte r, g, b; };",
        "const int PIN = 13;",
        "void setup() {",
        "  showColor({255, 0, 0});",
        "}",
        "void loop() {}",
        "void showColor(Color c, int repeat = 1) {",
        '  const char *s = "not a { function() {";',
        "  if (repeat > 0) { digitalWrite(PIN, HIGH); }",
        "}",
        "ISR(TIMER1_COMPA_vect) {}",
      ].join("\n"),
    });

    expect(out).toMatch(/^#include <Arduino\.h>\n/);
    expect(out).toContain("void setup();");
    expect(out).toContain("void loop();");
    // Default argument stripped in prototype so C++ accepts the default on the definition
    expect(out).toContain("void showColor(Color c, int repeat );");
    // ISR, struct, if, and string contents are not turned into prototypes
    expect(out).not.toContain("ISR(TIMER1_COMPA_vect);");
    expect(out).not.toContain("struct Color;");
    expect(out).not.toContain("if (repeat > 0);");
    // Prototypes appear after struct Color and before void setup()
    expect(out.indexOf("struct Color { byte r, g, b; };")).toBeLessThan(
      out.indexOf("void showColor(Color c, int repeat );"),
    );
    expect(out.indexOf("void showColor(Color c, int repeat );")).toBeLessThan(
      out.indexOf("void setup() {"),
    );
    // Exact #line reset right before void setup()
    expect(out).toMatch(/#line 3 ".*sketch\.ino"\nvoid setup\(\) \{/);
  });

  it("concatenates multiple .ino files with per-file #line 1 markers", () => {
    const out = runInoPreprocess({
      "main.ino": "void setup() { helper(); }\nvoid loop() {}\n",
      "helpers.ino": "void helper() {}\n",
    });

    expect(out).toContain("void helper();");
    expect(out).toMatch(/#line 1 ".*main\.ino"/);
    expect(out).toMatch(/#line 1 ".*helpers\.ino"/);
  });
});

describe("buildFastAvrCompileScript & buildCoreNoltoWarmupScript", () => {
  it("isolates cache directories by FQBN and embeds flash-overflow fallback", () => {
    const uno = getFastAvrBoardConfig("arduino:avr:uno")!;
    const nano = getFastAvrBoardConfig("arduino:avr:nano")!;

    const unoScript = buildFastAvrCompileScript({
      board: uno,
      guestSketchDir: "/workspace/blink-avr",
      buildPath: "/var/cache/embed-ide/proj-uno",
      jobs: 2,
      fallbackScript: "echo FALLBACK_CMD",
    });
    const nanoScript = buildFastAvrCompileScript({
      board: nano,
      guestSketchDir: "/workspace/blink-avr",
      buildPath: "/var/cache/embed-ide/proj-nano",
      jobs: 2,
      fallbackScript: "echo FALLBACK_CMD",
    });

    expect(unoScript).toContain("CACHE_ROOT='/var/cache/embed-ide/avr-fast/arduino_avr_uno'");
    expect(nanoScript).toContain("CACHE_ROOT='/var/cache/embed-ide/avr-fast/arduino_avr_nano'");
    expect(unoScript).toContain("echo FALLBACK_CMD");
    expect(unoScript).toContain("retrying with full LTO");

    expect(buildCoreNoltoWarmupScript(uno)).toContain(
      "/opt/toolchains/core-cache/arduino_avr_uno/core",
    );
    expect(buildCoreNoltoWarmupScript(nano)).toBeNull();
  });

  it("schedules background non-LTO core warmup once per VM+FQBN after a successful Uno build", async () => {
    const makeProc = (exitCode: number) => ({
      stdin: new WritableStream(),
      stdout: new ReadableStream<Uint8Array>({ start: (c) => c.close() }),
      stderr: new ReadableStream<Uint8Array>({ start: (c) => c.close() }),
      kill: vi.fn(),
      close: vi.fn(async () => {}),
      ended: Promise.resolve({ type: "exit" as const, code: exitCode }),
    });

    const spawn = vi.fn(async () => makeProc(0));
    const exec = vi.fn<
      (cmd: string, args: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>
    >(async () => ({ exitCode: 0, stdout: "", stderr: "" }));
    const vm = { spawn, exec } as unknown as KernelHandle;

    const adapter = new ArduinoCliAdapter();
    await adapter.compile(vm, {
      projectKey: "proj",
      sketchPath: "/blink-avr",
      fqbn: "arduino:avr:uno",
      cpus: 2,
    });
    await adapter.compile(vm, {
      projectKey: "proj",
      sketchPath: "/blink-avr",
      fqbn: "arduino:avr:uno",
      cpus: 2,
    });

    expect(spawn).toHaveBeenCalledTimes(2);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(String(exec.mock.calls[0]?.[1]?.[1] ?? "")).toContain("core-warmup");
  });
});
