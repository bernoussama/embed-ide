import {
  hasProtectedGitSegment,
  IGNORED_FILE_NAMES,
  isIgnoredImportDirPath,
  MAX_IMPORTED_FILES,
  MAX_SINGLE_FILE_IMPORT_BYTES,
  normalizeWorkspacePath,
  readBlobAsSafeText,
} from "./workspace.ts";

export interface IndexedImportedFolder {
  rootName: string;
  files: Map<string, File>;
  skippedCount: number;
  truncatedCount: number;
}

export interface ImportedFolderResult {
  rootName: string;
  files: Map<string, string>;
  skippedCount: number;
}

function getRelativePath(file: File): string {
  const withRel = file as File & { webkitRelativePath?: string };
  return withRel.webkitRelativePath && withRel.webkitRelativePath.length > 0
    ? withRel.webkitRelativePath
    : file.name;
}

export function indexImportedFolderFiles(
  fileList: Iterable<File>,
  options?: { maxFiles?: number },
): IndexedImportedFolder {
  const maxFiles = options?.maxFiles ?? MAX_IMPORTED_FILES;
  const rawEntries: Array<{ parts: string[]; file: File }> = [];
  const topRoots = new Set<string>();
  let skippedCount = 0;
  let truncatedCount = 0;

  for (const file of fileList) {
    const rel = getRelativePath(file);
    const parts = rel.split(/[\\/]/).filter((seg) => seg.length > 0 && seg !== ".");
    if (parts.length === 0) continue;

    const dirParts = parts.slice(0, -1);
    const fileName = parts[parts.length - 1]!;
    if (
      hasProtectedGitSegment(parts) ||
      isIgnoredImportDirPath(dirParts) ||
      IGNORED_FILE_NAMES.has(fileName)
    ) {
      skippedCount += 1;
      continue;
    }

    if (topRoots.size < 2 && parts[0]) {
      topRoots.add(parts[0]);
    }

    if (rawEntries.length >= maxFiles) {
      truncatedCount += 1;
      continue;
    }

    rawEntries.push({ parts, file });
  }

  const singleTopRoot = topRoots.size === 1 ? [...topRoots][0]! : null;
  const rootName = singleTopRoot ?? "Imported Folder";

  const files = new Map<string, File>();
  for (const { parts, file } of rawEntries) {
    const strippedParts =
      singleTopRoot && parts.length > 1 ? parts.slice(1) : parts;
    const wsPath = normalizeWorkspacePath(strippedParts.join("/"));
    files.set(wsPath, file);
  }

  return { rootName, files, skippedCount, truncatedCount };
}

export async function readImportedFolderFiles(
  fileList: Iterable<File>,
): Promise<ImportedFolderResult> {
  const indexed = indexImportedFolderFiles(fileList);
  const files = new Map<string, string>();
  let skippedCount = indexed.skippedCount + indexed.truncatedCount;

  for (const [wsPath, file] of indexed.files.entries()) {
    try {
      files.set(wsPath, await readBlobAsSafeText(wsPath, file));
    } catch {
      skippedCount += 1;
    }
  }

  return { rootName: indexed.rootName, files, skippedCount };
}

export async function readImportedSingleFiles(
  fileList: Iterable<File>,
  targetDir = "/",
): Promise<Map<string, string>> {
  const base = targetDir === "/" ? "" : normalizeWorkspacePath(targetDir);
  const files = new Map<string, string>();
  for (const file of fileList) {
    const rawParts = file.name.split(/[\\/]/).filter((seg) => seg.length > 0 && seg !== ".");
    if (rawParts.length === 0 || hasProtectedGitSegment(rawParts)) continue;
    const cleanName = rawParts[rawParts.length - 1]!;
    if (!cleanName || IGNORED_FILE_NAMES.has(cleanName)) continue;
    const wsPath = normalizeWorkspacePath(`${base}/${cleanName}`);
    files.set(wsPath, await readBlobAsSafeText(wsPath, file, MAX_SINGLE_FILE_IMPORT_BYTES));
  }
  return files;
}

export function downloadTextFile(filename: string, content: string): void {
  downloadFile(filename, new Blob([content], { type: "text/plain;charset=utf-8" }));
}

export function downloadFile(filename: string, blob: Blob): void {
  if (typeof document === "undefined") return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
