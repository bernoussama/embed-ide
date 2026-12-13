import "fake-indexeddb/auto";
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

describe("IndexedDB workspace persistence", () => {
  it("restores and updates existing version 1 folders after upgrade", async () => {
    const { loadPersistedImportedWorkspace, putPersistedWorkspaceFile } =
      await import("./workspace-persistence.ts");
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("embed-ide-workspace-db", 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("meta", { keyPath: "key" }).put({
          key: "imported-workspace",
          id: "legacy",
          label: "Legacy",
          omittedLargeCount: 0,
          updatedAt: 0,
        });
        db.createObjectStore("entries", { keyPath: "path" }).put({
          kind: "file",
          path: "/old",
          name: "old",
          blob: new Blob(["saved"]),
          lastModified: 0,
        });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
    const restored = await loadPersistedImportedWorkspace();
    expect(await restored?.files.get("/old")?.text()).toBe("saved");
    await putPersistedWorkspaceFile("legacy", "/old", new TextEncoder().encode("updated"), 1);
    expect(await (await loadPersistedImportedWorkspace())?.files.get("/old")?.text()).toBe(
      "updated",
    );
  });

  it("keeps the published workspace when a staged import is interrupted", async () => {
    const {
      clearPersistedImportedWorkspace,
      savePersistedImportedWorkspace,
      loadPersistedImportedWorkspace,
    } = await import("./workspace-persistence.ts");
    await clearPersistedImportedWorkspace();
    await savePersistedImportedWorkspace({
      id: "old",
      label: "Old",
      files: new Map([["/old", new File(["old"], "old")]]),
    });
    let calls = 0;
    const files = new Map(
      Array.from({ length: 101 }, (_, i) => [`/file${i}`, new File(["new"], `file${i}`)]),
    );
    const result = await savePersistedImportedWorkspace(
      { id: "new", label: "New", files },
      () => ++calls >= 3,
    );
    expect(result.published).toBe(false);
    const restored = await loadPersistedImportedWorkspace();
    expect(restored?.id).toBe("old");
    expect([...restored!.files.keys()]).toEqual(["/old"]);
  });

  it("orders edits after publication and ignores edits for another workspace", async () => {
    const {
      clearPersistedImportedWorkspace,
      savePersistedImportedWorkspace,
      loadPersistedImportedWorkspace,
      putPersistedWorkspaceFile,
      deletePersistedWorkspacePaths,
    } = await import("./workspace-persistence.ts");
    await clearPersistedImportedWorkspace();
    const save = savePersistedImportedWorkspace({
      id: "current",
      label: "Current",
      files: new Map([["/a", new File(["old"], "a")]]),
    });
    const edit = putPersistedWorkspaceFile("current", "/a", new TextEncoder().encode("edited"), 1);
    const stale = deletePersistedWorkspacePaths("previous", ["/a"]);
    await Promise.all([save, edit, stale]);
    expect(await (await loadPersistedImportedWorkspace())!.files.get("/a")!.text()).toBe("edited");
    await Promise.all([
      clearPersistedImportedWorkspace(),
      putPersistedWorkspaceFile("current", "/b", new Uint8Array([1]), 1),
    ]);
    expect(await loadPersistedImportedWorkspace()).toBeNull();
  });
});
