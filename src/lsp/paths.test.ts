import { describe, expect, it } from "vite-plus/test";
import { CLANGD_ARGS, clangdConfigYaml, uriToPath, workspacePathToUri } from "./paths.ts";

describe("clangd paths", () => {
  it("maps editor paths onto the guest /workspace mount and back", () => {
    expect(workspacePathToUri("/src/main.cpp")).toBe("file:///workspace/src/main.cpp");
    expect(workspacePathToUri("/workspace-demo/main.cpp")).toBe(
      "file:///workspace/workspace-demo/main.cpp",
    );
    expect(workspacePathToUri("/workspace/src/main.cpp")).toBe(
      "file:///workspace/workspace/src/main.cpp",
    );
    expect(uriToPath("file:///workspace/workspace/src/main.cpp")).toBe("/workspace/src/main.cpp");
    expect(uriToPath("file:///workspace/src/main.cpp")).toBe("/src/main.cpp");
    expect(uriToPath("file:///opt/toolchains/cores/Arduino.h")).toBe(
      "/opt/toolchains/cores/Arduino.h",
    );
    expect(uriToPath("file:///workspace/src/a%20b.h")).toBe("/src/a b.h");
  });

  it("writes a config that skips the background index and adds include dirs", () => {
    const yaml = clangdConfigYaml(
      ["/workspace/src", "/workspace/lib/Stepper/src"],
      "/opt/toolchains/avr-g++",
    );
    expect(yaml).toContain("Background: Skip");
    expect(yaml).toContain("-I/workspace/lib/Stepper/src");
    expect(yaml).toContain("Compiler: /opt/toolchains/avr-g++");
    expect(CLANGD_ARGS).toContain("--background-index=0");
    expect(CLANGD_ARGS).toContain("--clang-tidy=0");
  });
});
