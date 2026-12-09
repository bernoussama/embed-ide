import { describe, expect, it } from "vite-plus/test";
import {
  loadOpenTabsSnapshot,
  loadWorkspaceSessionHint,
  MAX_RESTORED_TABS,
  saveOpenTabsSnapshot,
  saveWorkspaceSessionHint,
  selectFilesForPersistence,
} from "./workspace-persistence.ts";

function makeMemoryStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function makeSizedFile(name: string, size: number): File {
  const f = new File(["x"], name, { type: "text/plain" });
  Object.defineProperty(f, "size", { value: size, configurable: true });
  return f;
}

describe("workspace-persistence", () => {
  it("saves and loads valid workspace session hints while ignoring corrupt storage", () => {
    const storage = makeMemoryStorage();
    expect(loadWorkspaceSessionHint(storage)).toBeNull();

    saveWorkspaceSessionHint({ kind: "starter" }, storage);
    expect(loadWorkspaceSessionHint(storage)).toEqual({ kind: "starter" });

    saveWorkspaceSessionHint({ kind: "local", name: "esp32-fw" }, storage);
    expect(loadWorkspaceSessionHint(storage)).toEqual({ kind: "local", name: "esp32-fw" });

    saveWorkspaceSessionHint(
      { kind: "imported", id: "imported:42", label: "rust-embassy" },
      storage,
    );
    expect(loadWorkspaceSessionHint(storage)).toEqual({
      kind: "imported",
      id: "imported:42",
      label: "rust-embassy",
    });

    storage.setItem("embed-ide:active-workspace:v1", "{bad-json");
    expect(loadWorkspaceSessionHint(storage)).toBeNull();

    storage.setItem("embed-ide:active-workspace:v1", JSON.stringify({ kind: "imported", id: "" }));
    expect(loadWorkspaceSessionHint(storage)).toBeNull();
  });

  it("saves and restores open editor tabs snapshot with bounds and sanitization", () => {
    const storage = makeMemoryStorage();
    expect(loadOpenTabsSnapshot(storage)).toBeNull();

    const manyPaths = Array.from({ length: 20 }, (_, i) => `/src/file${i}.rs`);
    saveOpenTabsSnapshot(
      {
        workspaceId: "imported:99",
        paths: manyPaths,
        activePath: "/src/file3.rs",
      },
      storage,
    );

    const restored = loadOpenTabsSnapshot(storage);
    expect(restored?.workspaceId).toBe("imported:99");
    expect(restored?.paths).toHaveLength(MAX_RESTORED_TABS);
    expect(restored?.activePath).toBe("/src/file3.rs");

    storage.setItem("embed-ide:open-tabs:v1", JSON.stringify({ workspaceId: "x", paths: "bad" }));
    expect(loadOpenTabsSnapshot(storage)).toBeNull();
  });

  it("filters oversized individual files and enforces total byte budget for IndexedDB cache", () => {
    const files = new Map<string, File>([
      ["/Cargo.toml", makeSizedFile("Cargo.toml", 500)],
      ["/too-big.bin", makeSizedFile("too-big.bin", 3000)],
      ["/src/main.rs", makeSizedFile("main.rs", 800)],
      ["/src/overflow.rs", makeSizedFile("overflow.rs", 900)],
    ]);

    const selected = selectFilesForPersistence(files, {
      maxSingleBytes: 1500,
      maxTotalBytes: 1500,
    });

    expect(selected.entries.map((e) => e.path)).toEqual(["/Cargo.toml", "/src/main.rs"]);
    expect(selected.totalBytes).toBe(1300);
    expect(selected.omittedLargeCount).toBe(2);
  });
});
