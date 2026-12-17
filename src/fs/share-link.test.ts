import { describe, expect, it } from "vite-plus/test";
import {
  createShareUrl,
  decodeShareProject,
  encodeShareProject,
  MAX_SHARE_FILE_BYTES,
  MAX_SHARE_JSON_BYTES,
  MAX_SHARE_URL_LENGTH,
  parseShareHash,
  ShareLinkError,
  type SharedProject,
} from "./share-link.ts";

const project: SharedProject = {
  board: "arduino:avr:uno",
  files: [
    { path: "simulator-demo.ino", content: "void setup() {}\nvoid loop() {}\n" },
    { path: "diagram.json", content: '{"parts":[],"connections":[]}\n' },
    { path: "include/pins.h", content: "#pragma once\n#define LED 13\n" },
  ],
};

async function craftFragment(payload: unknown): Promise<string> {
  const stream = new Blob([JSON.stringify(payload)])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

describe("share-link", () => {
  it("round-trips a project through the URL fragment", async () => {
    const encoded = await encodeShareProject(project);
    expect(await decodeShareProject(encoded)).toEqual(project);

    const url = await createShareUrl("https://embed.example/ide", project);
    expect(url.startsWith("https://embed.example/ide#share=")).toBe(true);
    const hash = new URL(url).hash;
    const fragment = parseShareHash(hash);
    expect(fragment).not.toBeNull();
    expect(await decodeShareProject(fragment!)).toEqual(project);
    expect(parseShareHash("#other")).toBeNull();
  });

  it("rejects absolute, parent-relative, and backslash paths", async () => {
    for (const badPath of ["../evil.ino", "a/../b.h", "/abs.ino", "a\\b.h", "./a.ino"]) {
      await expect(
        encodeShareProject({
          board: project.board,
          files: [{ path: badPath, content: "void setup() {}\n" }],
        }),
      ).rejects.toThrow(ShareLinkError);
    }

    const crafted = await craftFragment({
      version: 1,
      board: project.board,
      files: [{ path: "../evil.ino", content: "void setup() {}\n" }],
    });
    await expect(decodeShareProject(crafted)).rejects.toThrow(/unsafe file path/);
  });

  it("enforces encoded and decoded size limits", async () => {
    await expect(
      encodeShareProject({
        board: project.board,
        files: [{ path: "big.ino", content: "a".repeat(MAX_SHARE_FILE_BYTES + 1) }],
      }),
    ).rejects.toThrow(/too large to share by link/);

    const oversized = await craftFragment({
      version: 1,
      board: project.board,
      files: [{ path: "big.ino", content: "a".repeat(MAX_SHARE_JSON_BYTES + 1024) }],
    });
    await expect(decodeShareProject(oversized)).rejects.toThrow(/share link is too large/);

    await expect(
      createShareUrl(`https://embed.example/${"x".repeat(MAX_SHARE_URL_LENGTH)}`, project),
    ).rejects.toThrow(/too large to share by link/);
  });

  it("rejects malformed payloads, unknown boards, and non-text files", async () => {
    await expect(decodeShareProject("")).rejects.toThrow(/invalid or damaged/);
    await expect(decodeShareProject("not*base64")).rejects.toThrow(/invalid or damaged/);
    await expect(decodeShareProject("QUJD")).rejects.toThrow(/invalid or damaged/);

    const wrongShape = await craftFragment({ version: 1, board: project.board, files: "nope" });
    await expect(decodeShareProject(wrongShape)).rejects.toThrow(/invalid or damaged/);

    const unknownBoard = await craftFragment({
      version: 1,
      board: "evil:board:uno",
      files: [{ path: "blink.ino", content: "void setup() {}\n" }],
    });
    await expect(decodeShareProject(unknownBoard)).rejects.toThrow(/unknown board/);

    const binaryFile = await craftFragment({
      version: 1,
      board: project.board,
      files: [{ path: "image.png", content: "not really a png" }],
    });
    await expect(decodeShareProject(binaryFile)).rejects.toThrow(/unsupported file type/);

    const nulContent = await craftFragment({
      version: 1,
      board: project.board,
      files: [{ path: "blink.ino", content: "void setup() {}\0" }],
    });
    await expect(decodeShareProject(nulContent)).rejects.toThrow(/not text/);

    const duplicate = await craftFragment({
      version: 1,
      board: project.board,
      files: [
        { path: "blink.ino", content: "a" },
        { path: "blink.ino", content: "b" },
      ],
    });
    await expect(decodeShareProject(duplicate)).rejects.toThrow(/duplicate/);
  });
});
