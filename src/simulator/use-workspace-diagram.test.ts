import { expect, it, vi } from "vite-plus/test";
import { DocumentSession } from "../editor/document-session.ts";
import { DEFAULT_DIAGRAM, serializeDiagram } from "./diagram.ts";
import { DiagramSession } from "./use-workspace-diagram.ts";

it("keeps a failed edit until a successful retry, then allows disk reloads", async () => {
  const path = "/diagram.json";
  const read = vi.fn().mockResolvedValue(serializeDiagram(DEFAULT_DIAGRAM));
  const write = vi.fn().mockRejectedValueOnce(new Error("read only")).mockResolvedValue(undefined);
  const session = new DiagramSession(
    new DocumentSession({ readFileText: read, writeFileText: write }),
  );
  const publish = vi.fn(),
    saved = vi.fn();
  const edit = { parts: [], connections: [] };
  await session.save(path, edit, publish, saved);
  await session.load(path, publish);
  expect(read).not.toHaveBeenCalled();
  expect(publish).toHaveBeenLastCalledWith(
    expect.objectContaining({ diagram: edit, saveError: "read only" }),
  );
  await session.save(path, edit, publish, saved);
  expect(saved).toHaveBeenCalledOnce();
  await session.load(path, publish);
  expect(read).toHaveBeenCalledWith(path);
  expect(publish).toHaveBeenLastCalledWith(
    expect.objectContaining({ source: path, saveError: null }),
  );
});

it("ignores late save callbacks when leaving a sketch", async () => {
  const session = new DiagramSession({ read: vi.fn(), replace: vi.fn().mockResolvedValue("") });
  const saved = vi.fn();
  const pending = session.save("/diagram.json", DEFAULT_DIAGRAM, vi.fn(), saved);
  session.cancel();
  await pending;
  expect(saved).not.toHaveBeenCalled();
});
