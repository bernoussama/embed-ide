import { describe, expect, it } from "vite-plus/test";
import { parseIntelHex } from "./intel-hex.ts";

describe("parseIntelHex", () => {
  it("places data records at their addresses", () => {
    const bytes = parseIntelHex(":0400000001020304F2\n:02000800AABB91\n:00000001FF\n");
    expect([...bytes]).toEqual([1, 2, 3, 4, 0, 0, 0, 0, 0xaa, 0xbb]);
  });

  it("applies extended linear address records", () => {
    const bytes = parseIntelHex(":020000040001F9\n:0100000042BD\n:00000001FF");
    expect(bytes.length).toBe(0x10001);
    expect(bytes[0x10000]).toBe(0x42);
  });

  it("applies extended segment address records", () => {
    const bytes = parseIntelHex(":020000021000EC\n:0100000042BD\n:00000001FF");
    expect(bytes[0x10000]).toBe(0x42);
  });

  it("rejects a bad checksum and garbage", () => {
    expect(() => parseIntelHex(":0400000001020304F3\n")).toThrow(/checksum/);
    expect(() => parseIntelHex("hello")).toThrow(/malformed/);
    expect(() => parseIntelHex("")).toThrow(/no data/);
  });
});

it.each([
  ":010000001GFE\n:00000001FF",
  ":0100000001FE",
  ":00000001FF",
  ":0100000001FE\n:0100000100FE",
])("rejects incomplete or malformed firmware %s", (text) => {
  expect(() => parseIntelHex(text)).toThrow();
});
