export interface ExampleLibrarySpec {
  /** Library name as it appears in the Arduino Library Index. */
  name: string;
  version: string;
}

/** Libraries installed automatically before building the built-in Examples sketches. */
export const EXAMPLE_LIBRARIES: Readonly<Record<string, readonly ExampleLibrarySpec[]>> = {
  "servo-sweep": [{ name: "Servo", version: "1.3.0" }],
  "neopixel-rainbow": [{ name: "Adafruit NeoPixel", version: "1.16.0" }],
  "lcd-hello": [{ name: "LiquidCrystal_I2C", version: "2.0.0" }],
  "oled-hello": [
    { name: "Adafruit SSD1306", version: "2.5.18" },
    { name: "Adafruit GFX Library", version: "2.0.1" },
    { name: "Adafruit BusIO", version: "1.17.4" },
  ],
};

function libraryNameSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, "_");
}

function installedNameSlug(dirName: string): string {
  return dirName.toLowerCase().replace(/-\d+(?:\.\d+)+(?:-.*)?$/, "");
}

/** Returns the declared libraries that have no matching folder under /libraries. */
export function missingExampleLibraries(
  required: readonly ExampleLibrarySpec[],
  installedDirNames: readonly string[],
): ExampleLibrarySpec[] {
  const installed = new Set(installedDirNames.map(installedNameSlug));
  return required.filter((spec) => !installed.has(libraryNameSlug(spec.name)));
}
