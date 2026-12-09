import { describe, expect, it } from "vite-plus/test";
import { parsePlatformIOIni } from "./platformio.ts";
import { upsertPlatformIOLibrary } from "./platformio-library-config.ts";

const lib = { environment: "uno", owner: "adafruit", name: "Sensor", version: "2.0.0" };

describe("upsertPlatformIOLibrary", () => {
  it("adds to an environment without disturbing comments or other environments", () => {
    const ini =
      "[env:uno]\r\nlib_deps =\r\n  someone/Other@1.0 ; keep\r\n[env:other]\r\nlib_deps = untouched\r\n";
    const output = upsertPlatformIOLibrary(ini, lib);
    expect(output).toBe(
      "[env:uno]\r\nlib_deps =\r\n  someone/Other@1.0 ; keep\r\n  adafruit/Sensor@2.0.0\r\n[env:other]\r\nlib_deps = untouched\r\n",
    );
    expect(upsertPlatformIOLibrary(output, lib)).toBe(output);
  });
  it("updates an existing entry without losing inline comments", () => {
    const ini = "[env:uno]\nlib_deps = adafruit/Sensor@1.0, other/Lib@3 ; comment\n";
    expect(upsertPlatformIOLibrary(ini, lib)).toBe(
      "[env:uno]\nlib_deps = adafruit/Sensor@2.0.0, other/Lib@3 ; comment\n",
    );
  });
  it("updates a dependency by name without appending a duplicate", () => {
    const ini = "[env:uno]\nlib_deps = Sensor@1.0, other/Lib@3\n";
    expect(upsertPlatformIOLibrary(ini, lib)).toBe(
      "[env:uno]\nlib_deps = adafruit/Sensor@2.0.0, other/Lib@3\n",
    );
  });
  it("preserves inherited dependencies when adding or updating", () => {
    const ini =
      "[env]\nlib_deps =\n  adafruit/Sensor@1.0\n  other/Lib@3\n[env:uno]\nboard = uno\n[env:other]\nboard = uno\n";
    const output = upsertPlatformIOLibrary(ini, lib);
    const project = parsePlatformIOIni(output);
    expect(project.environments[0]!.libDeps).toEqual(["adafruit/Sensor@2.0.0", "other/Lib@3"]);
    expect(project.environments[1]!.libDeps).toEqual(["adafruit/Sensor@1.0", "other/Lib@3"]);
  });
  it("refuses to silently modify a dependency referenced through interpolation", () => {
    const ini =
      "[shared]\nlib_deps = adafruit/Sensor@1.0\n[env:uno]\nlib_deps = ${shared.lib_deps}\n";
    expect(() => upsertPlatformIOLibrary(ini, lib)).toThrow(/interpolation/);
  });
});
