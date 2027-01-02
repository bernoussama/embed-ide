import { describe, expect, it } from "vite-plus/test";
import {
  CLANGD_PREFERENCE_KEY,
  isClangdEnabled,
  setClangdEnabled,
  subscribeClangdPreference,
} from "./clangd-preference.ts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("clangd opt-in preference", () => {
  it("defaults to disabled when unset or unavailable", () => {
    expect(isClangdEnabled(null)).toBe(false);
    expect(isClangdEnabled(memoryStorage())).toBe(false);
  });

  it("persists explicit opt-in and notifies subscribers", () => {
    const store = memoryStorage();
    const seen: boolean[] = [];
    const unsub = subscribeClangdPreference((enabled) => seen.push(enabled));

    setClangdEnabled(true, store);
    expect(store.getItem(CLANGD_PREFERENCE_KEY)).toBe("true");
    expect(isClangdEnabled(store)).toBe(true);

    setClangdEnabled(false, store);
    expect(store.getItem(CLANGD_PREFERENCE_KEY)).toBe("false");
    expect(isClangdEnabled(store)).toBe(false);

    unsub();
    expect(seen).toEqual([true, false]);
  });
});
