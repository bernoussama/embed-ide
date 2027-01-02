import { EXAMPLE_LIBRARIES } from "../fs/example-libraries.ts";
import { STARTER_FILES, STARTER_WORKSPACE_ID } from "../fs/starter-files.ts";
import type { EditableWorkspace } from "../fs/workspace.ts";

export const PREBUILT_FQBN = "arduino:avr:uno";

/** Sketch source of each example with a committed prebuilt/<name>.hex, by folder name. */
export const PREBUILT_SKETCHES: ReadonlyMap<string, string> = new Map(
  [...STARTER_FILES].flatMap(([path, source]): Array<[string, string]> => {
    const name = /^\/([^/]+)\/\1\.ino$/.exec(path)?.[1];
    return name && !name.includes("esp32") ? [[name, source]] : [];
  }),
);

export interface PrebuiltQuery {
  workspace: Pick<EditableWorkspace, "id" | "readFileText">;
  /** Every file in the workspace. */
  paths: readonly string[];
  /** Open editors, whose text may not be saved yet. */
  tabs: readonly { path: string; content: string }[];
  sketchDir: string;
  fqbn: string;
}

/**
 * The example whose prebuilt program is exactly what a build would give now, or null once
 * anything that goes into that build was changed. diagram.json doesn't go into it.
 */
export async function findPrebuiltExample(query: PrebuiltQuery): Promise<string | null> {
  const { workspace, paths, tabs, sketchDir, fqbn } = query;
  const name = sketchDir.slice(1);
  const source = PREBUILT_SKETCHES.get(name);
  if (workspace.id !== STARTER_WORKSPACE_ID || fqbn !== PREBUILT_FQBN || source === undefined)
    return null;
  // Installed libraries can be edited or be another version than the prebuilt program has.
  if (EXAMPLE_LIBRARIES[name] && paths.some((path) => path.startsWith("/libraries/"))) return null;
  const sketchPath = `${sketchDir}/${name}.ino`;
  const inputs = paths.filter(
    (path) => path.startsWith(`${sketchDir}/`) && path !== `${sketchDir}/diagram.json`,
  );
  if (inputs.length !== 1 || inputs[0] !== sketchPath) return null;
  const tab = tabs.find(({ path }) => path === sketchPath);
  if (tab && tab.content !== source) return null;
  const saved = await workspace.readFileText(sketchPath).catch(() => null);
  return saved === source ? name : null;
}
