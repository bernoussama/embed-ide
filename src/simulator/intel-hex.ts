/**
 * Intel HEX parser. Returns the flash image as bytes starting at address 0.
 * Handles data (00), EOF (01), extended segment (02) and extended linear (04) records;
 * start-address records (03, 05) are ignored.
 */
export function parseIntelHex(text: string): Uint8Array {
  const chunks: Array<{ addr: number; data: number[] }> = [];
  let base = 0;
  let end = 0;
  let sawEof = false;

  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line === "") continue;
    const where = `Intel HEX line ${index + 1}`;
    if (line[0] !== ":" || line.length < 11 || line.length % 2 === 0)
      throw new Error(`${where}: malformed record`);
    const bytes: number[] = [];
    for (let i = 1; i < line.length; i += 2) {
      const value = Number.parseInt(line.slice(i, i + 2), 16);
      if (Number.isNaN(value)) throw new Error(`${where}: invalid hex digit`);
      bytes.push(value);
    }
    const [length = 0, addrHi = 0, addrLo = 0, type = 0] = bytes;
    if (bytes.length !== length + 5) throw new Error(`${where}: length mismatch`);
    if (bytes.reduce((sum, b) => sum + b, 0) % 256 !== 0) throw new Error(`${where}: bad checksum`);
    const data = bytes.slice(4, 4 + length);

    if (type === 0x00) {
      const addr = base + ((addrHi << 8) | addrLo);
      chunks.push({ addr, data });
      end = Math.max(end, addr + length);
    } else if (type === 0x01) {
      sawEof = true;
      break;
    } else if (type === 0x02 || type === 0x04) {
      if (length !== 2) throw new Error(`${where}: bad extended address record`);
      const value = ((data[0] ?? 0) << 8) | (data[1] ?? 0);
      base = type === 0x02 ? value << 4 : value * 0x10000;
    }
  }

  if (!sawEof && chunks.length === 0) throw new Error("Intel HEX file contains no data");
  const image = new Uint8Array(end);
  for (const { addr, data } of chunks) image.set(data, addr);
  return image;
}
