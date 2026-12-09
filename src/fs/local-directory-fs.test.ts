import { describe, expect, it } from "vite-plus/test";
import { FsError } from "unkernel/web";
import { LocalDirectoryFs } from "./local-directory-fs.ts";
import {
  inferPlatformIOConfigPath,
  readWorkspacePlatformIOProject,
} from "../toolchain/platformio.ts";
import { MAX_EDITOR_FILE_BYTES, MAX_IMPORTED_FILES } from "./workspace.ts";

class InMemoryFileHandle {
  readonly kind = "file" as const;
  name: string;
  #bytes: Uint8Array;
  #lastModified: number;

  constructor(name: string, content: string | Uint8Array = "") {
    this.name = name;
    this.#bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    this.#lastModified = Date.now();
  }

  async getFile(): Promise<File> {
    const copy = new Uint8Array(this.#bytes.byteLength);
    copy.set(this.#bytes);
    return new File([copy], this.name, { lastModified: this.#lastModified });
  }

  async createWritable(options?: {
    keepExistingData?: boolean;
  }): Promise<FileSystemWritableFileStream> {
    let buffer = options?.keepExistingData ? this.#bytes.slice() : new Uint8Array(0);
    const commit = (next: Uint8Array) => {
      this.#bytes = next;
      this.#lastModified = Date.now();
    };
    return {
      write: async (data: BufferSource | string) => {
        if (typeof data === "string") {
          buffer = new TextEncoder().encode(data);
        } else if (data instanceof ArrayBuffer) {
          buffer = new Uint8Array(data.slice(0));
        } else {
          buffer = new Uint8Array(
            data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
          );
        }
      },
      truncate: async (size: number) => {
        const next = new Uint8Array(size);
        next.set(buffer.subarray(0, Math.min(buffer.length, size)));
        buffer = next;
      },
      close: async () => {
        commit(buffer);
      },
      abort: async () => {},
      seek: async () => {},
      locked: false,
      getWriter: () => {
        throw new Error("not implemented");
      },
    } as unknown as FileSystemWritableFileStream;
  }

  async isSameEntry(other: FileSystemHandle): Promise<boolean> {
    return (other as unknown) === this;
  }
}

class InMemoryDirHandle {
  readonly kind = "directory" as const;
  name: string;
  readonly children = new Map<string, InMemoryFileHandle | InMemoryDirHandle>();

  constructor(name: string) {
    this.name = name;
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandle> {
    const existing = this.children.get(name);
    if (existing) {
      if (existing.kind !== "file") {
        throw new DOMException("Type mismatch", "TypeMismatchError");
      }
      return existing as unknown as FileSystemFileHandle;
    }
    if (!options?.create) {
      throw new DOMException("Not found", "NotFoundError");
    }
    const created = new InMemoryFileHandle(name);
    this.children.set(name, created);
    return created as unknown as FileSystemFileHandle;
  }

  async getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileSystemDirectoryHandle> {
    const existing = this.children.get(name);
    if (existing) {
      if (existing.kind !== "directory") {
        throw new DOMException("Type mismatch", "TypeMismatchError");
      }
      return existing as unknown as FileSystemDirectoryHandle;
    }
    if (!options?.create) {
      throw new DOMException("Not found", "NotFoundError");
    }
    const created = new InMemoryDirHandle(name);
    this.children.set(name, created);
    return created as unknown as FileSystemDirectoryHandle;
  }

  async removeEntry(name: string, options?: { recursive?: boolean }): Promise<void> {
    const existing = this.children.get(name);
    if (!existing) throw new DOMException("Not found", "NotFoundError");
    if (existing.kind === "directory" && existing.children.size > 0 && !options?.recursive) {
      throw new DOMException("Directory not empty", "InvalidModificationError");
    }
    this.children.delete(name);
  }

  async *entries(): AsyncIterableIterator<[string, FileSystemHandle]> {
    for (const [k, v] of this.children.entries()) {
      yield [k, v as unknown as FileSystemHandle];
    }
  }
}

function makeFixtureRoot(): InMemoryDirHandle {
  const root = new InMemoryDirHandle("my-firmware");
  const git = new InMemoryDirHandle(".git");
  git.children.set("HEAD", new InMemoryFileHandle("HEAD", "ref: refs/heads/main\n"));
  root.children.set(".git", git);

  const src = new InMemoryDirHandle("src");
  src.children.set(
    "main.ino",
    new InMemoryFileHandle("main.ino", "void setup() {}\nvoid loop() {}\n"),
  );
  root.children.set("src", src);
  root.children.set("README.md", new InMemoryFileHandle("README.md", "# Firmware\n"));
  return root;
}

describe("LocalDirectoryFs", () => {
  it("hides .git from readdir and listTree while exposing project files", async () => {
    const fs = new LocalDirectoryFs(makeFixtureRoot() as unknown as FileSystemDirectoryHandle);

    const rootEntries = await fs.readdir("/");
    expect(rootEntries.map((e) => e.name)).toEqual(["src", "README.md"]);

    const tree = await fs.listTree();
    expect(tree.map((e) => e.path)).toEqual(["/src", "/README.md"]);
    expect(tree[0]?.children?.map((c) => c.path)).toEqual(["/src/main.ino"]);
  });

  it("blocks reads and writes inside .git without modifying host git metadata", async () => {
    const root = makeFixtureRoot();
    const fs = new LocalDirectoryFs(root as unknown as FileSystemDirectoryHandle);

    await expect(fs.getattr("/.git/HEAD")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      fs.open("/.git/HEAD", { read: true, write: false, truncate: false, append: false }),
    ).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(fs.create("/.git/hack", 0o644)).rejects.toMatchObject({ code: "EACCES" });
    await expect(fs.mkdir("/.git/sub", 0o755)).rejects.toMatchObject({ code: "EACCES" });
    await expect(fs.remove("/.git/HEAD", false)).rejects.toMatchObject({ code: "EACCES" });
    await expect(fs.writeFileText("/.git/HEAD", "corrupted")).rejects.toMatchObject({
      code: "EACCES",
    });

    const gitDir = root.children.get(".git") as InMemoryDirHandle;
    const headFile = await (gitDir.children.get("HEAD") as InMemoryFileHandle).getFile();
    expect(await headFile.text()).toBe("ref: refs/heads/main\n");
  });

  it("supports Fs create, open, write, fsync, truncate, rename, and remove", async () => {
    const root = makeFixtureRoot();
    const fs = new LocalDirectoryFs(root as unknown as FileSystemDirectoryHandle);

    const created = await fs.create("/src/helper.h", 0o644);
    const bytes = new TextEncoder().encode("#pragma once\n");
    expect(created.write?.(0, bytes)).toBe(bytes.length);
    await created.close?.();

    expect(await fs.readFileText("/src/helper.h")).toBe("#pragma once\n");

    await fs.setattr("/src/helper.h", { size: 7 });
    expect(await fs.readFileText("/src/helper.h")).toBe("#pragma");

    await fs.mkdir("/include", 0o755);
    await fs.rename("/src/helper.h", "/include/helper.h");
    expect(await fs.readFileText("/include/helper.h")).toBe("#pragma");

    await expect(fs.getattr("/src/helper.h")).rejects.toBeInstanceOf(FsError);
    await expect(fs.remove("/include", true)).rejects.toMatchObject({ code: "ENOTEMPTY" });

    await fs.remove("/include/helper.h", false);
    await fs.remove("/include", true);
    expect((await fs.readdir("/")).map((e) => e.name)).toEqual(["src", "README.md"]);
  });

  it("detects the mounted PlatformIO project when the sidebar omits its config", async () => {
    const root = makeFixtureRoot();
    root.children.set(
      "platformio.ini",
      new InMemoryFileHandle(
        "platformio.ini",
        "[env:uno]\nplatform = atmelavr\nboard = uno\nframework = arduino\n",
      ),
    );
    const fs = new LocalDirectoryFs(root as unknown as FileSystemDirectoryHandle);
    const tree = (await fs.listTree()).filter((entry) => entry.name !== "platformio.ini");
    expect(inferPlatformIOConfigPath("/src/main.cpp", tree)).toBeNull();
    const project = await readWorkspacePlatformIOProject(fs, "/src/main.cpp", tree);
    expect(project?.configPath).toBe("/platformio.ini");
    expect(project?.environments.map((env) => env.name)).toEqual(["uno"]);
  });

  it("reports how to open a PlatformIO project when Chromium rejects the INI filename", async () => {
    const root = makeFixtureRoot();
    root.getFileHandle = async () => {
      throw new TypeError(
        "Failed to execute 'getFileHandle' on 'FileSystemDirectoryHandle': Name is not allowed.",
      );
    };
    const fs = new LocalDirectoryFs(root as unknown as FileSystemDirectoryHandle);
    await expect(readWorkspacePlatformIOProject(fs, null, [])).rejects.toThrow(
      "Use Link platformio.ini to select the original file.",
    );
  });

  it("reads a linked config in place when mounted directory lookups reject INI files", async () => {
    const root = makeFixtureRoot();
    const config = new InMemoryFileHandle("platformio.ini", "[env:uno]");
    const handle = config as unknown as FileSystemFileHandle;
    const directory = root as unknown as FileSystemDirectoryHandle;
    directory.resolve = async (entry) => (entry === handle ? ["platformio.ini"] : null);
    const rejectIni = async () => {
      throw new TypeError(
        "Failed to execute 'getFileHandle' on 'FileSystemDirectoryHandle': Name is not allowed.",
      );
    };
    root.getFileHandle = rejectIni;
    const src = root.children.get("src") as InMemoryDirHandle;
    src.getFileHandle = rejectIni;
    const fs = new LocalDirectoryFs(directory);
    await expect(
      fs.linkPlatformIOConfig(
        new InMemoryFileHandle("platformio.ini", "") as unknown as FileSystemFileHandle,
      ),
    ).rejects.toThrow("inside the mounted folder");
    const linked = await fs.linkPlatformIOConfig(handle);

    const reopened = new LocalDirectoryFs(directory, { platformIOConfig: linked });
    const tree = await reopened.listTree();
    expect(tree.some((entry) => entry.path === "/platformio.ini")).toBe(true);
    const project = await readWorkspacePlatformIOProject(reopened, "/src/main.ino", tree);
    expect(project?.environments.map((env) => env.name)).toEqual(["uno"]);
    await reopened.writeFileText("/platformio.ini", "[env:nano]");
    expect(await (await handle.getFile()).text()).toBe("[env:nano]");
  });

  it("keeps root and shallower sibling files when a deep subtree fills the file limit", async () => {
    const root = makeFixtureRoot();
    const lib = new InMemoryDirHandle("lib");
    const vendor = new InMemoryDirHandle("vendor");
    lib.children.set("vendor", vendor);
    for (let i = 0; i < MAX_IMPORTED_FILES; i += 1) {
      const name = `header-${i}.h`;
      vendor.children.set(name, new InMemoryFileHandle(name, ""));
    }
    root.children.set("lib", lib);
    root.children.set("platformio.ini", new InMemoryFileHandle("platformio.ini", "[env:uno]"));
    const fs = new LocalDirectoryFs(root as unknown as FileSystemDirectoryHandle);
    const tree = await fs.listTree();
    expect(inferPlatformIOConfigPath("/src/main.cpp", tree)).toBe("/platformio.ini");
    expect(tree.find((entry) => entry.path === "/src")?.children).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "/src/main.ino" })]),
    );
  });

  it("skips ignored build directories in listTree and guards readFileText on binary/oversized files", async () => {
    const root = makeFixtureRoot();
    const nm = new InMemoryDirHandle("node_modules");
    nm.children.set("dep.js", new InMemoryFileHandle("dep.js", "module.exports = {};"));
    root.children.set("node_modules", nm);

    const pio = new InMemoryDirHandle(".pio");
    pio.children.set("build.log", new InMemoryFileHandle("build.log", "ok"));
    root.children.set(".pio", pio);

    root.children.set(".DS_Store", new InMemoryFileHandle(".DS_Store", "junk"));
    root.children.set("target.h", new InMemoryFileHandle("target.h", "#pragma once\n"));
    root.children.set(
      "fw.bin",
      new InMemoryFileHandle("fw.bin", new Uint8Array([0x01, 0x00, 0x02])),
    );

    const huge = new InMemoryFileHandle("huge.txt", "tiny");
    huge.getFile = async () => {
      const f = new File(["tiny"], "huge.txt");
      Object.defineProperty(f, "size", { value: MAX_EDITOR_FILE_BYTES + 1 });
      return f;
    };
    root.children.set("huge.txt", huge);

    const fs = new LocalDirectoryFs(root as unknown as FileSystemDirectoryHandle);
    const tree = await fs.listTree();
    expect(tree.map((e) => e.path)).toEqual([
      "/src",
      "/fw.bin",
      "/huge.txt",
      "/README.md",
      "/target.h",
    ]);

    expect(await fs.readFileText("/target.h")).toBe("#pragma once\n");
    await expect(fs.readFileText("/fw.bin")).rejects.toThrow(/binary/i);
    await expect(fs.readFileText("/huge.txt")).rejects.toThrow(/too large/i);
  });
});
