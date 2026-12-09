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
import type { FileSystemObserverInstance } from "../types/web-apis.d.ts";
import {
  IGNORED_FILE_NAMES,
  IGNORED_WORKSPACE_DIR_NAMES,
  MAX_IMPORTED_FILES,
  MAX_TREE_DEPTH,
  normalizeWorkspacePath,
  readBlobAsSafeText,
  type WorkspaceBackend,
  type WorkspaceEntry,
} from "./workspace.ts";

function splitPath(rawPath: string): string[] {
  const normalized = normalizeWorkspacePath(rawPath);
  if (normalized === "/") return [];
  return normalized.slice(1).split("/");
}

function isProtectedGitParts(parts: readonly string[]): boolean {
  return parts.some((segment) => segment === ".git");
}

function isNotFoundDomError(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === "NotFoundError" || err.name === "TypeMismatchError")
  );
}

function mapDomError(err: unknown): FsError {
  if (err instanceof FsError) return err;
  if (err instanceof DOMException) {
    switch (err.name) {
      case "NotFoundError":
        return new FsError("ENOENT", err.message);
      case "NotAllowedError":
      case "SecurityError":
        return new FsError("EACCES", err.message);
      case "TypeMismatchError":
        return new FsError("EINVAL", err.message);
      case "InvalidModificationError":
        return new FsError("ENOTEMPTY", err.message);
      case "QuotaExceededError":
        return new FsError("ENOSPC", err.message);
      default:
        return new FsError("EIO", err.message);
    }
  }
  return new FsError("EIO", err instanceof Error ? err.message : String(err));
}

class ReadOnlyLocalFile implements FsFile {
  readonly #file: File;

  constructor(file: File) {
    this.#file = file;
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    if (offset >= this.#file.size || length <= 0) return new Uint8Array(0);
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

class WritableLocalFile implements FsFile {
  readonly #handle: FileSystemFileHandle;
  readonly #append: boolean;
  readonly #onFlush?: () => void;
  #data: Uint8Array;
  #dirty = false;
  #mtimeMs: number;

  constructor(
    handle: FileSystemFileHandle,
    initialData: Uint8Array,
    mtimeMs: number,
    append: boolean,
    dirty: boolean,
    onFlush?: () => void,
  ) {
    this.#handle = handle;
    this.#data = initialData;
    this.#mtimeMs = mtimeMs;
    this.#append = append;
    this.#dirty = dirty;
    this.#onFlush = onFlush;
  }

  read(offset: number, length: number): Uint8Array {
    if (offset >= this.#data.length || length <= 0) return new Uint8Array(0);
    const end = Math.min(this.#data.length, offset + length);
    return this.#data.slice(offset, end);
  }

  write(offset: number, chunk: Uint8Array): number {
    const writeAt = this.#append ? this.#data.length : offset;
    const needed = writeAt + chunk.length;
    if (needed > this.#data.length) {
      const grown = new Uint8Array(needed);
      grown.set(this.#data);
      this.#data = grown;
    }
    this.#data.set(chunk, writeAt);
    this.#dirty = true;
    this.#mtimeMs = Date.now();
    return chunk.length;
  }

  getattr(): FsAttr {
    return {
      type: "file",
      mode: 0o644,
      size: this.#data.length,
      mtimeMs: this.#mtimeMs,
      ctimeMs: this.#mtimeMs,
      atimeMs: this.#mtimeMs,
      uid: FS_DEFAULT_OWNER,
      gid: FS_DEFAULT_OWNER,
    };
  }

  setattr(attr: FsSetAttr): void {
    if (attr.size !== undefined && attr.size !== this.#data.length) {
      const next = new Uint8Array(attr.size);
      next.set(this.#data.subarray(0, Math.min(this.#data.length, attr.size)));
      this.#data = next;
      this.#dirty = true;
    }
    if (attr.mtimeMs !== undefined) {
      this.#mtimeMs = attr.mtimeMs;
    }
  }

  async fsync(): Promise<void> {
    if (!this.#dirty) return;
    try {
      const writable = await this.#handle.createWritable();
      const copy = new Uint8Array(this.#data.byteLength);
      copy.set(this.#data);
      await writable.write(copy);
      await writable.close();
      this.#dirty = false;
      this.#onFlush?.();
    } catch (err) {
      throw mapDomError(err);
    }
  }

  async close(): Promise<void> {
    await this.fsync();
  }
}

export interface LinkedPlatformIOConfig {
  path: string;
  handle: FileSystemFileHandle;
}

export interface LocalDirectoryFsOptions {
  platformIOConfig?: LinkedPlatformIOConfig;
  id?: string;
  label?: string;
}

export class LocalDirectoryFs implements Fs, WorkspaceBackend {
  readonly id: string;
  readonly label: string;
  readonly isLocal = true;
  readonly fs: Fs;
  readonly #root: FileSystemDirectoryHandle;
  #platformIOConfig?: LinkedPlatformIOConfig;
  readonly #encoder = new TextEncoder();
  readonly #internalListeners = new Set<(paths: string[]) => void>();

  constructor(root: FileSystemDirectoryHandle, opts: LocalDirectoryFsOptions = {}) {
    this.#root = root;
    this.#platformIOConfig = opts.platformIOConfig;
    this.id = opts.id ?? `local:${root.name}`;
    this.label = opts.label ?? root.name;
    this.fs = this;
  }

  async linkPlatformIOConfig(handle: FileSystemFileHandle): Promise<LinkedPlatformIOConfig> {
    const parts = await this.#root.resolve(handle);
    if (
      !parts?.length ||
      parts.at(-1)?.toLowerCase() !== "platformio.ini" ||
      isProtectedGitParts(parts)
    ) {
      throw new Error("Select platformio.ini inside the mounted folder.");
    }
    this.#platformIOConfig = { path: "/" + parts.join("/"), handle };
    this.#notifyInternal(this.#platformIOConfig.path);
    return this.#platformIOConfig;
  }

  #notifyInternal(path: string): void {
    for (const listener of this.#internalListeners) {
      listener([path]);
    }
  }

  async #resolveDir(
    parts: readonly string[],
    createMissing = false,
  ): Promise<FileSystemDirectoryHandle> {
    if (isProtectedGitParts(parts)) {
      throw new FsError("EACCES", ".git directory is protected");
    }
    let dir = this.#root;
    for (const part of parts) {
      try {
        dir = await dir.getDirectoryHandle(part, { create: createMissing });
      } catch (err) {
        if (isNotFoundDomError(err)) {
          throw new FsError("ENOENT", part);
        }
        throw mapDomError(err);
      }
    }
    return dir;
  }

  async #lookupHandle(
    parts: readonly string[],
  ): Promise<FileSystemFileHandle | FileSystemDirectoryHandle> {
    if (parts.length === 0) return this.#root;
    if (isProtectedGitParts(parts)) {
      throw new FsError("ENOENT", ".git is hidden");
    }
    if (this.#platformIOConfig?.path === "/" + parts.join("/")) {
      return this.#platformIOConfig.handle;
    }
    const parent = await this.#resolveDir(parts.slice(0, -1), false);
    const name = parts[parts.length - 1]!;
    try {
      return await parent.getFileHandle(name);
    } catch (fileErr) {
      if (fileErr instanceof DOMException && fileErr.name === "TypeMismatchError") {
        return await parent.getDirectoryHandle(name);
      }
      if (isNotFoundDomError(fileErr)) {
        try {
          return await parent.getDirectoryHandle(name);
        } catch (dirErr) {
          throw mapDomError(dirErr);
        }
      }
      throw mapDomError(fileErr);
    }
  }

  async getattr(rawPath: string): Promise<FsAttr> {
    const parts = splitPath(rawPath);
    if (parts.length === 0) {
      return {
        type: "dir",
        mode: 0o755,
        nlink: 2,
        uid: FS_DEFAULT_OWNER,
        gid: FS_DEFAULT_OWNER,
      };
    }
    if (isProtectedGitParts(parts)) {
      throw new FsError("ENOENT", ".git is hidden");
    }
    const handle = await this.#lookupHandle(parts);
    if (handle.kind === "directory") {
      return {
        type: "dir",
        mode: 0o755,
        nlink: 2,
        uid: FS_DEFAULT_OWNER,
        gid: FS_DEFAULT_OWNER,
      };
    }
    const file = await (handle as FileSystemFileHandle).getFile();
    return {
      type: "file",
      mode: 0o644,
      size: file.size,
      mtimeMs: file.lastModified,
      ctimeMs: file.lastModified,
      atimeMs: file.lastModified,
      uid: FS_DEFAULT_OWNER,
      gid: FS_DEFAULT_OWNER,
    };
  }

  #linkedConfigName(dirParts: readonly string[]): string | undefined {
    if (!this.#platformIOConfig) return;
    const parts = splitPath(this.#platformIOConfig.path);
    const name = parts.pop();
    if (parts.join("/") === dirParts.join("/")) return name;
  }

  async readdir(rawPath: string): Promise<FsDirEntry[]> {
    const parts = splitPath(rawPath);
    if (isProtectedGitParts(parts)) {
      throw new FsError("ENOENT", ".git is hidden");
    }
    const dir = await this.#resolveDir(parts, false);
    const entries: FsDirEntry[] = [];
    try {
      for await (const [name, handle] of dir.entries()) {
        if (name === ".git") continue;
        entries.push({
          name,
          type: handle.kind === "directory" ? "dir" : "file",
        });
      }
    } catch (err) {
      throw mapDomError(err);
    }
    const linkedName = this.#linkedConfigName(parts);
    if (linkedName && !entries.some((entry) => entry.name === linkedName)) {
      entries.push({ name: linkedName, type: "file" });
    }
    entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return entries;
  }

  async open(rawPath: string, flags: FsOpenFlags): Promise<FsFile> {
    const parts = splitPath(rawPath);
    if (parts.length === 0) throw new FsError("EISDIR", rawPath);
    if (isProtectedGitParts(parts)) {
      throw new FsError(flags.write ? "EACCES" : "ENOENT", ".git is protected");
    }
    const handle = await this.#lookupHandle(parts);
    if (handle.kind === "directory") throw new FsError("EISDIR", rawPath);
    const fileHandle = handle as FileSystemFileHandle;
    const file = await fileHandle.getFile();

    if (!flags.write) {
      return new ReadOnlyLocalFile(file);
    }

    const initialData = flags.truncate
      ? new Uint8Array(0)
      : new Uint8Array(await file.arrayBuffer());
    const normalized = "/" + parts.join("/");
    return new WritableLocalFile(
      fileHandle,
      initialData,
      flags.truncate ? Date.now() : file.lastModified,
      flags.append,
      flags.truncate,
      () => this.#notifyInternal(normalized),
    );
  }

  async create(rawPath: string, _mode: number): Promise<FsFile> {
    const parts = splitPath(rawPath);
    if (parts.length === 0) throw new FsError("EISDIR", rawPath);
    if (isProtectedGitParts(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    const parent = await this.#resolveDir(parts.slice(0, -1), false);
    const name = parts[parts.length - 1]!;

    let exists = false;
    try {
      await parent.getFileHandle(name);
      exists = true;
    } catch {
      try {
        await parent.getDirectoryHandle(name);
        exists = true;
      } catch {
        exists = false;
      }
    }
    if (exists) {
      throw new FsError("EEXIST", rawPath);
    }

    try {
      const fileHandle = await parent.getFileHandle(name, { create: true });
      const normalized = "/" + parts.join("/");
      return new WritableLocalFile(fileHandle, new Uint8Array(0), Date.now(), false, true, () =>
        this.#notifyInternal(normalized),
      );
    } catch (err) {
      throw mapDomError(err);
    }
  }

  async mkdir(rawPath: string, _mode: number): Promise<void> {
    const parts = splitPath(rawPath);
    if (parts.length === 0) throw new FsError("EEXIST", rawPath);
    if (isProtectedGitParts(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    const parent = await this.#resolveDir(parts.slice(0, -1), false);
    const name = parts[parts.length - 1]!;

    try {
      await parent.getDirectoryHandle(name);
      throw new FsError("EEXIST", rawPath);
    } catch (err) {
      if (err instanceof FsError) throw err;
    }
    try {
      await parent.getFileHandle(name);
      throw new FsError("EEXIST", rawPath);
    } catch (err) {
      if (err instanceof FsError) throw err;
    }

    try {
      await parent.getDirectoryHandle(name, { create: true });
      this.#notifyInternal("/" + parts.join("/"));
    } catch (err) {
      throw mapDomError(err);
    }
  }

  async remove(rawPath: string, dir: boolean): Promise<void> {
    const parts = splitPath(rawPath);
    if (parts.length === 0) throw new FsError("EBUSY", rawPath);
    if (isProtectedGitParts(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    const parent = await this.#resolveDir(parts.slice(0, -1), false);
    const name = parts[parts.length - 1]!;
    const handle = await this.#lookupHandle(parts);

    if (dir && handle.kind !== "directory") {
      throw new FsError("ENOTDIR", rawPath);
    }
    if (!dir && handle.kind === "directory") {
      throw new FsError("EISDIR", rawPath);
    }
    if (dir && handle.kind === "directory") {
      for await (const _entry of (handle as FileSystemDirectoryHandle).entries()) {
        throw new FsError("ENOTEMPTY", rawPath);
      }
    }

    try {
      await parent.removeEntry(name, { recursive: false });
      this.#notifyInternal("/" + parts.join("/"));
    } catch (err) {
      throw mapDomError(err);
    }
  }

  async rename(fromRaw: string, toRaw: string): Promise<void> {
    const fromParts = splitPath(fromRaw);
    const toParts = splitPath(toRaw);
    if (fromParts.length === 0 || toParts.length === 0) {
      throw new FsError("EBUSY");
    }
    if (isProtectedGitParts(fromParts) || isProtectedGitParts(toParts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    const fromNormalized = "/" + fromParts.join("/");
    const toNormalized = "/" + toParts.join("/");
    if (fromNormalized === toNormalized) return;

    const srcHandle = await this.#lookupHandle(fromParts);
    let dstHandle: FileSystemFileHandle | FileSystemDirectoryHandle | null = null;
    try {
      dstHandle = await this.#lookupHandle(toParts);
    } catch (err) {
      if (!(err instanceof FsError && err.code === "ENOENT")) throw err;
    }

    if (dstHandle) {
      if (srcHandle.kind === "directory" && dstHandle.kind !== "directory") {
        throw new FsError("ENOTDIR", toRaw);
      }
      if (srcHandle.kind !== "directory" && dstHandle.kind === "directory") {
        throw new FsError("EISDIR", toRaw);
      }
      if (dstHandle.kind === "directory") {
        for await (const _child of (dstHandle as FileSystemDirectoryHandle).entries()) {
          throw new FsError("ENOTEMPTY", toRaw);
        }
      }
    }

    await this.#copyHandle(fromParts, toParts, srcHandle);
    await this.#removeRecursive(fromParts, srcHandle);
    this.#notifyInternal(fromNormalized);
    this.#notifyInternal(toNormalized);
  }

  async #copyHandle(
    fromParts: readonly string[],
    toParts: readonly string[],
    srcHandle: FileSystemFileHandle | FileSystemDirectoryHandle,
  ): Promise<void> {
    if (srcHandle.kind === "file") {
      const file = await (srcHandle as FileSystemFileHandle).getFile();
      const bytes = await file.arrayBuffer();
      const dstParent = await this.#resolveDir(toParts.slice(0, -1), false);
      const dstFile = await dstParent.getFileHandle(toParts[toParts.length - 1]!, { create: true });
      const writable = await dstFile.createWritable();
      await writable.write(bytes);
      await writable.close();
      return;
    }

    const dstParent = await this.#resolveDir(toParts.slice(0, -1), false);
    await dstParent.getDirectoryHandle(toParts[toParts.length - 1]!, { create: true });
    const srcDir = srcHandle as FileSystemDirectoryHandle;
    for await (const [name, child] of srcDir.entries()) {
      if (name === ".git") continue;
      await this.#copyHandle(
        [...fromParts, name],
        [...toParts, name],
        child as FileSystemFileHandle | FileSystemDirectoryHandle,
      );
    }
  }

  async #removeRecursive(
    parts: readonly string[],
    handle: FileSystemFileHandle | FileSystemDirectoryHandle,
  ): Promise<void> {
    const parent = await this.#resolveDir(parts.slice(0, -1), false);
    const name = parts[parts.length - 1]!;
    await parent.removeEntry(name, { recursive: handle.kind === "directory" });
  }

  async setattr(rawPath: string, attr: FsSetAttr): Promise<void> {
    const parts = splitPath(rawPath);
    if (isProtectedGitParts(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    if (parts.length === 0) return;
    const handle = await this.#lookupHandle(parts);
    if (handle.kind === "file" && attr.size !== undefined) {
      try {
        const writable = await (handle as FileSystemFileHandle).createWritable({
          keepExistingData: true,
        });
        await writable.truncate(attr.size);
        await writable.close();
        this.#notifyInternal("/" + parts.join("/"));
      } catch (err) {
        throw mapDomError(err);
      }
    }
  }

  async listTree(): Promise<WorkspaceEntry[]> {
    let remaining = MAX_IMPORTED_FILES;

    const root: WorkspaceEntry[] = [];
    const queue: Array<{
      dirHandle: FileSystemDirectoryHandle;
      dirPath: string;
      depth: number;
      children: WorkspaceEntry[];
    }> = [{ dirHandle: this.#root, dirPath: "/", depth: 0, children: root }];

    for (let i = 0; i < queue.length && remaining > 0; i += 1) {
      const { dirHandle, dirPath, depth, children } = queue[i]!;
      const rawEntries: Array<{
        name: string;
        type: "dir" | "file";
        handle: FileSystemHandle;
      }> = [];
      try {
        for await (const [name, handle] of dirHandle.entries()) {
          if (name === ".git") continue;
          if (handle.kind === "directory") {
            if (IGNORED_WORKSPACE_DIR_NAMES.has(name)) continue;
            rawEntries.push({ name, type: "dir", handle });
          } else {
            if (IGNORED_FILE_NAMES.has(name)) continue;
            rawEntries.push({ name, type: "file", handle });
          }
        }
      } catch (err) {
        throw mapDomError(err);
      }

      const linkedName = this.#linkedConfigName(splitPath(dirPath));
      if (linkedName && !rawEntries.some((entry) => entry.name === linkedName)) {
        rawEntries.push({ name: linkedName, type: "file", handle: this.#platformIOConfig!.handle });
      }

      rawEntries.sort((a, b) => {
        if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

      for (const entry of rawEntries) {
        if (remaining <= 0) break;
        const childPath = dirPath === "/" ? `/${entry.name}` : `${dirPath}/${entry.name}`;
        if (entry.type === "dir") {
          const subdirectory: WorkspaceEntry[] = [];
          children.push({
            path: childPath,
            name: entry.name,
            type: "dir",
            children: subdirectory,
          });
          if (depth + 1 < MAX_TREE_DEPTH) {
            queue.push({
              dirHandle: entry.handle as FileSystemDirectoryHandle,
              dirPath: childPath,
              depth: depth + 1,
              children: subdirectory,
            });
          }
        } else {
          remaining -= 1;
          children.push({ path: childPath, name: entry.name, type: "file" });
        }
      }
    }

    return root;
  }

  async readFileText(rawPath: string): Promise<string> {
    const normalized = normalizeWorkspacePath(rawPath);
    const parts = splitPath(normalized);
    if (isProtectedGitParts(parts)) {
      throw new FsError("ENOENT", ".git is hidden");
    }
    const handle = await this.#lookupHandle(parts);
    if (handle.kind !== "file") {
      throw new FsError("EISDIR", rawPath);
    }
    const file = await (handle as FileSystemFileHandle).getFile();
    return readBlobAsSafeText(normalized, file);
  }

  async writeFileText(rawPath: string, content: string): Promise<void> {
    const parts = splitPath(rawPath);
    if (parts.length === 0 || isProtectedGitParts(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    const linked = this.#platformIOConfig;
    const fileHandle =
      linked?.path === "/" + parts.join("/")
        ? linked.handle
        : await (
            await this.#resolveDir(parts.slice(0, -1), true)
          ).getFileHandle(parts[parts.length - 1]!, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(this.#encoder.encode(content));
    await writable.close();
  }

  async createFile(rawPath: string, content = ""): Promise<void> {
    const parts = splitPath(rawPath);
    if (parts.length === 0 || isProtectedGitParts(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    const parent = await this.#resolveDir(parts.slice(0, -1), true);
    const name = parts[parts.length - 1]!;
    let exists = false;
    try {
      await parent.getFileHandle(name);
      exists = true;
    } catch {
      exists = false;
    }
    if (exists) throw new FsError("EEXIST", rawPath);
    const fileHandle = await parent.getFileHandle(name, { create: true });
    if (content.length > 0) {
      const writable = await fileHandle.createWritable();
      await writable.write(this.#encoder.encode(content));
      await writable.close();
    }
  }

  async createDir(rawPath: string): Promise<void> {
    const parts = splitPath(rawPath);
    if (parts.length === 0 || isProtectedGitParts(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    await this.#resolveDir(parts, true);
  }

  async deletePath(rawPath: string): Promise<void> {
    const parts = splitPath(rawPath);
    if (parts.length === 0 || isProtectedGitParts(parts)) {
      throw new FsError("EACCES", ".git is protected");
    }
    const handle = await this.#lookupHandle(parts);
    await this.#removeRecursive(parts, handle);
  }

  watch(onChange: (paths: string[]) => void): () => void {
    let observer: FileSystemObserverInstance | undefined;
    let disposed = false;
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    const pendingPaths = new Set<string>();

    const scheduleFlush = (paths: readonly string[]) => {
      if (disposed || paths.length === 0) return;
      for (const p of paths) {
        pendingPaths.add(p);
      }
      if (flushTimer !== undefined) {
        clearTimeout(flushTimer);
      }
      flushTimer = setTimeout(() => {
        flushTimer = undefined;
        if (disposed || pendingPaths.size === 0) return;
        const batch = pendingPaths.has("/") ? ["/"] : [...pendingPaths];
        pendingPaths.clear();
        onChange(batch);
      }, 250);
    };

    const internalHandler = (paths: string[]) => {
      scheduleFlush(paths);
    };
    this.#internalListeners.add(internalHandler);

    if (typeof window !== "undefined" && typeof window.FileSystemObserver === "function") {
      try {
        observer = new window.FileSystemObserver((records) => {
          if (disposed) return;
          const changed: string[] = [];
          for (const rec of records) {
            if (isProtectedGitParts(rec.relativePathComponents)) continue;
            if (rec.relativePathComponents.length === 0) {
              changed.push("/");
            } else {
              changed.push("/" + rec.relativePathComponents.join("/"));
            }
          }
          if (changed.length > 0) {
            scheduleFlush(changed);
          }
        });
        void observer.observe(this.#root, { recursive: true }).catch(() => {
          observer = undefined;
        });
      } catch {
        observer = undefined;
      }
    }

    const onFocus = () => {
      scheduleFlush(["/"]);
    };
    if (typeof window !== "undefined") {
      window.addEventListener("focus", onFocus);
    }

    return () => {
      disposed = true;
      if (flushTimer !== undefined) {
        clearTimeout(flushTimer);
        flushTimer = undefined;
      }
      pendingPaths.clear();
      this.#internalListeners.delete(internalHandler);
      observer?.disconnect();
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", onFocus);
      }
    };
  }
}
