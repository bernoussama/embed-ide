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

export const PROTECTED_DIR_NAMES = new Set([".git"]);

export const IGNORED_WORKSPACE_DIR_NAMES = new Set([
  ".git",
  "node_modules",
  ".pio",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  ".cloudflare",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".parcel-cache",
  "target",
  ".idea",
]);

export const IGNORED_FILE_NAMES = new Set([".DS_Store", "Thumbs.db"]);

export const MAX_IMPORTED_FILES = 5_000;
export const MAX_TREE_DEPTH = 12;
export const MAX_EDITOR_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_SINGLE_FILE_IMPORT_BYTES = 10 * 1024 * 1024;

const textDecoder = new TextDecoder();

export function normalizeWorkspacePath(raw: string): string {
  const parts = raw.split("/").filter((p) => p.length > 0 && p !== ".");
  for (const part of parts) {
    if (part === "..") {
      throw new Error(`Invalid workspace path: ${raw}`);
    }
  }
  return "/" + parts.join("/");
}

export function hasProtectedGitSegment(parts: readonly string[]): boolean {
  return parts.some((segment) => PROTECTED_DIR_NAMES.has(segment));
}

export function hasIgnoredDirSegment(dirParts: readonly string[]): boolean {
  return dirParts.some((segment) => IGNORED_WORKSPACE_DIR_NAMES.has(segment));
}

export function isIgnoredImportDirPath(dirParts: readonly string[]): boolean {
  for (let i = 0; i < dirParts.length; i += 1) {
    const segment = dirParts[i]!;
    if (segment === ".pio") {
      // Preserve pre-downloaded PlatformIO libraries under .pio/libdeps/<env>/
      // while skipping .pio/build/ and other ephemeral PlatformIO state.
      if (dirParts[i + 1] === "libdeps") {
        continue;
      }
      return true;
    }
    if (IGNORED_WORKSPACE_DIR_NAMES.has(segment)) {
      return true;
    }
  }
  return false;
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export function assertTextReadableBytes(
  path: string,
  bytes: Uint8Array,
  totalSize?: number,
  maxBytes = MAX_EDITOR_FILE_BYTES,
): void {
  const effectiveSize = totalSize ?? bytes.byteLength;
  if (effectiveSize > maxBytes) {
    throw new Error(
      `File is too large to open as text (${formatByteSize(effectiveSize)} > ${formatByteSize(maxBytes)}): ${path}`,
    );
  }
  const scanLimit = Math.min(bytes.byteLength, 8192);
  for (let i = 0; i < scanLimit; i += 1) {
    if (bytes[i] === 0) {
      throw new Error(`Binary file cannot be opened as text: ${path}`);
    }
  }
}

export async function readBlobAsSafeText(
  path: string,
  blob: Blob,
  maxBytes = MAX_EDITOR_FILE_BYTES,
): Promise<string> {
  if (blob.size > maxBytes) {
    throw new Error(
      `File is too large to open as text (${formatByteSize(blob.size)} > ${formatByteSize(maxBytes)}): ${path}`,
    );
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assertTextReadableBytes(path, bytes, blob.size, maxBytes);
  return textDecoder.decode(bytes);
}
