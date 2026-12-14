import { MAX_PERSIST_SINGLE_FILE_BYTES, MAX_PERSIST_TOTAL_BYTES } from "./workspace-persistence.ts";
import { MAX_IMPORTED_FILES } from "./workspace.ts";

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

class CorruptZip extends Error {
  constructor() {
    super("Corrupt zip archive.");
  }
}

/** Inflates `data`, failing as soon as the output passes `expectedBytes` (the size the archive declares). */
async function inflateRaw(data: Uint8Array<ArrayBuffer>, expectedBytes: number): Promise<Blob> {
  const reader = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > expectedBytes) {
      await reader.cancel();
      throw new CorruptZip();
    }
    chunks.push(value);
  }
  if (total !== expectedBytes) throw new CorruptZip();
  return new Blob(chunks as BlobPart[]);
}

/**
 * Unpacks a .zip in the browser. Each returned File carries its path in the archive
 * as `webkitRelativePath`, like files from a folder picker, so the result can go
 * straight into `indexImportedFolderFiles`. Supports stored and deflated entries
 * (what zip tools and GitHub/Wokwi downloads produce); no zip64 or encryption.
 * Entries are capped at the browser-cache limits before they are inflated.
 * Archives without a single top-level folder are placed under the zip's name.
 */
export async function readZipFiles(zip: File): Promise<File[]> {
  const buf = new Uint8Array(await zip.arrayBuffer());
  const view = new DataView(buf.buffer);
  // The end-of-central-directory record sits in the last 22 bytes plus an optional comment.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i -= 1) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("This file is not a zip archive.");
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  if (offset === 0xffffffff) throw new Error("Zip64 archives are not supported.");
  if (count > MAX_IMPORTED_FILES * 2) throw new Error("This zip has too many entries.");

  const decoder = new TextDecoder();
  const entries: Array<{ path: string; blob: Blob }> = [];
  let totalBytes = 0;
  try {
    for (let n = 0; n < count; n += 1) {
      if (view.getUint32(offset, true) !== CENTRAL_SIGNATURE) throw new CorruptZip();
      const flags = view.getUint16(offset + 8, true);
      const method = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const size = view.getUint32(offset + 24, true);
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      const nameEnd = offset + 46 + nameLength;
      if (nameEnd > buf.length) throw new CorruptZip();
      const path = decoder.decode(buf.subarray(offset + 46, nameEnd));
      offset = nameEnd + extraLength + commentLength;

      if (path.endsWith("/")) continue;
      if (flags & 1) throw new Error("Encrypted zip archives are not supported.");
      if (size > MAX_PERSIST_SINGLE_FILE_BYTES)
        throw new Error(`${path} is too large to open in the browser.`);
      totalBytes += size;
      if (totalBytes > MAX_PERSIST_TOTAL_BYTES)
        throw new Error("This zip is too large to open in the browser.");
      if (view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) throw new CorruptZip();
      const dataStart =
        localOffset +
        30 +
        view.getUint16(localOffset + 26, true) +
        view.getUint16(localOffset + 28, true);
      if (dataStart + compressedSize > buf.length) throw new CorruptZip();
      const data = buf.slice(dataStart, dataStart + compressedSize);
      let blob: Blob;
      if (method === 0) {
        if (compressedSize !== size) throw new CorruptZip();
        blob = new Blob([data]);
      } else if (method === 8) blob = await inflateRaw(data, size);
      else throw new Error(`${path} uses an unsupported zip compression method.`);

      entries.push({ path, blob });
    }
  } catch (err) {
    // DataView reads past the end throw RangeError; inflate errors are TypeErrors.
    if (err instanceof RangeError || err instanceof TypeError) throw new CorruptZip();
    throw err;
  }

  const tops = new Set(entries.map((entry) => entry.path.split("/")[0]));
  const nested = tops.size === 1 && entries.every((entry) => entry.path.includes("/"));
  const prefix = nested ? "" : `${zip.name.replace(/\.zip$/i, "") || "project"}/`;
  return entries.map(({ path, blob }) => {
    const file = new File([blob], path.split("/").pop()!);
    Object.defineProperty(file, "webkitRelativePath", { value: prefix + path });
    return file;
  });
}
