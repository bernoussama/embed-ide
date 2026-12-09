import { useCallback, useEffect, useRef, useState } from "react";
import type { EditableWorkspace } from "../fs/workspace.ts";
import {
  DEFAULT_DIAGRAM,
  diagramPathFor,
  findDiagramPath,
  parseDiagram,
  serializeDiagram,
  type Diagram,
} from "./diagram.ts";

export interface WorkspaceDiagram {
  diagram: Diagram;
  /** "default" or the workspace path of the diagram.json in use. */
  source: string;
  error: string | null;
  /** Set when the last edit could not be written; the edit is kept in memory. */
  saveError: string | null;
  /** Applies a user edit and writes it to diagram.json next to the sketch. */
  update: (next: Diagram) => void;
}

type Loaded = Pick<WorkspaceDiagram, "diagram" | "source" | "error" | "saveError">;

const DEFAULT: Loaded = {
  diagram: DEFAULT_DIAGRAM,
  source: "default",
  error: null,
  saveError: null,
};

/**
 * Loads the sketch's diagram.json (next to the sketch, else at the workspace root) and falls
 * back to the default diagram. Re-reads when `reloadKey` changes, e.g. after a build.
 * Only `update` writes; loading never creates a file. `onSaved` runs after a successful write
 * (e.g. to refresh the file tree).
 */
export function useWorkspaceDiagram(
  workspace: EditableWorkspace,
  filePaths: readonly string[],
  sketchDir: string,
  enabled: boolean,
  reloadKey: unknown,
  onSaved: (path: string) => void,
): WorkspaceDiagram {
  const [loaded, setLoaded] = useState<Loaded>(DEFAULT);
  const path = findDiagramPath(filePaths, sketchDir);
  /** Sketch whose last edit failed to save; its in-memory diagram must not be replaced by a reload. */
  const unsavedIn = useRef<string | null>(null);
  const sketchKey = `${workspace.id}:${sketchDir}`;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    if (!enabled || unsavedIn.current === sketchKey) return;
    if (!path) {
      setLoaded(DEFAULT);
      return;
    }
    let cancelled = false;
    void workspace
      .readFileText(path)
      .then((text): Loaded => ({
        diagram: parseDiagram(text),
        source: path,
        error: null,
        saveError: null,
      }))
      .catch((error: unknown): Loaded => ({
        ...DEFAULT,
        error: error instanceof Error ? error.message : String(error),
      }))
      .then((next) => {
        if (!cancelled) setLoaded(next);
      });
    return () => {
      cancelled = true;
    };
  }, [workspace, path, enabled, reloadKey, sketchKey]);

  const update = useCallback(
    (next: Diagram) => {
      // Edits to the default diagram (or an unreadable one) start a diagram.json next to the sketch.
      const target = path && !loaded.error ? path : diagramPathFor(sketchDir);
      setLoaded({ diagram: next, source: target, error: null, saveError: null });
      workspace
        .writeFileText(target, serializeDiagram(next))
        .then(() => onSavedRef.current(target))
        .catch((error: unknown) => {
          unsavedIn.current = sketchKey;
          const message = error instanceof Error ? error.message : String(error);
          setLoaded((s) => ({ ...s, source: `${target} (unsaved)`, saveError: message }));
        });
    },
    [workspace, path, sketchDir, sketchKey, loaded.error],
  );

  return { ...loaded, update };
}
