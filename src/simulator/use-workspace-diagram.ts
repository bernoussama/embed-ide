import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DocumentSession } from "../editor/document-session.ts";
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

// Reads and writes use the editor queue, including when the same diagram is open as JSON.
export class DiagramSession {
  #version = 0;
  #unsaved = false;
  readonly #documents: Pick<DocumentSession, "read" | "replace">;
  constructor(documents: Pick<DocumentSession, "read" | "replace">) {
    this.#documents = documents;
  }
  cancel() {
    this.#version++;
  }
  async load(path: string | null, publish: (state: Loaded) => void) {
    if (this.#unsaved) return;
    const version = ++this.#version;
    if (!path) {
      publish(DEFAULT);
      return;
    }
    let state: Loaded;
    try {
      state = {
        diagram: parseDiagram(await this.#documents.read(path)),
        source: path,
        error: null,
        saveError: null,
      };
    } catch (error) {
      state = { ...DEFAULT, error: error instanceof Error ? error.message : String(error) };
    }
    if (version === this.#version) publish(state);
  }
  async save(
    target: string,
    diagram: Diagram,
    publish: (state: Loaded) => void,
    onSaved: (path: string) => void,
  ) {
    const version = ++this.#version;
    this.#unsaved = true;
    const state = { diagram, source: target, error: null, saveError: null };
    publish(state);
    try {
      await this.#documents.replace(target, serializeDiagram(diagram));
    } catch (error) {
      if (version === this.#version)
        publish({
          ...state,
          source: target + " (unsaved)",
          saveError: error instanceof Error ? error.message : String(error),
        });
      return;
    }
    if (version !== this.#version) return;
    this.#unsaved = false;
    onSaved(target);
  }
}

/**
 * Loads the sketch's diagram.json (next to the sketch, else at the workspace root) and falls
 * back to the default diagram. Re-reads when `reloadKey` changes, e.g. after a build.
 * Only `update` writes; loading never creates a file. `onSaved` runs after a successful write
 * (e.g. to refresh the file tree).
 */
export function useWorkspaceDiagram(
  documents: DocumentSession,
  filePaths: readonly string[],
  sketchDir: string,
  enabled: boolean,
  reloadKey: unknown,
  onSaved: (path: string) => void,
): WorkspaceDiagram {
  const [loaded, setLoaded] = useState<Loaded>(DEFAULT);
  const path = findDiagramPath(filePaths, sketchDir);
  const session = useMemo(() => new DiagramSession(documents), [documents, sketchDir]);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  useEffect(() => {
    setLoaded(DEFAULT);
    return () => session.cancel();
  }, [session]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void session.load(path, (state) => {
      if (!cancelled) setLoaded(state);
    });
    return () => {
      cancelled = true;
    };
  }, [session, path, enabled, reloadKey]);
  const update = useCallback(
    (next: Diagram) => {
      const target = path && !loaded.error ? path : diagramPathFor(sketchDir);
      void session.save(target, next, setLoaded, (p) => onSavedRef.current(p));
    },
    [session, path, sketchDir, loaded.error],
  );

  return { ...loaded, update };
}
