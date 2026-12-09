import type { CompilerProblem } from "./arduino-cli.ts";
import { parseLibDepSpec } from "./platformio-libdeps.ts";

function libraryKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/-\d+(?:\.\d+)+(?:-.*)?$/, "")
    .replace(/[^a-z0-9]/g, "")
    .replace(/library$/, "");
}

export function findMissingLibrary(
  problems: readonly CompilerProblem[],
  dependencies: readonly string[],
  projectPaths: readonly string[],
): string | null {
  const declared = new Set(
    dependencies.flatMap((dependency) => {
      const spec = parseLibDepSpec(dependency);
      const name =
        spec.kind === "registry"
          ? spec.name
          : spec.kind === "github"
            ? spec.repo
            : spec.kind === "local"
              ? spec.targetPath.split("/").at(-1)
              : spec.nameHint;
      return [name, spec.alias].filter((value): value is string => Boolean(value)).map(libraryKey);
    }),
  );

  for (const problem of problems) {
    if (problem.severity !== "error") continue;
    const match = /^([a-z0-9_.+-]+)\.(?:h|hpp): No such file or directory$/i.exec(problem.message);
    if (!match || declared.has(libraryKey(match[1]!))) continue;
    const header = problem.message.slice(0, problem.message.indexOf(":"));
    if (!projectPaths.some((path) => path.endsWith(`/${header}`))) return match[1]!;
  }
  return null;
}
