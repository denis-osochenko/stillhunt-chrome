/**
 * The ZIP container of an .xlsx. Entries that are not rewritten are copied with
 * their compressed bytes, so a save cannot alter them.
 */

export interface ZipEntry {
  name: string;
  flags: number;
  method: number;
  time: number;
  date: number;
  crc: number;
  size: number;
  /** The bytes as stored (compressed when `method` is 8). */
  data: Uint8Array;
  externalAttrs: number;
}

export class ZipError extends Error {}
export class ZipEncryptedError extends ZipError {}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
/** Larger than any tracker; stops a crafted file from exhausting memory. */
const MAX_PART = 200 * 1024 * 1024;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++)
    c = (CRC_TABLE[(c ^ (data[i] as number)) & 255] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function pipe(
  data: Uint8Array,
  through: CompressionStream | DecompressionStream,
  limit: number,
): Promise<Uint8Array> {
  const writer = through.writable.getWriter();
  void writer.write(data as Uint8Array<ArrayBuffer>).catch(() => {});
  void writer.close().catch(() => {});
  const reader = through.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = value as Uint8Array;
    total += chunk.length;
    if (total > limit) throw new ZipError("A part is too large");
    chunks.push(chunk);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export function readZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => view.getUint16(o, true);
  const u32 = (o: number) => view.getUint32(o, true);
  let end = bytes.length - 22;
  const floor = Math.max(0, bytes.length - 22 - 0xffff);
  while (end >= floor && u32(end) !== EOCD) end--;
  if (end < floor || end < 0) throw new ZipError("Not a ZIP file");
  const count = u16(end + 10);
  let at = u32(end + 16);
  if (count === 0xffff || at === 0xffffffff)
    throw new ZipError("ZIP64 archives are not supported");
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  try {
    for (let i = 0; i < count; i++) {
      if (u32(at) !== CENTRAL) throw new ZipError("Broken ZIP directory");
      const flags = u16(at + 8);
      const method = u16(at + 10);
      const csize = u32(at + 20);
      const size = u32(at + 24);
      const nameLength = u16(at + 28);
      const local = u32(at + 42);
      const name = decoder.decode(
        bytes.subarray(at + 46, at + 46 + nameLength),
      );
      if (flags & 1) throw new ZipEncryptedError("The ZIP file is encrypted");
      if (method !== 0 && method !== 8)
        throw new ZipError("Unsupported compression");
      if (u32(local) !== LOCAL) throw new ZipError("Broken ZIP entry");
      const start = local + 30 + u16(local + 26) + u16(local + 28);
      if (start + csize > bytes.length) throw new ZipError("Truncated ZIP");
      entries.push({
        name,
        flags,
        method,
        time: u16(at + 12),
        date: u16(at + 14),
        crc: u32(at + 16),
        size,
        data: bytes.subarray(start, start + csize),
        externalAttrs: u32(at + 38),
      });
      at += 46 + nameLength + u16(at + 30) + u16(at + 32);
    }
  } catch (e) {
    if (e instanceof RangeError) throw new ZipError("Truncated ZIP");
    throw e;
  }
  return entries;
}

/** The entry's content, checked against its CRC. */
export async function inflate(e: ZipEntry): Promise<Uint8Array> {
  let out: Uint8Array;
  try {
    out =
      e.method === 0
        ? e.data
        : await pipe(e.data, new DecompressionStream("deflate-raw"), MAX_PART);
  } catch (err) {
    if (err instanceof ZipError) throw err;
    throw new ZipError(`Cannot decompress ${e.name}`);
  }
  if (crc32(out) !== e.crc) throw new ZipError(`Damaged part ${e.name}`);
  return out;
}

/** A new entry holding `content`, compressed. */
export async function deflateEntry(
  name: string,
  content: Uint8Array,
  from?: ZipEntry,
): Promise<ZipEntry> {
  const data = await pipe(
    content,
    new CompressionStream("deflate-raw"),
    MAX_PART,
  );
  return {
    name,
    flags: from ? from.flags : 0,
    method: 8,
    time: from?.time ?? 0,
    // 1980-01-01, the earliest DOS date.
    date: from?.date ?? 0x21,
    crc: crc32(content),
    size: content.length,
    data,
    externalAttrs: from?.externalAttrs ?? 0,
  };
}

export function writeZip(entries: readonly ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const names = entries.map((e) => encoder.encode(e.name));
  const length = entries.reduce(
    (n, e, i) =>
      n + 30 + 46 + 2 * (names[i] as Uint8Array).length + e.data.length,
    22,
  );
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  let at = 0;
  const u16 = (v: number) => {
    view.setUint16(at, v, true);
    at += 2;
  };
  const u32 = (v: number) => {
    view.setUint32(at, v, true);
    at += 4;
  };
  const put = (b: Uint8Array) => {
    out.set(b, at);
    at += b.length;
  };
  /** The fields a local and a central header share. */
  const common = (e: ZipEntry, name: Uint8Array) => {
    const ascii = name.length === e.name.length;
    // Sizes are known here, so no data descriptor (bit 3); bit 11 marks UTF-8 names.
    u16((e.flags & ~0x8) | (ascii ? 0 : 0x800));
    u16(e.method);
    u16(e.time);
    u16(e.date);
    u32(e.crc);
    u32(e.data.length);
    u32(e.size);
    u16(name.length);
  };
  const offsets = entries.map((e, i) => {
    const offset = at;
    const name = names[i] as Uint8Array;
    u32(LOCAL);
    u16(20);
    common(e, name);
    u16(0);
    put(name);
    put(e.data);
    return offset;
  });
  const directory = at;
  entries.forEach((e, i) => {
    const name = names[i] as Uint8Array;
    u32(CENTRAL);
    u16(20);
    u16(20);
    common(e, name);
    u16(0);
    u16(0);
    u16(0);
    u16(0);
    u32(e.externalAttrs);
    u32(offsets[i] as number);
    put(name);
  });
  const size = at - directory;
  u32(EOCD);
  u16(0);
  u16(0);
  u16(entries.length);
  u16(entries.length);
  u32(size);
  u32(directory);
  u16(0);
  return out.subarray(0, at);
}
