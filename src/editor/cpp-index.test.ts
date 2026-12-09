import { beforeEach, describe, expect, it } from "vite-plus/test";
import {
  clearCppIndexCache,
  completionSymbols,
  displaySignature,
  indexTranslationUnit,
  ownerBefore,
  referenceLocations,
  signatureAt,
  symbolAt,
  type CppSourceAccess,
} from "./cpp-index.ts";

const STEPPER_HEADER = `
/**
 * Two-wire stepper motor.
 */
class Stepper {
public:
  /// Construct a stepper on two pins.
  Stepper(int steps, int pin1, int pin2);
  /// Move the motor by a number of steps.
  void step(int steps);
};

#define STEPPER_MAX 200
`;

const MAIN = `#include <Stepper.h>

void setup() {
  Stepper motor(100, 8, 9);
  motor.step(10);
}
void loop() {}
`;

function memoryAccess(
  files: Readonly<Record<string, string>>,
): Pick<CppSourceAccess, "readText" | "listDir"> {
  const dirs = new Map<string, Map<string, "file" | "dir">>();
  const addDir = (dir: string) => {
    if (!dirs.has(dir)) dirs.set(dir, new Map());
  };
  addDir("/");
  for (const filePath of Object.keys(files)) {
    const parts = filePath.split("/").filter(Boolean);
    let dir = "";
    for (let index = 0; index < parts.length - 1; index += 1) {
      const parent = dir || "/";
      addDir(parent);
      dir = `${dir}/${parts[index]}`;
      dirs.get(parent)?.set(parts[index] ?? "", "dir");
      addDir(dir);
    }
    const parent = dir || "/";
    dirs.get(parent)?.set(parts[parts.length - 1] ?? "", "file");
  }

  return {
    async readText(path) {
      return files[path] ?? null;
    },
    async listDir(path) {
      const entries = dirs.get(path === "" ? "/" : path);
      if (!entries) return [];
      return [...entries.entries()].map(([name, type]) => ({ name, type }));
    },
  };
}

describe("C++ library index", () => {
  beforeEach(() => {
    clearCppIndexCache();
  });

  it("reads hover, definition, members, and references from an imported library header", async () => {
    const access = memoryAccess({
      "/src/main.cpp": MAIN,
      "/lib/Stepper/src/Stepper.h": STEPPER_HEADER,
    });
    const index = await indexTranslationUnit(access, "/src/main.cpp", MAIN, {
      cacheKey: "test",
      includeDirs: ["/src"],
      libraryRoots: ["/lib"],
    });

    const step = symbolAt(index, "/src/main.cpp", "step", { owner: "Stepper", call: true });
    expect(step?.location.path).toBe("/lib/Stepper/src/Stepper.h");
    expect(step?.documentation).toContain("Move the motor by a number of steps.");
    expect(displaySignature(step!)).toBe("void Stepper::step(int steps)");
    expect(step?.parameters).toEqual(["int steps"]);

    const owner = ownerBefore(index, "/src/main.cpp", "  motor.");
    expect(owner).toBe("Stepper");
    expect(
      completionSymbols(index, "/src/main.cpp", "Stepper").map((symbol) => symbol.name),
    ).toContain("step");

    const signature = signatureAt(index, "/src/main.cpp", "  motor.step(10);", 15);
    expect(signature?.symbol.name).toBe("step");
    expect(signature?.activeParameter).toBe(0);

    const references = referenceLocations(index, "step");
    expect(references.some((location) => location.path === "/src/main.cpp")).toBe(true);
    expect(references.some((location) => location.path.endsWith("Stepper.h"))).toBe(true);
  });

  it("prefers the active PlatformIO libdeps copy and ignores call statements", async () => {
    const header = "void begin(int baud);\n";
    const access = memoryAccess({
      "/src/main.cpp": "#include <Wire.h>\nvoid setup() { Wire.begin(9600); }\n",
      "/lib/Wire/Wire.h": "void begin(int unused);\n",
      "/.pio/libdeps/uno/Wire/Wire.h": header,
    });
    const index = await indexTranslationUnit(
      access,
      "/src/main.cpp",
      "#include <Wire.h>\nvoid setup() { Wire.begin(9600); }\n",
      {
        cacheKey: "pio",
        includeDirs: ["/src"],
        libraryRoots: ["/.pio/libdeps/uno", "/lib"],
      },
    );

    const begin = symbolAt(index, "/src/main.cpp", "begin", { call: true });
    expect(begin?.location.path).toBe("/.pio/libdeps/uno/Wire/Wire.h");
    expect(index.files.get("/src/main.cpp")?.symbols.map((symbol) => symbol.name)).toEqual([
      "setup",
    ]);
  });

  it("follows a quoted header next to the sketch", async () => {
    const sketch = '#include "pins.h"\nvoid setup() { pinWrite(LED); }\n';
    const access = memoryAccess({
      "/blink/blink.ino": sketch,
      "/blink/pins.h": "/// Board LED.\n#define LED 13\nvoid pinWrite(int pin);\n",
    });
    const index = await indexTranslationUnit(access, "/blink/blink.ino", sketch, {
      cacheKey: "sketch",
      includeDirs: ["/blink"],
      libraryRoots: [],
    });

    expect(symbolAt(index, "/blink/blink.ino", "LED")?.kind).toBe("macro");
    expect(symbolAt(index, "/blink/blink.ino", "pinWrite", { call: true })?.location.path).toBe(
      "/blink/pins.h",
    );
  });
});
