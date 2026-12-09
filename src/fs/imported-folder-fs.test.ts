import { describe, expect, it } from "vite-plus/test";
import { FsError } from "unkernel/web";
import { indexImportedFolderFiles } from "./imported-files.ts";
import { ImportedFolderFs, type ImportedFsMutation } from "./imported-folder-fs.ts";
import { MAX_EDITOR_FILE_BYTES } from "./workspace.ts";

function makeLazyFile(
  name: string,
  content: string | Uint8Array,
  webkitRelativePath?: string,
  options?: { forbidFullRead?: boolean; reportedSize?: number },
): File {
  const payload = typeof content === "string" ? content : new Uint8Array(content);
  const file = new File([payload as BlobPart], name, {
    type: "application/octet-stream",
    lastModified: 1700000000000,
  });
  if (webkitRelativePath !== undefined) {
    Object.defineProperty(file, "webkitRelativePath", {
      value: webkitRelativePath,
      configurable: true,
    });
  }
  if (options?.reportedSize !== undefined) {
    Object.defineProperty(file, "size", {
      value: options.reportedSize,
      configurable: true,
    });
  }
  if (options?.forbidFullRead) {
    const fail = () => {
      throw new Error(`Unexpected full read of ${webkitRelativePath ?? name}`);
    };
    Object.defineProperty(file, "text", { value: fail, configurable: true });
    Object.defineProperty(file, "arrayBuffer", { value: fail, configurable: true });
    Object.defineProperty(file, "bytes", { value: fail, configurable: true });
  }
  return file;
}

describe("ImportedFolderFs", () => {
  it("indexes and lists files without eagerly reading any file bytes", async () => {
    const { rootName, files } = indexImportedFolderFiles([
      makeLazyFile("blink.ino", "void setup() {}\n", "demo/blink.ino", { forbidFullRead: true }),
      makeLazyFile("firmware.bin", new Uint8Array([0x00, 0x01, 0x02]), "demo/build/firmware.bin", {
        forbidFullRead: true,
      }),
      makeLazyFile("huge.bin", "x", "demo/huge.bin", {
        forbidFullRead: true,
        reportedSize: MAX_EDITOR_FILE_BYTES + 1024,
      }),
    ]);

    const fs = new ImportedFolderFs({ id: "imported:test", label: rootName, files });

    const tree = await fs.listTree();
    expect(tree.map((e) => e.path)).toEqual(["/build", "/blink.ino", "/huge.bin"]);

    const rootDir = await fs.readdir("/");
    expect(rootDir.map((e) => [e.name, e.type])).toEqual([
      ["build", "dir"],
      ["blink.ino", "file"],
      ["huge.bin", "file"],
    ]);

    const stat = await fs.getattr("/huge.bin");
    expect(stat.size).toBe(MAX_EDITOR_FILE_BYTES + 1024);

    // Rejects oversized file before allocating arrayBuffer
    await expect(fs.readFileText("/huge.bin")).rejects.toThrow(/too large/i);
  });

  it("reads binary slices lazily without loading full file", async () => {
    const fs = new ImportedFolderFs({
      id: "imported:slice",
      label: "slice",
      files: new Map([
        ["/assets/blob.bin", makeLazyFile("blob.bin", new Uint8Array([10, 0, 20, 30, 40, 50]))],
      ]),
    });

    const fh = await fs.open("/assets/blob.bin", {
      read: true,
      write: false,
      truncate: false,
      append: false,
    });
    const slice = await fh.read(2, 3);
    expect([...slice]).toEqual([20, 30, 40]);

    // readFileText refuses binary NUL-containing blobs
    await expect(fs.readFileText("/assets/blob.bin")).rejects.toThrow(/binary/i);
  });

  it("supports copy-on-write edits, create, mkdir, rename, setattr, remove, and watch", async () => {
    const originalFile = makeLazyFile("lazy.txt", "hello world");
    const fs = new ImportedFolderFs({
      id: "imported:cow",
      label: "cow",
      files: new Map([
        ["/src/main.ino", makeLazyFile("main.ino", "int x = 1;\n")],
        ["/src/lazy.txt", originalFile],
      ]),
    });

    const watched: string[][] = [];
    const unwatch = fs.watch((paths) => watched.push(paths));

    // Create + write via FsFile
    const created = await fs.create("/src/new.h", 0o644);
    const bytes = new TextEncoder().encode("#define PIN 13\n");
    expect(created.write?.(0, bytes)).toBe(bytes.length);
    await created.close?.();
    expect(await fs.readFileText("/src/new.h")).toBe("#define PIN 13\n");

    // Promote + append via open({ write: true, append: true })
    const appended = await fs.open("/src/main.ino", {
      read: true,
      write: true,
      truncate: false,
      append: true,
    });
    const tail = new TextEncoder().encode("void loop() {}\n");
    await appended.write?.(0, tail);
    await appended.close?.();
    expect(await fs.readFileText("/src/main.ino")).toBe("int x = 1;\nvoid loop() {}\n");

    // Truncate lazy File cleanly
    await fs.setattr("/src/lazy.txt", { size: 5 });
    expect(await fs.readFileText("/src/lazy.txt")).toBe("hello");

    // Directory mkdir & rename
    await fs.mkdir("/include", 0o755);
    await fs.rename("/src/new.h", "/include/new.h");
    expect(await fs.readFileText("/include/new.h")).toBe("#define PIN 13\n");
    await expect(fs.getattr("/src/new.h")).rejects.toMatchObject({ code: "ENOENT" });

    // Non-empty remove throws ENOTEMPTY, empty remove works
    await expect(fs.remove("/include", true)).rejects.toBeInstanceOf(FsError);
    await expect(fs.remove("/include", true)).rejects.toMatchObject({ code: "ENOTEMPTY" });
    await fs.remove("/include/new.h", false);
    await fs.remove("/include", true);

    // .git guard
    await expect(fs.mkdir("/.git", 0o755)).rejects.toMatchObject({ code: "EACCES" });
    await expect(fs.getattr("/.git/HEAD")).rejects.toMatchObject({ code: "ENOENT" });

    unwatch();
    expect(watched.length).toBeGreaterThan(0);
  });

  it("restores empty dirs and emits onMutation records for files, dirs, renames, and deletes", async () => {
    const mutations: ImportedFsMutation[] = [];
    const fs = new ImportedFolderFs({
      id: "imported:persist",
      label: "persist",
      files: new Map([["/Cargo.toml", makeLazyFile("Cargo.toml", '[package]\nname = "fw"\n')]]),
      dirs: ["/empty-dir", "/nested/empty", "/.git/ignored"],
      onMutation: (m) => mutations.push(m),
    });

    const tree = await fs.listTree();
    expect(tree.map((e) => e.path)).toEqual(["/empty-dir", "/nested", "/Cargo.toml"]);

    // Ignored UI dirs like .pio are omitted from listTree() while .pio/libdeps remains readable via fs.
    const pioFs = new ImportedFolderFs({
      id: "imported:pio",
      label: "pio",
      files: new Map([
        ["/platformio.ini", makeLazyFile("platformio.ini", "[env:uno]\n")],
        [
          "/.pio/libdeps/uno/AccelStepper/src/AccelStepper.h",
          makeLazyFile("AccelStepper.h", "class AccelStepper {};\n"),
        ],
      ]),
    });
    expect((await pioFs.listTree()).map((e) => e.path)).toEqual(["/platformio.ini"]);
    expect((await pioFs.readdir("/.pio/libdeps/uno")).map((e) => e.name)).toEqual(["AccelStepper"]);
    expect(await pioFs.readFileText("/.pio/libdeps/uno/AccelStepper/src/AccelStepper.h")).toContain(
      "AccelStepper",
    );

    await fs.createDir("/src/drivers");
    await fs.writeFileText("/src/drivers/i2c.rs", "pub fn init() {}\n");
    await fs.createFile("/src/lib.rs", "pub mod drivers;\n");

    const fh = await fs.open("/Cargo.toml", {
      read: true,
      write: true,
      truncate: false,
      append: true,
    });
    await fh.write?.(0, new TextEncoder().encode('version = "0.1.0"\n'));
    await fh.close?.();

    await fs.setattr("/src/lib.rs", { size: 7 });
    await fs.rename("/src/drivers", "/src/hal");
    await fs.rename("/src/lib.rs", "/src/mod.rs");
    await fs.deletePath("/src/hal");

    expect(mutations).toEqual([
      { type: "put-dir", path: "/src" },
      { type: "put-dir", path: "/src/drivers" },
      expect.objectContaining({ type: "put-file", path: "/src/drivers/i2c.rs" }),
      expect.objectContaining({ type: "put-file", path: "/src/lib.rs" }),
      expect.objectContaining({ type: "put-file", path: "/Cargo.toml" }),
      expect.objectContaining({ type: "put-file", path: "/src/lib.rs" }),
      { type: "delete", paths: ["/src/drivers", "/src/drivers/i2c.rs"] },
      { type: "put-dir", path: "/src/hal" },
      expect.objectContaining({ type: "put-file", path: "/src/hal/i2c.rs" }),
      { type: "delete", paths: ["/src/lib.rs"] },
      expect.objectContaining({ type: "put-file", path: "/src/mod.rs" }),
      { type: "delete", paths: ["/src/hal", "/src/hal/i2c.rs"] },
    ]);
  });
});
