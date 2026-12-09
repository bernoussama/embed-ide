import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vite-plus/test";
import type { KernelHandle } from "unkernel/web";
import { isBuildAbortError } from "../kernel/build-abort.ts";
import {
  compileArduinoLibraryIndex,
  ensurePlatformIOLibDeps,
  parseLibDepSpec,
  satisfiesVersionConstraint,
} from "./platformio-libdeps.ts";

function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function makeFakeZipBytes(files: Record<string, string>): Uint8Array {
  // Minimal uncompressed ZIP builder for verifying download/checksum/VM invocation.
  const entries = Object.entries(files).map(([name, content]) => ({
    nameBytes: new TextEncoder().encode(name),
    dataBytes: new TextEncoder().encode(content),
  }));
  const parts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const { nameBytes, dataBytes } of entries) {
    const localHeader = new ArrayBuffer(30 + nameBytes.length);
    const ldv = new DataView(localHeader);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(8, 0, true);
    ldv.setUint32(18, dataBytes.length, true);
    ldv.setUint32(22, dataBytes.length, true);
    ldv.setUint16(26, nameBytes.length, true);
    new Uint8Array(localHeader).set(nameBytes, 30);

    const cdir = new ArrayBuffer(46 + nameBytes.length);
    const cdv = new DataView(cdir);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint32(20, dataBytes.length, true);
    cdv.setUint32(24, dataBytes.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint32(42, offset, true);
    new Uint8Array(cdir).set(nameBytes, 46);

    parts.push(new Uint8Array(localHeader), dataBytes);
    centralParts.push(new Uint8Array(cdir));
    offset += 30 + nameBytes.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new ArrayBuffer(22);
  const edv = new DataView(eocd);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, centralSize, true);
  edv.setUint32(16, offset, true);

  const totalSize = offset + centralSize + 22;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const p of [...parts, ...centralParts, new Uint8Array(eocd)]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

describe("platformio-libdeps", () => {
  it("parses local, GitHub, archive URL, and PlatformIO registry lib_deps specs", () => {
    expect(parseLibDepSpec("waspinator/AccelStepper@^1.64")).toEqual({
      kind: "registry",
      owner: "waspinator",
      name: "AccelStepper",
      versionConstraint: "^1.64",
      raw: "waspinator/AccelStepper@^1.64",
    });

    expect(parseLibDepSpec("ArduinoJson @ >= 6.18.0, < 7.0.0")).toEqual({
      kind: "registry",
      name: "ArduinoJson",
      versionConstraint: ">= 6.18.0, < 7.0.0",
      raw: "ArduinoJson @ >= 6.18.0, < 7.0.0",
    });

    expect(parseLibDepSpec("MyLib = https://github.com/acme/MyLib.git#v1.2.3")).toEqual({
      kind: "github",
      alias: "MyLib",
      owner: "acme",
      repo: "MyLib",
      ref: "v1.2.3",
      url: "https://github.com/acme/MyLib.git",
      raw: "MyLib = https://github.com/acme/MyLib.git#v1.2.3",
    });

    expect(parseLibDepSpec("SharedFoo = symlink://../shared/Foo")).toEqual({
      kind: "local",
      alias: "SharedFoo",
      targetPath: "../shared/Foo",
      raw: "SharedFoo = symlink://../shared/Foo",
    });

    expect(parseLibDepSpec("https://example.com/CustomLib.zip")).toEqual({
      kind: "url",
      url: "https://example.com/CustomLib.zip",
      nameHint: "CustomLib",
      raw: "https://example.com/CustomLib.zip",
    });
  });

  it("matches 2-part and 3-part SemVer constraints cleanly", () => {
    expect(satisfiesVersionConstraint("1.64.0", "^1.64")).toBe(true);
    expect(satisfiesVersionConstraint("1.61.0", "^1.64")).toBe(false);
    expect(satisfiesVersionConstraint("2.0.0", "^1.64")).toBe(false);
    expect(satisfiesVersionConstraint("1.64.0", "1.64")).toBe(true);
    expect(satisfiesVersionConstraint("1.64.2", "~1.64")).toBe(true);
    expect(satisfiesVersionConstraint("1.65.0", "~1.64")).toBe(false);
    expect(satisfiesVersionConstraint("6.21.5", ">= 6.18.0, < 7.0.0, != 6.21.0")).toBe(true);
    expect(satisfiesVersionConstraint("6.21.0", ">= 6.18.0, < 7.0.0, != 6.21.0")).toBe(false);
  });

  it("resolves transitive Arduino libraries, skips already-cached versions, and rejects bad SHA-256", async () => {
    const accelZip = makeFakeZipBytes({
      "AccelStepper-1.64.0/library.properties": "name=AccelStepper\nversion=1.64.0\n",
      "AccelStepper-1.64.0/src/AccelStepper.h": "#pragma once\n",
    });
    const gfxZip = makeFakeZipBytes({
      "Adafruit_GFX_Library-1.11.9/library.properties":
        "name=Adafruit GFX Library\nversion=1.11.9\n",
    });
    const busIoZip = makeFakeZipBytes({
      "Adafruit_BusIO-1.16.0/library.properties": "name=Adafruit BusIO\nversion=1.16.0\n",
    });

    const preloadedIndex = compileArduinoLibraryIndex([
      {
        name: "AccelStepper",
        version: "1.64.0",
        repository: "https://github.com/waspinator/AccelStepper.git",
        url: "https://downloads.example/AccelStepper-1.64.0.zip",
        checksum: `SHA-256:${sha256Hex(accelZip)}`,
      },
      {
        name: "Adafruit GFX Library",
        version: "1.11.9",
        repository: "https://github.com/adafruit/Adafruit-GFX-Library.git",
        url: "https://downloads.example/Adafruit_GFX.zip",
        checksum: `SHA-256:${sha256Hex(gfxZip)}`,
        dependencies: [{ name: "Adafruit BusIO" }],
      },
      {
        name: "Adafruit BusIO",
        version: "1.16.0",
        repository: "https://github.com/adafruit/Adafruit_BusIO.git",
        url: "https://downloads.example/Adafruit_BusIO.zip",
        checksum: `SHA-256:${sha256Hex(busIoZip)}`,
      },
    ]);

    const downloads = new Set<string>();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      downloads.add(url);
      if (url === "https://downloads.example/AccelStepper-1.64.0.zip") {
        return new Response(new Uint8Array(accelZip), { status: 200 });
      }
      if (url === "https://downloads.example/Adafruit_GFX.zip") {
        return new Response(new Uint8Array(gfxZip), { status: 200 });
      }
      if (url === "https://downloads.example/Adafruit_BusIO.zip") {
        return new Response(new Uint8Array(busIoZip), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const extracted = new Map<string, Uint8Array>();
    const vm = {
      exec: vi.fn(async (_file: string, args: string[], opts?: { input?: Uint8Array | string }) => {
        const script = args[1] ?? "";
        if (script.includes(".embed-ide-complete") && !opts?.input) {
          // 1st run: none cached yet; 2nd run: all extracted dirs are cached
          const hits = [...extracted.keys()].join("\n");
          return { stdout: hits ? `${hits}\n` : "", stderr: "", exitCode: 0, signal: null };
        }
        const match = /TARGET_DIR='([^']+)'/.exec(script);
        if (match?.[1] && opts?.input instanceof Uint8Array) {
          extracted.set(match[1], opts.input);
        }
        return { stdout: "", stderr: "", exitCode: 0, signal: null };
      }),
    } as unknown as KernelHandle;

    const first = await ensurePlatformIOLibDeps(vm, {
      libDeps: [
        "Wire", // built-in AVR core lib -> skipped
        "waspinator/AccelStepper@^1.64",
        "adafruit/Adafruit GFX Library@^1.11.0",
      ],
      boardFamily: "avr",
      preloadedIndex,
      fetchImpl: fetchMock,
    });

    expect(first.unresolvedDeps).toEqual([]);
    expect(first.cachedLibDirs).toEqual([
      "/var/cache/embed-ide/arduino-libs/AccelStepper-1.64.0",
      "/var/cache/embed-ide/arduino-libs/Adafruit_GFX_Library-1.11.9",
      "/var/cache/embed-ide/arduino-libs/Adafruit_BusIO-1.16.0",
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // 2nd run hits VM persistent cache with zero HTTP downloads
    fetchMock.mockClear();
    const second = await ensurePlatformIOLibDeps(vm, {
      libDeps: ["waspinator/AccelStepper@^1.64", "adafruit/Adafruit GFX Library@^1.11.0"],
      boardFamily: "avr",
      preloadedIndex,
      fetchImpl: fetchMock,
    });
    expect(second.cachedLibDirs).toEqual(first.cachedLibDirs);
    expect(fetchMock).not.toHaveBeenCalled();

    // Tampered archive fails SHA-256 check cleanly
    const badIndex = compileArduinoLibraryIndex([
      {
        name: "TamperedLib",
        version: "1.0.0",
        url: "https://downloads.example/Tampered.zip",
        checksum: `SHA-256:${"0".repeat(64)}`,
      },
    ]);
    const badLogs: string[] = [];
    const tampered = await ensurePlatformIOLibDeps(vm, {
      libDeps: ["TamperedLib"],
      boardFamily: "avr",
      preloadedIndex: badIndex,
      fetchImpl: async () => new Response(new Uint8Array(accelZip), { status: 200 }),
      onLog: (chunk) => badLogs.push(chunk),
    });
    expect(tampered.cachedLibDirs).toEqual([]);
    expect(tampered.unresolvedDeps).toEqual(["TamperedLib"]);
    expect(badLogs.join("")).toContain("Checksum mismatch");
  });

  it("uses PlatformIO registry search without &type=library to bridge mismatched package names", async () => {
    const zipBytes = makeFakeZipBytes({
      "AccelStepper/library.properties": "name=AccelStepper\nversion=1.64.0\n",
    });
    const preloadedIndex = compileArduinoLibraryIndex([
      {
        name: "AccelStepper",
        version: "1.64.0",
        repository: "https://github.com/waspinator/AccelStepper.git",
        url: "https://downloads.example/AccelStepper.zip",
      },
    ]);

    const seenUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      seenUrls.push(url);
      if (url === "https://api.registry.platformio.org/v3/search?query=waspinator-stepper") {
        return new Response(
          JSON.stringify({
            items: [
              {
                type: "library",
                name: "AccelStepper",
                owner: { username: "waspinator" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (
        url === "https://api.registry.platformio.org/v3/packages/waspinator/library/AccelStepper"
      ) {
        return new Response(
          JSON.stringify({
            name: "AccelStepper",
            repository_url: "https://github.com/waspinator/AccelStepper.git",
          }),
          { status: 200 },
        );
      }
      if (url === "https://downloads.example/AccelStepper.zip") {
        return new Response(new Uint8Array(zipBytes), { status: 200 });
      }
      return new Response("bad", { status: 404 });
    });

    const vm = {
      exec: vi.fn(async () => ({ stdout: "", stderr: "", exitCode: 0, signal: null })),
    } as unknown as KernelHandle;

    const res = await ensurePlatformIOLibDeps(vm, {
      libDeps: ["waspinator-stepper"],
      boardFamily: "avr",
      preloadedIndex,
      fetchImpl: fetchMock,
    });

    expect(res.unresolvedDeps).toEqual([]);
    expect(res.cachedLibDirs).toEqual(["/var/cache/embed-ide/arduino-libs/AccelStepper-1.64.0"]);
    expect(seenUrls.some((u) => u.includes("&type=library"))).toBe(false);
  });

  it("propagates abort during archive download without swallowing it as unresolved", async () => {
    const controller = new AbortController();
    const preloadedIndex = compileArduinoLibraryIndex([
      {
        name: "SlowLib",
        version: "1.0.0",
        url: "https://downloads.example/SlowLib.zip",
      },
    ]);

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => {
            reject(new DOMException("Aborted", "AbortError"));
          },
          { once: true },
        );
        controller.abort();
      });
    });

    const vm = {
      exec: vi.fn(async () => ({ stdout: "", stderr: "", exitCode: 0, signal: null })),
    } as unknown as KernelHandle;

    await expect(
      ensurePlatformIOLibDeps(vm, {
        libDeps: ["SlowLib"],
        boardFamily: "avr",
        preloadedIndex,
        fetchImpl: fetchMock,
        signal: controller.signal,
      }),
    ).rejects.toSatisfy(isBuildAbortError);
  });
});
