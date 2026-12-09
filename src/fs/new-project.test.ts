import { describe, expect, it } from "vite-plus/test";
import { createNewProjectFiles, PLATFORMIO_PROJECT_PRESETS } from "./new-project.ts";
import { parsePlatformIOIni, mapPlatformIOBoardToFqbn } from "../toolchain/platformio.ts";

describe("new project templates", () => {
  it("creates a matching Arduino sketch directory", () => {
    const files = createNewProjectFiles({
      name: "Motor controller",
      kind: "arduino",
      fqbn: "arduino:avr:nano",
    });
    expect(files.get("Motor_controller/Motor_controller.ino")).toContain("void setup()");
    expect(files.get("Motor_controller/sketch.yaml")).toBe("default_fqbn: arduino:avr:nano\n");
  });
  it("generates a PlatformIO project for each preset with its exact board", () => {
    expect(PLATFORMIO_PROJECT_PRESETS).toHaveLength(5);
    for (const board of PLATFORMIO_PROJECT_PRESETS) {
      const files = createNewProjectFiles({
        name: "project",
        kind: "platformio",
        fqbn: board.fqbn,
      });
      const env = parsePlatformIOIni(files.get("platformio.ini")!).environments[0]!;
      expect(mapPlatformIOBoardToFqbn(env.board, env.platform).fqbn).toBe(board.fqbn);
      expect(files.get("src/main.cpp")).toContain("void setup()");
    }
  });
  it("rejects unsafe project names", () => {
    expect(() =>
      createNewProjectFiles({ name: "../evil", kind: "arduino", fqbn: "arduino:avr:uno" }),
    ).toThrow();
  });
});
