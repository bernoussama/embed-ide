import { BOARD_PRESETS } from "../toolchain/arduino-cli.ts";

/** Share links are copied to chat, so keep them short enough to paste reliably. */
export const MAX_SHARE_URL_LENGTH = 8000;
export const MAX_SHARE_FILES = 64;
export const MAX_SHARE_FILE_BYTES = 128 * 1024;
export const MAX_SHARE_TOTAL_BYTES = 256 * 1024;
export const MAX_SHARE_JSON_BYTES = 512 * 1024;
export const MAX_SHARE_ENCODED_LENGTH = 32 * 1024;

const SHARE_HASH_PREFIX = "#share=";
const KNOWN_BOARDS = new Set(BOARD_PRESETS.map((preset) => preset.fqbn));
const SHAREABLE_EXTENSIONS = new Set([
  ".ino",
  ".h",
  ".hpp",
  ".hh",
  ".hxx",
  ".c",
  ".cpp",
  ".cc",
  ".cxx",
  ".s",
  ".json",
  ".yaml",
  ".yml",
  ".ini",
]);

export interface SharedFile {
  /** Path relative to the sketch directory, using forward slashes. */
  path: string;
  content: string;
}

export interface SharedProject {
  board: string;
  files: SharedFile[];
}

interface SharedProjectPayload {
  version: 1;
  board: string;
  files: SharedFile[];
}

export class ShareLinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShareLinkError";
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/** True when a workspace file is a text project file that share links include. */
export function isShareableFilePath(filePath: string): boolean {
  const name = filePath.split("/").pop() ?? filePath;
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return false;
  return SHAREABLE_EXTENSIONS.has(name.slice(dot).toLowerCase());
}

/** Extracts the encoded payload from `#share=...`, or null for any other hash. */
export function parseShareHash(hash: string): string | null {
  return hash.startsWith(SHARE_HASH_PREFIX) ? hash.slice(SHARE_HASH_PREFIX.length) : null;
}

function invalidLink(): ShareLinkError {
  return new ShareLinkError("This share link is invalid or damaged.");
}

function sizeError(isShareLink: boolean): ShareLinkError {
  return new ShareLinkError(
    isShareLink ? "This share link is too large." : "This project is too large to share by link.",
  );
}

function validateSharePath(raw: string, isShareLink: boolean): string {
  const unsafe = () =>
    new ShareLinkError(
      isShareLink
        ? "This share link contains an unsafe file path."
        : "The project contains an unsafe file path and cannot be shared.",
    );
  if (raw.length === 0 || raw.length > 240) throw unsafe();
  if (raw.startsWith("/") || raw.endsWith("/") || raw.includes("\\") || raw.includes("\0")) {
    throw unsafe();
  }
  for (const segment of raw.split("/")) {
    if (
      segment.length === 0 ||
      segment.length > 100 ||
      segment === "." ||
      segment === ".." ||
      // Control characters are never valid in a shared project path.
      // oxlint-disable-next-line no-control-regex
      /[\u0000-\u001f\u007f]/.test(segment)
    ) {
      throw unsafe();
    }
  }
  if (!isShareableFilePath(raw)) {
    throw new ShareLinkError(
      isShareLink
        ? "This share link contains an unsupported file type."
        : "This project contains files that cannot be shared by link.",
    );
  }
  return raw;
}

function validateProject(board: unknown, rawFiles: unknown, isShareLink: boolean): SharedProject {
  if (typeof board !== "string" || !KNOWN_BOARDS.has(board)) {
    throw new ShareLinkError("This share link uses an unknown board.");
  }
  if (!Array.isArray(rawFiles)) throw invalidLink();
  if (rawFiles.length === 0) {
    throw new ShareLinkError(
      isShareLink ? "This share link contains no files." : "This project has no files to share.",
    );
  }
  if (rawFiles.length > MAX_SHARE_FILES) throw sizeError(isShareLink);

  const files: SharedFile[] = [];
  const seen = new Set<string>();
  let totalBytes = 0;
  for (const item of rawFiles) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw invalidLink();
    const record = item as Record<string, unknown>;
    if (typeof record.path !== "string" || typeof record.content !== "string") throw invalidLink();
    const path = validateSharePath(record.path, isShareLink);
    if (seen.has(path)) throw new ShareLinkError("This share link contains duplicate file paths.");
    if (record.content.includes("\0")) {
      throw new ShareLinkError(
        isShareLink
          ? "This share link contains files that are not text."
          : "Only text files can be shared by link.",
      );
    }
    const bytes = encoder.encode(record.content).byteLength;
    if (bytes > MAX_SHARE_FILE_BYTES || totalBytes + bytes > MAX_SHARE_TOTAL_BYTES) {
      throw sizeError(isShareLink);
    }
    totalBytes += bytes;
    seen.add(path);
    files.push({ path, content: record.content });
  }
  return { board, files };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(encoded: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) throw invalidLink();
  const padded =
    encoded.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (encoded.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw invalidLink();
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([new Uint8Array(bytes)])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflateRaw(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    const stream = new Blob([new Uint8Array(bytes)])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"));
    const reader = stream.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw sizeError(true);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ShareLinkError) throw error;
    throw invalidLink();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/** Packs a project as a base64url `deflate-raw` fragment payload (without `#share=`). */
export async function encodeShareProject(project: SharedProject): Promise<string> {
  const validated = validateProject(project.board, project.files, false);
  const payload: SharedProjectPayload = { version: 1, ...validated };
  const json = encoder.encode(JSON.stringify(payload));
  if (json.byteLength > MAX_SHARE_JSON_BYTES) throw sizeError(false);
  const compressed = await deflateRaw(json);
  const encoded = bytesToBase64Url(compressed);
  if (encoded.length > MAX_SHARE_ENCODED_LENGTH) throw sizeError(false);
  return encoded;
}

/** Builds the full share URL, refusing links longer than `MAX_SHARE_URL_LENGTH`. */
export async function createShareUrl(baseUrl: string, project: SharedProject): Promise<string> {
  const encoded = await encodeShareProject(project);
  const base = baseUrl.split("#")[0] ?? baseUrl;
  const url = `${base}${SHARE_HASH_PREFIX}${encoded}`;
  if (url.length > MAX_SHARE_URL_LENGTH) throw sizeError(false);
  return url;
}

/** Decodes and validates a `#share=` payload back into a project. */
export async function decodeShareProject(encoded: string): Promise<SharedProject> {
  if (encoded.length === 0) throw invalidLink();
  if (encoded.length > MAX_SHARE_ENCODED_LENGTH) throw sizeError(true);
  const compressed = base64UrlToBytes(encoded);
  const json = await inflateRaw(compressed, MAX_SHARE_JSON_BYTES);
  let text: string;
  try {
    text = decoder.decode(json);
  } catch {
    throw invalidLink();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw invalidLink();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw invalidLink();
  const payload = parsed as Record<string, unknown>;
  if (payload.version !== 1) throw new ShareLinkError("Unsupported share link version.");
  return validateProject(payload.board, payload.files, true);
}
