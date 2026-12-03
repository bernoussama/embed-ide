import type { LinkedPlatformIOConfig } from "./local-directory-fs.ts";

const DB_NAME = "embed-ide-db";
const DB_VERSION = 1;
const HANDLES_STORE = "handles";
const BOARD_PREFS_STORE = "boardPrefs";
const LAST_HANDLE_KEY = "last-workspace";

export interface SavedWorkspaceRecord {
  id: string;
  name: string;
  handle: FileSystemDirectoryHandle;
  platformIOConfig?: LinkedPlatformIOConfig;
  updatedAt: number;
}

interface BoardPrefRecord {
  projectId: string;
  fqbn: string;
  updatedAt: number;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HANDLES_STORE)) {
        db.createObjectStore(HANDLES_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(BOARD_PREFS_STORE)) {
        db.createObjectStore(BOARD_PREFS_STORE, { keyPath: "projectId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRecentDirectory(
  handle: FileSystemDirectoryHandle,
  platformIOConfig?: LinkedPlatformIOConfig,
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLES_STORE, "readwrite");
      const record: SavedWorkspaceRecord = {
        id: LAST_HANDLE_KEY,
        name: handle.name,
        handle,
        platformIOConfig,
        updatedAt: Date.now(),
      };
      tx.objectStore(HANDLES_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function loadRecentDirectory(): Promise<SavedWorkspaceRecord | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    return await new Promise<SavedWorkspaceRecord | null>((resolve, reject) => {
      const tx = db.transaction(HANDLES_STORE, "readonly");
      const req = tx.objectStore(HANDLES_STORE).get(LAST_HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as SavedWorkspaceRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function queryDirectoryPermission(
  handle: FileSystemDirectoryHandle,
  mode: "read" | "readwrite" = "readwrite",
): Promise<PermissionState | "unsupported"> {
  try {
    if (typeof handle.queryPermission !== "function") return "unsupported";
    return await handle.queryPermission({ mode });
  } catch {
    return "unsupported";
  }
}

export async function ensureDirectoryPermission(
  handle: FileSystemDirectoryHandle,
  mode: "read" | "readwrite" = "readwrite",
): Promise<boolean> {
  const current = await handle.queryPermission?.({ mode });
  if (current === "granted") return true;
  const requested = await handle.requestPermission?.({ mode });
  return requested === "granted";
}

export async function saveProjectBoardFqbn(projectId: string, fqbn: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BOARD_PREFS_STORE, "readwrite");
      const record: BoardPrefRecord = {
        projectId,
        fqbn,
        updatedAt: Date.now(),
      };
      tx.objectStore(BOARD_PREFS_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function loadProjectBoardFqbn(projectId: string): Promise<string | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(BOARD_PREFS_STORE, "readonly");
      const req = tx.objectStore(BOARD_PREFS_STORE).get(projectId);
      req.onsuccess = () => {
        const rec = req.result as BoardPrefRecord | undefined;
        resolve(rec?.fqbn ?? null);
      };
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function clearProjectBoardFqbn(projectId: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BOARD_PREFS_STORE, "readwrite");
      tx.objectStore(BOARD_PREFS_STORE).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
