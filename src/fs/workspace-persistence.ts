export const MAX_PERSIST_SINGLE_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_PERSIST_TOTAL_BYTES = 150 * 1024 * 1024;
export const PERSIST_BATCH_SIZE = 100;
export const MAX_RESTORED_TABS = 12;

const SESSION_HINT_KEY = "embed-ide:active-workspace:v1";
const OPEN_TABS_KEY = "embed-ide:open-tabs:v1";

const DB_NAME = "embed-ide-workspace-db";
const DB_VERSION = 2;
const GENERATIONS_STORE = "generation-entries";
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
  generation?: string;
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
      if (!db.objectStoreNames.contains(GENERATIONS_STORE)) {
        db.createObjectStore(GENERATIONS_STORE, { keyPath: ["generation", "path"] });
      }
    };
    let blocked = false;
    req.onblocked = () => {
      blocked = true;
      reject(new Error("Close other embed-ide tabs to upgrade the workspace cache."));
    };
    req.onsuccess = () => {
      const db = req.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = () => db.close();
      resolve(db);
    };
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

// Serialize operations within this page, including clear and import publication.
let pending: Promise<unknown> = Promise.resolve();
function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation);
  pending = result.catch(() => undefined);
  return result;
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Workspace transaction aborted"));
    tx.onerror = () => reject(tx.error ?? new Error("Workspace transaction failed"));
  });
}

export function savePersistedImportedWorkspace(
  opts: { id: string; label: string; files: ReadonlyMap<string, File>; dirs?: readonly string[] },
  isCancelled?: () => boolean,
): Promise<{ persistedCount: number; omittedLargeCount: number; published: boolean }> {
  const { entries, omittedLargeCount } = selectFilesForPersistence(opts.files);
  const records: PersistedEntryRecord[] = entries.map(({ path, file }) => ({
    path,
    kind: "file",
    name: file.name || fileNameFromPath(path),
    blob: file,
    lastModified: file.lastModified,
  }));
  for (const path of opts.dirs ?? []) {
    if (path && path !== "/") records.push({ path, kind: "dir" });
  }
  return enqueue(async () => {
    const cancelled = () => isCancelled?.() ?? false;
    const skipped = { persistedCount: 0, omittedLargeCount, published: false };
    if (cancelled()) return skipped;
    const db = await openWorkspaceDb();
    if (!db) throw new Error("IndexedDB is unavailable");
    const generation = crypto.randomUUID();
    let published = false;
    try {
      for (let i = 0; i < records.length; i += PERSIST_BATCH_SIZE) {
        if (cancelled()) return skipped;
        const tx = db.transaction(GENERATIONS_STORE, "readwrite");
        for (const record of records.slice(i, i + PERSIST_BATCH_SIZE)) {
          tx.objectStore(GENERATIONS_STORE).put({ ...record, generation });
        }
        await transactionDone(tx);
      }
      if (cancelled()) return skipped;
      const tx = db.transaction([META_STORE, ENTRIES_STORE, GENERATIONS_STORE], "readwrite");
      tx.objectStore(ENTRIES_STORE).clear();
      const previous = tx.objectStore(META_STORE).get(IMPORTED_META_KEY);
      previous.onsuccess = () => {
        const oldGeneration = (previous.result as WorkspaceMetaRecord | undefined)?.generation;
        if (oldGeneration) {
          tx.objectStore(GENERATIONS_STORE).delete(
            IDBKeyRange.bound([oldGeneration, ""], [oldGeneration, "\uffff"]),
          );
        }
      };
      const meta: WorkspaceMetaRecord = {
        key: IMPORTED_META_KEY,
        id: opts.id,
        label: opts.label,
        omittedLargeCount,
        updatedAt: Date.now(),
        generation,
      };
      tx.objectStore(META_STORE).put(meta);
      await transactionDone(tx);
      published = true;
      return { persistedCount: entries.length, omittedLargeCount, published: true };
    } finally {
      if (!published) {
        try {
          const tx = db.transaction(GENERATIONS_STORE, "readwrite");
          tx.objectStore(GENERATIONS_STORE).delete(
            IDBKeyRange.bound([generation, ""], [generation, "\uffff"]),
          );
          await transactionDone(tx);
        } catch {
          /* Preserve the original failure. */
        }
      }
      db.close();
    }
  });
}

export async function loadPersistedImportedWorkspace(): Promise<PersistedImportedWorkspace | null> {
  // Wait for pending operations so callers observe the latest completed write.
  await pending;
  const db = await openWorkspaceDb();
  if (!db) return null;
  try {
    const tx = db.transaction([META_STORE, ENTRIES_STORE, GENERATIONS_STORE], "readonly");
    const metaReq = tx.objectStore(META_STORE).get(IMPORTED_META_KEY);
    const result = await new Promise<{
      meta: WorkspaceMetaRecord;
      entries: PersistedEntryRecord[];
    } | null>((resolve, reject) => {
      metaReq.onerror = () => reject(metaReq.error);
      metaReq.onsuccess = () => {
        const meta = metaReq.result as WorkspaceMetaRecord | undefined;
        if (!meta) {
          resolve(null);
          return;
        }
        const req = meta.generation
          ? tx
              .objectStore(GENERATIONS_STORE)
              .getAll(IDBKeyRange.bound([meta.generation, ""], [meta.generation, "\uffff"]))
          : tx.objectStore(ENTRIES_STORE).getAll();
        req.onsuccess = () => resolve({ meta, entries: req.result as PersistedEntryRecord[] });
        req.onerror = () => reject(req.error);
      };
    });
    if (!result) return null;
    const files = new Map<string, File>();
    const dirs: string[] = [];
    for (const rec of result.entries) {
      if (rec.kind === "dir") {
        dirs.push(rec.path);
        continue;
      }
      files.set(
        rec.path,
        new File([rec.blob], rec.name, {
          lastModified: rec.lastModified,
          type: rec.blob.type || "application/octet-stream",
        }),
      );
    }
    return {
      id: result.meta.id,
      label: result.meta.label,
      files,
      dirs,
      omittedLargeCount: result.meta.omittedLargeCount,
    };
  } finally {
    db.close();
  }
}

function mutateWorkspace(
  id: string,
  mutate: (store: IDBObjectStore, generation?: string) => void,
): Promise<void> {
  return enqueue(async () => {
    const db = await openWorkspaceDb();
    if (!db) throw new Error("IndexedDB is unavailable");
    try {
      const tx = db.transaction([META_STORE, ENTRIES_STORE, GENERATIONS_STORE], "readwrite");
      const req = tx.objectStore(META_STORE).get(IMPORTED_META_KEY);
      req.onsuccess = () => {
        const meta = req.result as WorkspaceMetaRecord | undefined;
        if (meta?.id === id)
          mutate(
            tx.objectStore(meta.generation ? GENERATIONS_STORE : ENTRIES_STORE),
            meta.generation,
          );
      };
      await transactionDone(tx);
    } finally {
      db.close();
    }
  });
}

export function putPersistedWorkspaceFile(
  id: string,
  path: string,
  data: File | Uint8Array,
  mtimeMs: number,
): Promise<void> {
  const byteLength = data instanceof Blob ? data.size : data.byteLength;
  if (byteLength > MAX_PERSIST_SINGLE_FILE_BYTES)
    return Promise.reject(new Error(`File too large to cache: ${path}`));
  return mutateWorkspace(id, (store, generation) => {
    const rec: PersistedEntryRecord = {
      path,
      kind: "file",
      name: fileNameFromPath(path),
      blob: toPersistedBlob(data),
      lastModified: mtimeMs,
    };
    store.put(generation ? { ...rec, generation } : rec);
  });
}

export function putPersistedWorkspaceDir(id: string, path: string): Promise<void> {
  if (!path || path === "/") return Promise.resolve();
  return mutateWorkspace(id, (store, generation) => {
    const rec: PersistedEntryRecord = { path, kind: "dir" };
    store.put(generation ? { ...rec, generation } : rec);
  });
}

export function deletePersistedWorkspacePaths(id: string, paths: readonly string[]): Promise<void> {
  if (!paths.length) return Promise.resolve();
  return mutateWorkspace(id, (store, generation) => {
    for (const path of paths) store.delete(generation ? [generation, path] : path);
  });
}

export function clearPersistedImportedWorkspace(): Promise<void> {
  return enqueue(async () => {
    const db = await openWorkspaceDb();
    if (!db) throw new Error("IndexedDB is unavailable");
    try {
      const tx = db.transaction([META_STORE, ENTRIES_STORE, GENERATIONS_STORE], "readwrite");
      tx.objectStore(META_STORE).delete(IMPORTED_META_KEY);
      tx.objectStore(ENTRIES_STORE).clear();
      tx.objectStore(GENERATIONS_STORE).clear();
      await transactionDone(tx);
    } finally {
      db.close();
    }
  });
}
