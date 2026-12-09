import { describe, expect, it } from "vite-plus/test";
import { parseCompilerProblems } from "./arduino-cli.ts";
import { findMissingLibrary } from "./library-suggestions.ts";

describe("missing library suggestions", () => {
  const problems = parseCompilerProblems(
    "/src/main.cpp:1:10: fatal error: AccelStepper.h: No such file or directory\n",
  );

  it("prefills a library search from a missing header", () => {
    expect(findMissingLibrary(problems, [], ["/src/main.cpp"])).toBe("AccelStepper");
  });

  it("skips declared, installed, and project-local headers", () => {
    expect(findMissingLibrary(problems, ["waspinator/AccelStepper@^1.64"], [])).toBeNull();
    expect(findMissingLibrary(problems, ["AccelStepper-1.64.0"], [])).toBeNull();
    expect(findMissingLibrary(problems, [], ["/include/AccelStepper.h"])).toBeNull();
  });
});
