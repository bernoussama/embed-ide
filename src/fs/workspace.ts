import type { Fs } from "unkernel/web";

export interface WorkspaceEntry {
  path: string;
  name: string;
  type: "file" | "dir";
  children?: WorkspaceEntry[];
}

export interface EditableWorkspace {
  readonly id: string;
  readonly label: string;
  readonly isLocal: boolean;
  listTree(): Promise<WorkspaceEntry[]>;
  readFileText(path: string): Promise<string>;
  writeFileText(path: string, content: string): Promise<void>;
  createFile(path: string, content?: string): Promise<void>;
  createDir(path: string): Promise<void>;
  deletePath(path: string): Promise<void>;
  watch?(onChange: (paths: string[]) => void): () => void;
  dispose?(): void;
}

export interface WorkspaceBackend extends EditableWorkspace {
  readonly fs: Fs;
}

export function normalizeWorkspacePath(raw: string): string {
  const parts = raw.split("/").filter((p) => p.length > 0 && p !== ".");
  for (const part of parts) {
    if (part === "..") {
      throw new Error(`Invalid workspace path: ${raw}`);
    }
  }
  return "/" + parts.join("/");
}
