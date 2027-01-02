export const CLANGD_PREFERENCE_KEY = "embed-ide:clangd-enabled:v1";

type StorageReader = Pick<Storage, "getItem">;
type StorageWriter = Pick<Storage, "setItem">;

const listeners = new Set<(enabled: boolean) => void>();

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * clangd is opt-in (default off) because enabling it downloads a ~91 MB archive
 * into the browser VM. Basic Arduino/C++ IntelliSense works without it.
 */
export function isClangdEnabled(storage?: StorageReader | null): boolean {
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store) return false;
  try {
    return store.getItem(CLANGD_PREFERENCE_KEY) === "true";
  } catch {
    return false;
  }
}

export function setClangdEnabled(enabled: boolean, storage?: StorageWriter | null): void {
  const store = storage === undefined ? defaultStorage() : storage;
  if (store) {
    try {
      store.setItem(CLANGD_PREFERENCE_KEY, String(enabled));
    } catch {
      // Ignore storage quota or restricted-context failures.
    }
  }
  for (const listener of listeners) {
    listener(enabled);
  }
}

export function subscribeClangdPreference(listener: (enabled: boolean) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
