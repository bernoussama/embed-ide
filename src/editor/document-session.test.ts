import { expect, it } from "vite-plus/test";
import { DocumentSession } from "./document-session.ts";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup() {
  const disk = new Map([
    ["a", "original"],
    ["b", "original"],
  ]);
  const fs = {
    async readFileText(path: string) {
      return disk.get(path)!;
    },
    async writeFileText(path: string, text: string) {
      disk.set(path, text);
    },
  };
  const session = new DocumentSession(fs);
  session.open("a", "original");
  session.open("b", "original");
  return { disk, fs, session };
}

it("acknowledges the written version while typing through a save and its watcher echo", async () => {
  const { session, fs, disk } = setup();
  const started = deferred();
  const finish = deferred();
  fs.writeFileText = async (path, text) => {
    disk.set(path, text);
    started.resolve();
    await finish.promise;
  };
  session.edit("a", "first");
  const save = session.save("a");
  await started.promise;
  session.edit("a", "second");
  const echo = session.refresh(["a"]);
  finish.resolve();
  await Promise.all([save, echo]);
  expect(session.tabs[0]).toMatchObject({
    content: "second",
    savedContent: "first",
    externalConflict: false,
  });
});

it("preflights all dirty files without a watcher and accepts only the disk version kept", async () => {
  const { disk, session } = setup();
  session.edit("a", "ours");
  session.edit("b", "mine");
  disk.set("b", "theirs");
  await expect(session.save()).rejects.toThrow(/b/);
  expect(disk.get("a")).toBe("original");
  expect(session.tabs[1]?.externalConflict).toBe(true);
  await session.resolve("b", "keep");
  disk.set("b", "changed again");
  await expect(session.save()).rejects.toThrow(/b/);
  await session.resolve("b", "keep");
  await session.save();
  expect(disk.get("b")).toBe("mine");
});

it("keeps a failed save dirty and writes queued revisions in order", async () => {
  const { session, fs, disk } = setup();
  const write = fs.writeFileText;
  fs.writeFileText = async () => {
    throw new Error("disk full");
  };
  session.edit("a", "first");
  await expect(session.save()).rejects.toThrow("disk full");
  expect(session.tabs[0]?.savedContent).toBe("original");
  const started = deferred(),
    finish = deferred();
  fs.writeFileText = async (path, text) => {
    if (text === "first") {
      started.resolve();
      await finish.promise;
    }
    await write(path, text);
  };
  const first = session.save();
  await started.promise;
  session.edit("a", "second");
  const second = session.save();
  finish.resolve();
  await Promise.all([first, second]);
  expect(disk.get("a")).toBe("second");
});

it("preserves edits, opens and closes during a pending refresh", async () => {
  const { session, fs } = setup();
  const started = deferred(),
    finish = deferred();
  fs.readFileText = async () => {
    started.resolve();
    await finish.promise;
    return "external";
  };
  const refresh = session.refresh();
  await started.promise;
  session.edit("a", "mine");
  session.close("b");
  session.open("c", "new");
  finish.resolve();
  await refresh;
  expect(session.tabs.map((t) => t.content)).toEqual(["mine", "new"]);
  expect(session.tabs[0]?.externalConflict).toBe(true);
});
