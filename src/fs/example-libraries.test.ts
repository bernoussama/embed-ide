import { describe, expect, it } from "vite-plus/test";
import { EXAMPLE_LIBRARIES, missingExampleLibraries } from "./example-libraries.ts";

describe("example library requirements", () => {
  const required = EXAMPLE_LIBRARIES["oled-hello"]!;

  it("returns every declared library when nothing is installed", () => {
    expect(missingExampleLibraries(required, []).map((spec) => spec.name)).toEqual([
      "Adafruit SSD1306",
      "Adafruit GFX Library",
      "Adafruit BusIO",
    ]);
  });

  it("skips libraries installed under their versioned folder name", () => {
    expect(
      missingExampleLibraries(required, [
        "Adafruit_SSD1306-2.5.18",
        "Adafruit_GFX_Library-1.11.11",
        "Adafruit_BusIO-1.17.4",
        "Some_Other_Library-1.0.0",
      ]),
    ).toEqual([]);
  });

  it("reports only the libraries that are still missing", () => {
    expect(
      missingExampleLibraries(required, ["Adafruit_SSD1306-2.5.18"]).map((spec) => spec.name),
    ).toEqual(["Adafruit GFX Library", "Adafruit BusIO"]);
  });
});
