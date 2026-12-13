import { describe, expect, it } from "vite-plus/test";
import {
  encodeMessage,
  isRequest,
  isResponse,
  LspFrameParser,
  type JsonRpcMessage,
} from "./jsonrpc.ts";

describe("LSP framing", () => {
  it("splits and rejoins messages on arbitrary chunk boundaries", () => {
    const messages: JsonRpcMessage[] = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { rootUri: "file:///workspace" } },
      { jsonrpc: "2.0", method: "initialized", params: {} },
      { jsonrpc: "2.0", id: 1, result: { capabilities: {} } },
    ];
    const bytes = messages.flatMap((message) => [...encodeMessage(message)]);
    const parser = new LspFrameParser();
    for (let index = 0; index < bytes.length; index += 5) {
      parser.push(Uint8Array.from(bytes.slice(index, index + 5)));
    }
    const decoded = parser.take();
    expect(decoded).toEqual(messages);
    expect(isRequest(decoded[0]!)).toBe(true);
    expect(isResponse(decoded[2]!)).toBe(true);
  });

  it("rejects a frame that never declares its length", () => {
    const parser = new LspFrameParser();
    expect(() =>
      parser.push(new TextEncoder().encode("Content-Type: application/vscode-jsonrpc\r\n\r\n{}")),
    ).toThrow(/Content-Length/);
  });
});

it("delivers every complete frame in a large final chunk", () => {
  const parser = new LspFrameParser();
  const frame = encodeMessage({ jsonrpc: "2.0", method: "initialized" });
  parser.push(Buffer.concat(Array(1001).fill(frame)));
  expect(parser.take()).toHaveLength(1001);
});
