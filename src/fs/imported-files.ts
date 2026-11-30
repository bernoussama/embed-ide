import { normalizeWorkspacePath } from "./workspace.ts";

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

function hasProtectedGitSegment(relPath: string): boolean {
  return relPath
    .split(/[\\/]/)
    .filter(Boolean)
    .some((seg) => seg === ".git");
}

export async function readImportedFolderFiles(
  fileList: Iterable<File>,
): Promise<ImportedFolderResult> {
  const rawEntries: Array<{ parts: string[]; file: File }> = [];
  let skippedCount = 0;

  for (const file of fileList) {
    const rel = getRelativePath(file);
    if (hasProtectedGitSegment(rel)) {
      skippedCount += 1;
      continue;
    }
    const parts = rel.split(/[\\/]/).filter(Boolean);
    if (parts.length === 0) continue;
    rawEntries.push({ parts, file });
  }

  const topRoots = new Set(rawEntries.map((e) => e.parts[0]!).filter(Boolean));
  const singleTopRoot = topRoots.size === 1 ? [...topRoots][0]! : null;
  const rootName = singleTopRoot ?? "Imported Folder";

  const files = new Map<string, string>();
  for (const { parts, file } of rawEntries) {
    const strippedParts =
      singleTopRoot && parts.length > 1 ? parts.slice(1) : parts;
    const wsPath = normalizeWorkspacePath(strippedParts.join("/"));
    files.set(wsPath, await file.text());
  }

  return { rootName, files, skippedCount };
}

export async function readImportedSingleFiles(
  fileList: Iterable<File>,
  targetDir = "/",
): Promise<Map<string, string>> {
  const base = targetDir === "/" ? "" : normalizeWorkspacePath(targetDir);
  const files = new Map<string, string>();
  for (const file of fileList) {
    if (hasProtectedGitSegment(file.name)) continue;
    const cleanName = file.name.replace(/^[/\\]+/, "");
    if (!cleanName) continue;
    const wsPath = normalizeWorkspacePath(`${base}/${cleanName}`);
    files.set(wsPath, await file.text());
  }
  return files;
}

export function downloadTextFile(filename: string, content: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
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
