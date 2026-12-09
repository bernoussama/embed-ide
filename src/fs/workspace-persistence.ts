export const MAX_PERSIST_SINGLE_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_PERSIST_TOTAL_BYTES = 150 * 1024 * 1024;
export const PERSIST_BATCH_SIZE = 100;
export const MAX_RESTORED_TABS = 12;

const SESSION_HINT_KEY = "embed-ide:active-workspace:v1";
const OPEN_TABS_KEY = "embed-ide:open-tabs:v1";

const DB_NAME = "embed-ide-workspace-db";
const DB_VERSION = 1;
const META_STORE = "meta";
const ENTRIES_STORE = "entries";
const IMPORTED_META_KEY = "imported-workspace";

export type WorkspaceSessionHint =
  | { kind: "starter" }
  | { kind: "local"; name: string }
  | { kind: "imported"; id: string; label: string };

export interface OpenTabsSnapshot {
  workspaceId: string;
  paths: string[];
  activePath: string | null;
}

export interface PersistedImportedWorkspace {
  id: string;
  label: string;
  files: Map<string, File>;
  dirs: string[];
  omittedLargeCount: number;
}

interface WorkspaceMetaRecord {
  key: typeof IMPORTED_META_KEY;
  id: string;
  label: string;
  omittedLargeCount: number;
  updatedAt: number;
}

type PersistedEntryRecord =
  | {
      path: string;
      kind: "file";
      name: string;
      blob: Blob;
      lastModified: number;
    }
  | {
      path: string;
      kind: "dir";
    };

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function getDefaultStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  if (typeof localStorage !== "undefined") return localStorage;
  return null;
}

export function loadWorkspaceSessionHint(storage?: StorageLike): WorkspaceSessionHint | null {
  const store = getDefaultStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(SESSION_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.kind === "starter") {
      return { kind: "starter" };
    }
    if (obj.kind === "local" && typeof obj.name === "string" && obj.name.length > 0) {
      return { kind: "local", name: obj.name };
    }
    if (
      obj.kind === "imported" &&
      typeof obj.id === "string" &&
      obj.id.length > 0 &&
      typeof obj.label === "string" &&
      obj.label.length > 0
    ) {
      return { kind: "imported", id: obj.id, label: obj.label };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveWorkspaceSessionHint(hint: WorkspaceSessionHint, storage?: StorageLike): void {
  const store = getDefaultStorage(storage);
  if (!store) return;
  try {
    store.setItem(SESSION_HINT_KEY, JSON.stringify(hint));
  } catch {
    // Ignore storage quota or restricted-context failures.
  }
}

export function loadOpenTabsSnapshot(storage?: StorageLike): OpenTabsSnapshot | null {
  const store = getDefaultStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(OPEN_TABS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.workspaceId !== "string" || obj.workspaceId.length === 0) return null;
    if (!Array.isArray(obj.paths)) return null;
    const paths = obj.paths
      .filter((p): p is string => typeof p === "string" && p.startsWith("/"))
      .slice(0, MAX_RESTORED_TABS);
    const activePath =
      obj.activePath === null ||
      (typeof obj.activePath === "string" && obj.activePath.startsWith("/"))
        ? (obj.activePath as string | null)
        : null;
    return {
      workspaceId: obj.workspaceId,
      paths,
      activePath,
    };
  } catch {
    return null;
  }
}

export function saveOpenTabsSnapshot(snapshot: OpenTabsSnapshot, storage?: StorageLike): void {
  const store = getDefaultStorage(storage);
  if (!store) return;
  try {
    const capped: OpenTabsSnapshot = {
      workspaceId: snapshot.workspaceId,
      paths: snapshot.paths.slice(0, MAX_RESTORED_TABS),
      activePath: snapshot.activePath,
    };
    store.setItem(OPEN_TABS_KEY, JSON.stringify(capped));
  } catch {
    // Ignore storage quota or restricted-context failures.
  }
}

export function selectFilesForPersistence(
  files: ReadonlyMap<string, File>,
  limits?: { maxSingleBytes?: number; maxTotalBytes?: number },
): {
  entries: Array<{ path: string; file: File }>;
  omittedLargeCount: number;
  totalBytes: number;
} {
  const maxSingleBytes = limits?.maxSingleBytes ?? MAX_PERSIST_SINGLE_FILE_BYTES;
  const maxTotalBytes = limits?.maxTotalBytes ?? MAX_PERSIST_TOTAL_BYTES;
  const entries: Array<{ path: string; file: File }> = [];
  let omittedLargeCount = 0;
  let totalBytes = 0;

  for (const [path, file] of files.entries()) {
    if (file.size > maxSingleBytes || totalBytes + file.size > maxTotalBytes) {
      omittedLargeCount += 1;
      continue;
    }
    entries.push({ path, file });
    totalBytes += file.size;
  }

  return { entries, omittedLargeCount, totalBytes };
}

function openWorkspaceDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(ENTRIES_STORE)) {
        db.createObjectStore(ENTRIES_STORE, { keyPath: "path" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function fileNameFromPath(filePath: string): string {
  const name = filePath.split("/").pop();
  return name && name.length > 0 ? name : "file";
}

function toPersistedBlob(data: File | Uint8Array): Blob {
  if (data instanceof Blob) return data;
  return new Blob([new Uint8Array(data)], { type: "application/octet-stream" });
}

export async function savePersistedImportedWorkspace(
  opts: {
    id: string;
    label: string;
    files: ReadonlyMap<string, File>;
    dirs?: readonly string[];
  },
  isCancelled?: () => boolean,
): Promise<{ persistedCount: number; omittedLargeCount: number }> {
  const { entries, omittedLargeCount } = selectFilesForPersistence(opts.files);
  if (isCancelled?.()) {
    return { persistedCount: 0, omittedLargeCount };
  }

  const db = await openWorkspaceDb();
  if (!db) {
    return { persistedCount: 0, omittedLargeCount };
  }

  try {
    if (isCancelled?.()) {
      return { persistedCount: 0, omittedLargeCount };
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([META_STORE, ENTRIES_STORE], "readwrite");
      tx.objectStore(ENTRIES_STORE).clear();
      const meta: WorkspaceMetaRecord = {
        key: IMPORTED_META_KEY,
        id: opts.id,
        label: opts.label,
        omittedLargeCount,
        updatedAt: Date.now(),
      };
      tx.objectStore(META_STORE).put(meta);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const records: PersistedEntryRecord[] = entries.map(({ path, file }) => ({
      path,
      kind: "file",
      name: file.name || fileNameFromPath(path),
      blob: file,
      lastModified: file.lastModified,
    }));

    if (opts.dirs) {
      for (const dirPath of opts.dirs) {
        if (!dirPath || dirPath === "/") continue;
        records.push({ path: dirPath, kind: "dir" });
      }
    }

    let persistedCount = 0;
    for (let i = 0; i < records.length; i += PERSIST_BATCH_SIZE) {
      if (isCancelled?.()) {
        return { persistedCount, omittedLargeCount };
      }
      const batch = records.slice(i, i + PERSIST_BATCH_SIZE);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(ENTRIES_STORE, "readwrite");
        const store = tx.objectStore(ENTRIES_STORE);
        for (const rec of batch) {
          store.put(rec);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      persistedCount += batch.filter((r) => r.kind === "file").length;
    }

    return { persistedCount, omittedLargeCount };
  } finally {
    db.close();
  }
}

export async function loadPersistedImportedWorkspace(): Promise<PersistedImportedWorkspace | null> {
  const db = await openWorkspaceDb();
  if (!db) return null;

  try {
    const meta = await new Promise<WorkspaceMetaRecord | null>((resolve, reject) => {
      const tx = db.transaction(META_STORE, "readonly");
      const req = tx.objectStore(META_STORE).get(IMPORTED_META_KEY);
      req.onsuccess = () => resolve((req.result as WorkspaceMetaRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    if (!meta) return null;

    const rawEntries = await new Promise<PersistedEntryRecord[]>((resolve, reject) => {
      const tx = db.transaction(ENTRIES_STORE, "readonly");
      const req = tx.objectStore(ENTRIES_STORE).getAll();
      req.onsuccess = () => resolve((req.result as PersistedEntryRecord[] | undefined) ?? []);
      req.onerror = () => reject(req.error);
    });

    const files = new Map<string, File>();
    const dirs: string[] = [];

    for (const rec of rawEntries) {
      if (rec.kind === "dir") {
        dirs.push(rec.path);
        continue;
      }
      const file =
        rec.blob instanceof File && rec.blob.name === rec.name
          ? rec.blob
          : new File([rec.blob], rec.name, {
              lastModified: rec.lastModified,
              type: rec.blob.type || "application/octet-stream",
            });
      files.set(rec.path, file);
    }

    return {
      id: meta.id,
      label: meta.label,
      files,
      dirs,
      omittedLargeCount: meta.omittedLargeCount,
    };
  } finally {
    db.close();
  }
}

export async function putPersistedWorkspaceFile(
  path: string,
  data: File | Uint8Array,
  mtimeMs: number,
): Promise<void> {
  const byteLength = data instanceof Blob ? data.size : data.byteLength;
  if (byteLength > MAX_PERSIST_SINGLE_FILE_BYTES) return;

  const db = await openWorkspaceDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ENTRIES_STORE, "readwrite");
      const rec: PersistedEntryRecord = {
        path,
        kind: "file",
        name: fileNameFromPath(path),
        blob: toPersistedBlob(data),
        lastModified: mtimeMs,
      };
      tx.objectStore(ENTRIES_STORE).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function putPersistedWorkspaceDir(path: string): Promise<void> {
  if (!path || path === "/") return;
  const db = await openWorkspaceDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ENTRIES_STORE, "readwrite");
      const rec: PersistedEntryRecord = { path, kind: "dir" };
      tx.objectStore(ENTRIES_STORE).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function deletePersistedWorkspacePaths(paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return;
  const db = await openWorkspaceDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ENTRIES_STORE, "readwrite");
      const store = tx.objectStore(ENTRIES_STORE);
      for (const path of paths) {
        store.delete(path);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function clearPersistedImportedWorkspace(): Promise<void> {
  const db = await openWorkspaceDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([META_STORE, ENTRIES_STORE], "readwrite");
      tx.objectStore(META_STORE).clear();
      tx.objectStore(ENTRIES_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
