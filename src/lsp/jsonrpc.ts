export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: unknown;
}

export interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeMessage(message: JsonRpcMessage): Uint8Array {
  const body = encoder.encode(JSON.stringify(message));
  const header = encoder.encode(`Content-Length: ${body.byteLength}\r\n\r\n`);
  const out = new Uint8Array(header.byteLength + body.byteLength);
  out.set(header, 0);
  out.set(body, header.byteLength);
  return out;
}

export class LspFrameParser {
  #buffer = new Uint8Array(0);
  readonly #messages: JsonRpcMessage[] = [];

  push(chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    const next = new Uint8Array(this.#buffer.byteLength + chunk.byteLength);
    next.set(this.#buffer, 0);
    next.set(chunk, this.#buffer.byteLength);
    this.#buffer = next;
    this.#drain();
  }

  take(): JsonRpcMessage[] {
    return this.#messages.splice(0);
  }

  #drain(): void {
    let guard = 0;
    while (guard < 1000) {
      guard += 1;
      const headerEnd = findHeaderEnd(this.#buffer);
      if (headerEnd < 0) return;
      const header = decoder.decode(this.#buffer.subarray(0, headerEnd));
      const length = contentLength(header);
      if (length == null || length < 0 || length > 32 * 1024 * 1024) {
        throw new Error("clangd sent a frame without a valid Content-Length");
      }
      const bodyStart = headerEnd + 4;
      if (this.#buffer.byteLength < bodyStart + length) return;
      const body = decoder.decode(this.#buffer.subarray(bodyStart, bodyStart + length));
      this.#buffer = this.#buffer.subarray(bodyStart + length);
      this.#messages.push(JSON.parse(body) as JsonRpcMessage);
    }
  }
}

function findHeaderEnd(bytes: Uint8Array): number {
  const limit = Math.min(bytes.byteLength, 64 * 1024);
  for (let index = 0; index + 3 < limit; index += 1) {
    if (
      bytes[index] === 13 &&
      bytes[index + 1] === 10 &&
      bytes[index + 2] === 13 &&
      bytes[index + 3] === 10
    ) {
      return index;
    }
  }
  return -1;
}

function contentLength(header: string): number | null {
  for (const line of header.split("\r\n")) {
    const match = /^Content-Length:\s*(\d+)\s*$/i.exec(line);
    if (match?.[1]) return Number(match[1]);
  }
  return null;
}

export function isResponse(message: JsonRpcMessage): message is JsonRpcResponse {
  return "id" in message && !("method" in message);
}

export function isRequest(message: JsonRpcMessage): message is JsonRpcRequest {
  return "id" in message && "method" in message;
}
