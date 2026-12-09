import { describe, expect, it } from "vite-plus/test";
import {
  indexImportedFolderFiles,
  readImportedFolderFiles,
  readImportedSingleFiles,
} from "./imported-files.ts";

function makeFakeFile(
  name: string,
  content: string | Uint8Array,
  webkitRelativePath?: string,
): File {
  const payload = typeof content === "string" ? content : new Uint8Array(content);
  const file = new File([payload as BlobPart], name, { type: "text/plain" });
  if (webkitRelativePath !== undefined) {
    Object.defineProperty(file, "webkitRelativePath", {
      value: webkitRelativePath,
      configurable: true,
    });
  }
  return file;
}

describe("imported-files", () => {
  it("strips single top-level folder prefix and skips .git metadata", async () => {
    const result = await readImportedFolderFiles([
      makeFakeFile("HEAD", "ref: refs/heads/main\n", "rover/.git/HEAD"),
      makeFakeFile("rover.ino", "void setup() {}\n", "rover/rover.ino"),
      makeFakeFile("pins.h", "#pragma once\n", "rover/include/pins.h"),
    ]);

    expect(result.rootName).toBe("rover");
    expect(result.skippedCount).toBe(1);
    expect([...result.files.entries()]).toEqual([
      ["/rover.ino", "void setup() {}\n"],
      ["/include/pins.h", "#pragma once\n"],
    ]);
  });

  it("ignores heavy build/dependency directories except .pio/libdeps without ignoring filenames like target.h", () => {
    const indexed = indexImportedFolderFiles([
      makeFakeFile("HEAD", "ref: refs/heads/main\n", "app/.git/HEAD"),
      makeFakeFile("index.js", "console.log(1);", "app/node_modules/pkg/index.js"),
      makeFakeFile("main.o", "obj", "app/.pio/build/uno/main.o"),
      makeFakeFile("integrity.dat", "ok", "app/.pio/libdeps/uno/integrity.dat"),
      makeFakeFile(
        "AccelStepper.h",
        "class AccelStepper {};",
        "app/.pio/libdeps/uno/AccelStepper/src/AccelStepper.h",
      ),
      makeFakeFile("HEAD", "bad", "app/.pio/libdeps/uno/AccelStepper/.git/HEAD"),
      makeFakeFile("lib.rs", "fn main() {}", "app/target/debug/lib.rs"),
      makeFakeFile("mod.py", "x = 1", "app/.venv/lib/mod.py"),
      makeFakeFile("mod.cpython.pyc", "pyc", "app/__pycache__/mod.cpython.pyc"),
      makeFakeFile(".DS_Store", "junk", "app/.DS_Store"),
      makeFakeFile("target.h", "#define TARGET_UNO 1\n", "app/include/target.h"),
      makeFakeFile("app.ino", "void setup() {}\n", "app/app.ino"),
    ]);

    expect(indexed.rootName).toBe("app");
    expect(indexed.skippedCount).toBe(8);
    expect(indexed.truncatedCount).toBe(0);
    expect([...indexed.files.keys()]).toEqual([
      "/.pio/libdeps/uno/integrity.dat",
      "/.pio/libdeps/uno/AccelStepper/src/AccelStepper.h",
      "/include/target.h",
      "/app.ino",
    ]);
  });

  it("enforces maxFiles truncation cleanly", () => {
    const files = Array.from({ length: 5 }, (_, i) =>
      makeFakeFile(`f${i}.h`, `#define F${i}\n`, `proj/f${i}.h`),
    );
    const indexed = indexImportedFolderFiles(files, { maxFiles: 3 });

    expect(indexed.files.size).toBe(3);
    expect(indexed.truncatedCount).toBe(2);
  });

  it("imports single text files and rejects binary single files", async () => {
    const imported = await readImportedSingleFiles(
      [makeFakeFile("sensor.h", "#define SENSOR_PIN 4\n")],
      "/blink-avr",
    );

    expect([...imported.entries()]).toEqual([["/blink-avr/sensor.h", "#define SENSOR_PIN 4\n"]]);

    await expect(
      readImportedSingleFiles(
        [makeFakeFile("bad.bin", new Uint8Array([0x41, 0x00, 0x42]))],
        "/blink-avr",
      ),
    ).rejects.toThrow(/binary/i);
  });
});
