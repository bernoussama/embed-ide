import {
  FS_DEFAULT_OWNER,
  FsError,
  type Fs,
  type FsAttr,
  type FsDirEntry,
  type FsFile,
  type FsOpenFlags,
  type FsSetAttr,
} from "unkernel/web";
import {
  assertTextReadableBytes,
  hasProtectedGitSegment,
  IGNORED_WORKSPACE_DIR_NAMES,
  normalizeWorkspacePath,
  readBlobAsSafeText,
  type WorkspaceBackend,
  type WorkspaceEntry,
} from "./workspace.ts";

interface OverlayEntry {
  data: Uint8Array;
  mtimeMs: number;
}

function isOverlayEntry(entry: File | OverlayEntry): entry is OverlayEntry {
  return !(entry instanceof Blob);
}

function splitPath(normalizedPath: string): string[] {
  if (normalizedPath === "/") return [];
  return normalizedPath.slice(1).split("/");
}

function parentOf(normalizedPath: string): string {
  const idx = normalizedPath.lastIndexOf("/");
  return idx <= 0 ? "/" : normalizedPath.slice(0, idx);
}

function baseNameOf(normalizedPath: string): string {
  const idx = normalizedPath.lastIndexOf("/");
  return idx < 0 ? normalizedPath : normalizedPath.slice(idx + 1);
}

class ReadOnlyBlobFile implements FsFile {
  readonly #file: File;

  constructor(file: File) {
    this.#file = file;
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    if (offset < 0 || length <= 0 || offset >= this.#file.size) {
      return new Uint8Array(0);
    }
    const end = Math.min(this.#file.size, offset + length);
    const buf = await this.#file.slice(offset, end).arrayBuffer();
    return new Uint8Array(buf);
  }

  getattr(): FsAttr {
    return {
      type: "file",
      mode: 0o644,
      size: this.#file.size,
      mtimeMs: this.#file.lastModified,
      ctimeMs: this.#file.lastModified,
      atimeMs: this.#file.lastModified,
      uid: FS_DEFAULT_OWNER,
      gid: FS_DEFAULT_OWNER,
    };
  }
}

class ReadOnlyOverlayFile implements FsFile {
  readonly #entry: OverlayEntry;

  constructor(entry: OverlayEntry) {
    this.#entry = entry;
  }

  read(offset: number, length: number): Uint8Array {
    if (offset < 0 || length <= 0 || offset >= this.#entry.data.length) {
      return new Uint8Array(0);
    }
    const end = Math.min(this.#entry.data.length, offset + length);
    return this.#entry.data.slice(offset, end);
  }

  getattr(): FsAttr {
    return {
      type: "file",
      mode: 0o644,
      size: this.#entry.data.length,
      mtimeMs: this.#entry.mtimeMs,
      ctimeMs: this.#entry.mtimeMs,
      atimeMs: this.#entry.mtimeMs,
      uid: FS_DEFAULT_OWNER,
      gid: FS_DEFAULT_OWNER,
    };
  }
}

class WritableOverlayFile implements FsFile {
  readonly #append: boolean;
  readonly #onCommit: (entry: OverlayEntry) => void;
  #entry: OverlayEntry;
  #dirty: boolean;

  constructor(
    initial: OverlayEntry,
    append: boolean,
    dirty: boolean,
    onCommit: (entry: OverlayEntry) => void,
  ) {
    this.#entry = {
      data: initial.data,
      mtimeMs: initial.mtimeMs,
    };
    this.#append = append;
    this.#dirty = dirty;
    this.#onCommit = onCommit;
  }

  read(offset: number, length: number): Uint8Array {
    if (offset < 0 || length <= 0 || offset >= this.#entry.data.length) {
      return new Uint8Array(0);
    }
    const end = Math.min(this.#entry.data.length, offset + length);
    return this.#entry.data.slice(offset, end);
  }

  write(offset: number, chunk: Uint8Array): number {
    const writeAt = this.#append ? this.#entry.data.length : Math.max(0, offset);
    const needed = writeAt + chunk.length;
    if (needed > this.#entry.data.length) {
      const grown = new Uint8Array(needed);
      grown.set(this.#entry.data);
      this.#entry.data = grown;
    }
    this.#entry.data.set(chunk, writeAt);
    this.#entry.mtimeMs = Date.now();
    this.#dirty = true;
    return chunk.length;
  }

  getattr(): FsAttr {
    return {
      type: "file",
      mode: 0o644,
      size: this.#entry.data.length,
      mtimeMs: this.#entry.mtimeMs,
      ctimeMs: this.#entry.mtimeMs,
      atimeMs: this.#entry.mtimeMs,
      uid: FS_DEFAULT_OWNER,
      gid: FS_DEFAULT_OWNER,
    };
  }

  setattr(attr: FsSetAttr): void {
    if (attr.size !== undefined && attr.size !== this.#entry.data.length) {
      const next = new Uint8Array(attr.size);
      next.set(this.#entry.data.subarray(0, Math.min(this.#entry.data.length, attr.size)));
      this.#entry.data = next;
      this.#dirty = true;
    }
    if (attr.mtimeMs !== undefined) {
      this.#entry.mtimeMs = attr.mtimeMs;
    }
  }

  fsync(): void {
    if (!this.#dirty) return;
    this.#onCommit({
      data: this.#entry.data,
      mtimeMs: this.#entry.mtimeMs,
    });
    this.#dirty = false;
  }

  close(): void {
    this.fsync();
  }
}

export type ImportedFsMutation =
  | { type: "put-file"; path: string; data: File | Uint8Array; mtimeMs: number }
  | { type: "put-dir"; path: string }
  | { type: "delete"; paths: string[] };

export class ImportedFolderFs implements Fs, WorkspaceBackend {
  readonly id: string;
  readonly label: string;
  readonly isLocal = false;
  readonly fs: Fs = this;
  readonly #files = new Map<string, File | OverlayEntry>();
  readonly #dirs = new Set<string>(["/"]);
  readonly #children = new Map<string, Set<string>>([["/", new Set()]]);
  readonly #listeners = new Set<(paths: string[]) => void>();
  readonly #onMutation?: (mutation: ImportedFsMutation) => void;
  readonly #decoder = new TextDecoder();
  readonly #encoder = new TextEncoder();

  constructor(opts: {
    id: string;
    label: string;
    files: ReadonlyMap<string, File>;
    dirs?: Iterable<string>;
    onMutation?: (mutation: ImportedFsMutation) => void;
  }) {
    this.id = opts.id;
    this.label = opts.label;
    this.#onMutation = opts.onMutation;

    for (const [rawPath, file] of opts.files.entries()) {
      const p = normalizeWorkspacePath(rawPath);
      const parts = splitPath(p);
      if (parts.length === 0 || hasProtectedGitSegment(parts)) continue;
      this.#ensureDirHierarchy(parts.slice(0, -1));
      this.#files.set(p, file);
      this.#children.get(parentOf(p))?.add(parts[parts.length - 1]!);
    }

    if (opts.dirs) {
      for (const rawDir of opts.dirs) {
        const p = normalizeWorkspacePath(rawDir);
        const parts = splitPath(p);
        if (parts.length === 0 || hasProtectedGitSegment(parts)) continue;
        this.#ensureDirHierarchy(parts);
      }
    }
  }

  #notify(paths: string[]): void {
    for (const listener of this.#listeners) {
      listener(paths);
    }
  }

  #emitMutation(mutation: ImportedFsMutation): void {
    this.#onMutation?.(mutation);
  }

  #ensureDirHierarchy(dirParts: readonly string[]): string[] {
    const created: string[] = [];
    let cur = "/";
    for (const part of dirParts) {
      const next = cur === "/" ? `/${part}` : `${cur}/${part}`;
      this.#children.get(cur)?.add(part);
      if (!this.#dirs.has(next)) {
        this.#dirs.add(next);
        this.#children.set(next, new Set());
        created.push(next);
      }
      cur = next;
    }
    return created;
  }

  async getattr(rawPath: string): Promise<FsAttr> {
    const p = normalizeWorkspacePath(rawPath);
    const parts = splitPath(p);
    if (hasProtectedGitSegment(parts)) {
      throw new FsError("ENOENT", ".git is hidden");
    }
    if (this.#dirs.has(p)) {
      return {
        type: "dir",
        mode: 0o755,
        nlink: 2,
        uid: FS_DEFAULT_OWNER,
        gid: FS_DEFAULT_OWNER,
      };
    }
    const entry = this.#files.get(p);
    if (!entry) {
      throw new FsError("ENOENT", rawPath);
    }
    const size = isOverlayEntry(entry) ? entry.data.length : entry.size;
    const mtimeMs = isOverlayEntry(entry) ? entry.mtimeMs : entry.lastModified;
    return {
      type: "file",
      mode: 0o644,
      size,
      mtimeMs,
      ctimeMs: mtimeMs,
      atimeMs: mtimeMs,
      uid: FS_DEFAULT_OWNER,
      gid: FS_DEFAULT_OWNER,
    };
  }

  async readdir(rawPath: string): Promise<FsDirEntry[]> {
    const p = normalizeWorkspacePath(rawPath);
    const parts = splitPath(p);
    if (hasProtectedGitSegment(parts)) {
      throw new FsError("ENOENT", ".git is hidden");
    }
    if (this.#files.has(p)) {
      throw new FsError("ENOTDIR", rawPath);
    }
    const names = this.#children.get(p);
    if (!names) {
      throw new FsError("ENOENT", rawPath);
    }
    const entries: FsDirEntry[] = [];
    for (const name of names) {
      if (name === ".git") continue;
      const childPath = p === "/" ? `/${name}` : `${p}/${name}`;
      entries.push({
        name,
        type: this.#dirs.has(childPath) ? "dir" : "file",
      });
    }
    entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return entries;
  }

  async open(rawPath: string, flags: FsOpenFlags): Promise<FsFile> {
    const p = normalizeWorkspacePath(rawPath);
    const parts = splitPath(p);
    if (parts.length === 0 || this.#dirs.has(p)) {
      throw new FsError("EISDIR", rawPath);
    }
    if (hasProtectedGitSegment(parts)) {
      throw new FsError(flags.write ? "EACCES" : "ENOENT", ".git is protected");
    }
    const entry = this.#files.get(p);
    if (!entry) {
      throw new FsError("ENOENT", rawPath);
    }

    if (!flags.write) {
      return isOverlayEntry(entry) ? new ReadOnlyOverlayFile(entry) : new ReadOnlyBlobFile(entry);
    }

    let initial: OverlayEntry;
    if (flags.truncate) {
      initial = { data: new Uint8Array(0), mtimeMs: Date.now() };
      this.#files.set(p, initial);
      this.#emitMutation({
        type: "put-file",
        path: p,
        data: initial.data,
        mtimeMs: initial.mtimeMs,
      });
    } else if (isOverlayEntry(entry)) {
      initial = { data: entry.data.slice(), mtimeMs: entry.mtimeMs };
    } else {
      initial = {
        data: new Uint8Array(await entry.arrayBuffer()),
        mtimeMs: entry.lastModified,
      };
    }

    return new WritableOverlayFile(initial, flags.append, flags.truncate, (nextEntry) => {
      this.#files.set(p, nextEntry);
      this.#emitMutation({
        type: "put-file",
        path: p,
        data: nextEntry.data,
        mtimeMs: nextEntry.mtimeMs,
      });
      this.#notify([p]);
    });
  }

  async create(rawPath: string, _mode: number): Promise<FsFile> {
    const p = normalizeWorkspacePath(rawPath);
    const parts = splitPath(p);
    if (parts.length === 0) throw new FsError("EISDIR", rawPath);
    if (hasProtectedGitSegment(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    const parent = parentOf(p);
    if (this.#files.has(parent)) throw new FsError("ENOTDIR", parent);
    if (!this.#dirs.has(parent)) throw new FsError("ENOENT", parent);
    if (this.#dirs.has(p) || this.#files.has(p)) {
      throw new FsError("EEXIST", rawPath);
    }

    const initial: OverlayEntry = { data: new Uint8Array(0), mtimeMs: Date.now() };
    this.#files.set(p, initial);
    this.#children.get(parent)?.add(parts[parts.length - 1]!);
    this.#emitMutation({
      type: "put-file",
      path: p,
      data: initial.data,
      mtimeMs: initial.mtimeMs,
    });
    this.#notify([p]);

    return new WritableOverlayFile(initial, false, true, (nextEntry) => {
      this.#files.set(p, nextEntry);
      this.#emitMutation({
        type: "put-file",
        path: p,
        data: nextEntry.data,
        mtimeMs: nextEntry.mtimeMs,
      });
      this.#notify([p]);
    });
  }

  async mkdir(rawPath: string, _mode: number): Promise<void> {
    const p = normalizeWorkspacePath(rawPath);
    const parts = splitPath(p);
    if (parts.length === 0 || this.#dirs.has(p) || this.#files.has(p)) {
      throw new FsError("EEXIST", rawPath);
    }
    if (hasProtectedGitSegment(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    const parent = parentOf(p);
    if (this.#files.has(parent)) throw new FsError("ENOTDIR", parent);
    if (!this.#dirs.has(parent)) throw new FsError("ENOENT", parent);

    this.#dirs.add(p);
    this.#children.set(p, new Set());
    this.#children.get(parent)?.add(parts[parts.length - 1]!);
    this.#emitMutation({ type: "put-dir", path: p });
    this.#notify([p]);
  }

  async remove(rawPath: string, dir: boolean): Promise<void> {
    const p = normalizeWorkspacePath(rawPath);
    const parts = splitPath(p);
    if (parts.length === 0) throw new FsError("EBUSY", rawPath);
    if (hasProtectedGitSegment(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }

    if (this.#dirs.has(p)) {
      if (!dir) throw new FsError("EISDIR", rawPath);
      const kids = this.#children.get(p);
      if (kids && kids.size > 0) throw new FsError("ENOTEMPTY", rawPath);
      this.#dirs.delete(p);
      this.#children.delete(p);
      this.#children.get(parentOf(p))?.delete(parts[parts.length - 1]!);
      this.#emitMutation({ type: "delete", paths: [p] });
      this.#notify([p]);
      return;
    }

    if (this.#files.has(p)) {
      if (dir) throw new FsError("ENOTDIR", rawPath);
      this.#files.delete(p);
      this.#children.get(parentOf(p))?.delete(parts[parts.length - 1]!);
      this.#emitMutation({ type: "delete", paths: [p] });
      this.#notify([p]);
      return;
    }

    throw new FsError("ENOENT", rawPath);
  }

  async rename(fromRaw: string, toRaw: string): Promise<void> {
    const fromPath = normalizeWorkspacePath(fromRaw);
    const toPath = normalizeWorkspacePath(toRaw);
    const fromParts = splitPath(fromPath);
    const toParts = splitPath(toPath);

    if (fromParts.length === 0 || toParts.length === 0) {
      throw new FsError("EBUSY");
    }
    if (hasProtectedGitSegment(fromParts) || hasProtectedGitSegment(toParts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    if (fromPath === toPath) return;

    const fromIsDir = this.#dirs.has(fromPath);
    const fromIsFile = this.#files.has(fromPath);
    if (!fromIsDir && !fromIsFile) {
      throw new FsError("ENOENT", fromRaw);
    }
    if (fromIsDir && toPath.startsWith(`${fromPath}/`)) {
      throw new FsError("EINVAL", toRaw);
    }

    const toParent = parentOf(toPath);
    if (this.#files.has(toParent)) throw new FsError("ENOTDIR", toParent);
    if (!this.#dirs.has(toParent)) throw new FsError("ENOENT", toParent);

    if (this.#dirs.has(toPath)) {
      if (!fromIsDir) throw new FsError("EISDIR", toRaw);
      if ((this.#children.get(toPath)?.size ?? 0) > 0) {
        throw new FsError("ENOTEMPTY", toRaw);
      }
      this.#dirs.delete(toPath);
      this.#children.delete(toPath);
      this.#children.get(toParent)?.delete(baseNameOf(toPath));
    } else if (this.#files.has(toPath)) {
      if (fromIsDir) throw new FsError("ENOTDIR", toRaw);
      this.#files.delete(toPath);
      this.#children.get(toParent)?.delete(baseNameOf(toPath));
    }

    this.#children.get(parentOf(fromPath))?.delete(baseNameOf(fromPath));
    this.#children.get(toParent)?.add(baseNameOf(toPath));

    if (fromIsFile) {
      const moved = this.#files.get(fromPath)!;
      this.#files.delete(fromPath);
      this.#files.set(toPath, moved);
      this.#emitMutation({ type: "delete", paths: [fromPath] });
      this.#emitMutation({
        type: "put-file",
        path: toPath,
        data: isOverlayEntry(moved) ? moved.data : moved,
        mtimeMs: isOverlayEntry(moved) ? moved.mtimeMs : moved.lastModified,
      });
    } else {
      const prefix = `${fromPath}/`;
      const dirsToMove = [...this.#dirs].filter((d) => d === fromPath || d.startsWith(prefix));
      const movedChildSets = new Map<string, Set<string>>();
      const deletedPaths: string[] = [];
      for (const d of dirsToMove) {
        this.#dirs.delete(d);
        deletedPaths.push(d);
        const childSet = this.#children.get(d) ?? new Set<string>();
        this.#children.delete(d);
        movedChildSets.set(`${toPath}${d.slice(fromPath.length)}`, childSet);
      }

      const filesToMove = [...this.#files.entries()].filter(([f]) => f.startsWith(prefix));
      for (const [oldFile] of filesToMove) {
        deletedPaths.push(oldFile);
      }
      this.#emitMutation({ type: "delete", paths: deletedPaths });

      for (const [nextDir, childSet] of movedChildSets.entries()) {
        this.#dirs.add(nextDir);
        this.#children.set(nextDir, childSet);
        this.#emitMutation({ type: "put-dir", path: nextDir });
      }

      for (const [oldFile, entry] of filesToMove) {
        this.#files.delete(oldFile);
        const newFile = `${toPath}${oldFile.slice(fromPath.length)}`;
        this.#files.set(newFile, entry);
        this.#emitMutation({
          type: "put-file",
          path: newFile,
          data: isOverlayEntry(entry) ? entry.data : entry,
          mtimeMs: isOverlayEntry(entry) ? entry.mtimeMs : entry.lastModified,
        });
      }
    }

    this.#notify([fromPath, toPath]);
  }

  async setattr(rawPath: string, attr: FsSetAttr): Promise<void> {
    const p = normalizeWorkspacePath(rawPath);
    const parts = splitPath(p);
    if (hasProtectedGitSegment(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    if (parts.length === 0) return;

    const entry = this.#files.get(p);
    if (!entry) {
      if (this.#dirs.has(p)) return;
      throw new FsError("ENOENT", rawPath);
    }

    if (attr.size !== undefined) {
      const currentSize = isOverlayEntry(entry) ? entry.data.length : entry.size;
      if (attr.size !== currentSize) {
        const next = new Uint8Array(attr.size);
        if (attr.size > 0) {
          const copyLen = Math.min(currentSize, attr.size);
          if (isOverlayEntry(entry)) {
            next.set(entry.data.subarray(0, copyLen));
          } else {
            const slice = new Uint8Array(await entry.slice(0, copyLen).arrayBuffer());
            next.set(slice);
          }
        }
        const updated: OverlayEntry = {
          data: next,
          mtimeMs: attr.mtimeMs ?? Date.now(),
        };
        this.#files.set(p, updated);
        this.#emitMutation({
          type: "put-file",
          path: p,
          data: updated.data,
          mtimeMs: updated.mtimeMs,
        });
        this.#notify([p]);
        return;
      }
    }

    if (attr.mtimeMs !== undefined && isOverlayEntry(entry)) {
      entry.mtimeMs = attr.mtimeMs;
      this.#emitMutation({
        type: "put-file",
        path: p,
        data: entry.data,
        mtimeMs: entry.mtimeMs,
      });
      this.#notify([p]);
    }
  }

  async listTree(): Promise<WorkspaceEntry[]> {
    const walk = (dirPath: string): WorkspaceEntry[] => {
      const names = this.#children.get(dirPath);
      if (!names) return [];
      const entries: WorkspaceEntry[] = [];
      for (const name of names) {
        if (IGNORED_WORKSPACE_DIR_NAMES.has(name)) continue;
        const childPath = dirPath === "/" ? `/${name}` : `${dirPath}/${name}`;
        if (this.#dirs.has(childPath)) {
          entries.push({
            path: childPath,
            name,
            type: "dir",
            children: walk(childPath),
          });
        } else if (this.#files.has(childPath)) {
          entries.push({
            path: childPath,
            name,
            type: "file",
          });
        }
      }
      entries.sort((a, b) => {
        if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      return entries;
    };
    return walk("/");
  }

  async readFileText(rawPath: string): Promise<string> {
    const p = normalizeWorkspacePath(rawPath);
    const parts = splitPath(p);
    if (hasProtectedGitSegment(parts)) {
      throw new FsError("ENOENT", ".git is hidden");
    }
    if (this.#dirs.has(p)) {
      throw new FsError("EISDIR", rawPath);
    }
    const entry = this.#files.get(p);
    if (!entry) {
      throw new FsError("ENOENT", rawPath);
    }
    if (isOverlayEntry(entry)) {
      assertTextReadableBytes(p, entry.data);
      return this.#decoder.decode(entry.data);
    }
    return readBlobAsSafeText(p, entry);
  }

  async writeFileText(rawPath: string, content: string): Promise<void> {
    const p = normalizeWorkspacePath(rawPath);
    const parts = splitPath(p);
    if (parts.length === 0 || hasProtectedGitSegment(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    this.#ensureDirHierarchy(parts.slice(0, -1));
    const entry: OverlayEntry = {
      data: this.#encoder.encode(content),
      mtimeMs: Date.now(),
    };
    this.#files.set(p, entry);
    this.#children.get(parentOf(p))?.add(parts[parts.length - 1]!);
    this.#emitMutation({
      type: "put-file",
      path: p,
      data: entry.data,
      mtimeMs: entry.mtimeMs,
    });
    this.#notify([p]);
  }

  async createFile(rawPath: string, content = ""): Promise<void> {
    const p = normalizeWorkspacePath(rawPath);
    const parts = splitPath(p);
    if (parts.length === 0 || hasProtectedGitSegment(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    this.#ensureDirHierarchy(parts.slice(0, -1));
    if (this.#dirs.has(p) || this.#files.has(p)) {
      throw new FsError("EEXIST", rawPath);
    }
    const entry: OverlayEntry = {
      data: this.#encoder.encode(content),
      mtimeMs: Date.now(),
    };
    this.#files.set(p, entry);
    this.#children.get(parentOf(p))?.add(parts[parts.length - 1]!);
    this.#emitMutation({
      type: "put-file",
      path: p,
      data: entry.data,
      mtimeMs: entry.mtimeMs,
    });
    this.#notify([p]);
  }

  async createDir(rawPath: string): Promise<void> {
    const p = normalizeWorkspacePath(rawPath);
    const parts = splitPath(p);
    if (parts.length === 0 || hasProtectedGitSegment(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    const created = this.#ensureDirHierarchy(parts);
    for (const dirPath of created) {
      this.#emitMutation({ type: "put-dir", path: dirPath });
    }
    this.#notify([p]);
  }

  async deletePath(rawPath: string): Promise<void> {
    const p = normalizeWorkspacePath(rawPath);
    const parts = splitPath(p);
    if (parts.length === 0 || hasProtectedGitSegment(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    if (this.#dirs.has(p)) {
      const prefix = `${p}/`;
      const deletedPaths: string[] = [];
      for (const d of [...this.#dirs]) {
        if (d === p || d.startsWith(prefix)) {
          this.#dirs.delete(d);
          this.#children.delete(d);
          deletedPaths.push(d);
        }
      }
      for (const f of [...this.#files.keys()]) {
        if (f.startsWith(prefix)) {
          this.#files.delete(f);
          deletedPaths.push(f);
        }
      }
      this.#children.get(parentOf(p))?.delete(parts[parts.length - 1]!);
      this.#emitMutation({ type: "delete", paths: deletedPaths });
      this.#notify([p]);
      return;
    }
    if (this.#files.has(p)) {
      this.#files.delete(p);
      this.#children.get(parentOf(p))?.delete(parts[parts.length - 1]!);
      this.#emitMutation({ type: "delete", paths: [p] });
      this.#notify([p]);
      return;
    }
    throw new FsError("ENOENT", rawPath);
  }

  watch(onChange: (paths: string[]) => void): () => void {
    this.#listeners.add(onChange);
    return () => {
      this.#listeners.delete(onChange);
    };
  }
}
