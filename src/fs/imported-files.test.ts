import { describe, expect, it } from "vitest";
import { readImportedFolderFiles, readImportedSingleFiles } from "./imported-files.ts";

function makeFakeFile(name: string, content: string, webkitRelativePath?: string): File {
  const file = new File([content], name, { type: "text/plain" });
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

  it("imports single files into the target workspace directory", async () => {
    const imported = await readImportedSingleFiles(
      [makeFakeFile("sensor.h", "#define SENSOR_PIN 4\n")],
      "/blink-avr",
    );

    expect([...imported.entries()]).toEqual([
      ["/blink-avr/sensor.h", "#define SENSOR_PIN 4\n"],
    ]);
  });
});
