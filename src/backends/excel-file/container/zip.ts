/**
 * The zip container of an .xlsx file. `data` is an entry as the archive stores it,
 * so an unchanged entry is written back byte for byte (excel HLD §4).
 */

const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const MAX_ENTRIES = 10_000;
const MAX_CONTENT = 300 * 1024 * 1024;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_UTF8 = 0x0800;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

export class ZipError extends Error {
  constructor(
    message: string,
    readonly encrypted = false,
  ) {
    super(message);
    this.name = "ZipError";
  }
}

export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  size: number;
  /** The bytes as stored in the archive: compressed when `method` is 8. */
  data: Uint8Array;
  time: number;
  date: number;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE), as the zip format uses it. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** The end record is the last one of the file; a comment (at most 65535 bytes) may follow it. */
function findEnd(bytes: Uint8Array, view: DataView): number {
  const lowest = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= lowest; i--) {
    if (
      view.getUint32(i, true) === EOCD_SIG &&
      i + 22 + view.getUint16(i + 20, true) <= bytes.length
    ) {
      return i;
    }
  }
  return -1;
}

function cutOff(name: string): ZipError {
  return new ZipError(`${name} is cut off`);
}

function localData(
  bytes: Uint8Array,
  view: DataView,
  at: number,
  compressed: number,
  name: string,
): Uint8Array {
  if (at + 30 > bytes.length || view.getUint32(at, true) !== LOCAL_SIG) {
    throw new ZipError(`${name} is damaged`);
  }
  const start =
    at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  if (start + compressed > bytes.length) throw cutOff(name);
  return bytes.slice(start, start + compressed);
}

/** Lists the entries from the central directory. Sizes and CRC come from there, so data descriptors are fine. */
export function readZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEnd(bytes, view);
  if (end < 0) throw new ZipError("the file has no zip directory");
  if (end >= 20 && view.getUint32(end - 20, true) === ZIP64_LOCATOR_SIG) {
    throw new ZipError("zip64 archives are not supported");
  }
  if (
    view.getUint16(end + 4, true) !== 0 ||
    view.getUint16(end + 6, true) !== 0
  ) {
    throw new ZipError("split archives are not supported");
  }
  const count = view.getUint16(end + 10, true);
  const cdSize = view.getUint32(end + 12, true);
  const cdOffset = view.getUint32(end + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new ZipError("zip64 archives are not supported");
  }
  if (count > MAX_ENTRIES)
    throw new ZipError("the archive has too many entries");
  if (cdOffset + cdSize > bytes.length) throw cutOff("the zip directory");

  const cdEnd = cdOffset + cdSize;
  const entries: ZipEntry[] = [];
  let declared = 0;
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cdEnd || view.getUint32(p, true) !== CENTRAL_SIG) {
      throw new ZipError("the zip directory is damaged");
    }
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const nameEnd = p + 46 + view.getUint16(p + 28, true);
    if (nameEnd > cdEnd) throw new ZipError("the zip directory is damaged");
    const name = decoder.decode(bytes.subarray(p + 46, nameEnd));
    if (flags & FLAG_ENCRYPTED)
      throw new ZipError(`${name} is encrypted`, true);
    if (method !== METHOD_STORED && method !== METHOD_DEFLATE) {
      throw new ZipError(
        `${name} uses compression method ${method}, which is not supported`,
      );
    }
    const compressed = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const at = view.getUint32(p + 42, true);
    if (compressed === 0xffffffff || size === 0xffffffff || at === 0xffffffff) {
      throw new ZipError("zip64 archives are not supported");
    }
    declared += size;
    if (declared > MAX_CONTENT)
      throw new ZipError("the archive holds more than 300 MB");
    entries.push({
      name,
      method,
      crc: view.getUint32(p + 16, true),
      size,
      data: localData(bytes, view, at, compressed, name),
      time: view.getUint16(p + 12, true),
      date: view.getUint16(p + 14, true),
    });
    p = nameEnd + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return entries;
}

/** A `CompressionStream` or `DecompressionStream`. */
type Codec = {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<BufferSource>;
};

/** Pipes `input` through a codec, failing as soon as the output passes `limit` bytes. */
async function run(
  input: Uint8Array,
  codec: Codec,
  limit: number,
): Promise<Uint8Array> {
  const source = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(input.slice());
      controller.close();
    },
  });
  const reader = source.pipeThrough(codec).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new ZipError("an entry is larger than its header says");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** The uncompressed bytes of an entry, checked against its size and CRC-32. */
export async function inflateEntry(e: ZipEntry): Promise<Uint8Array> {
  let out: Uint8Array;
  if (e.method === METHOD_STORED) {
    out = e.data.slice();
  } else {
    try {
      out = await run(e.data, new DecompressionStream("deflate-raw"), e.size);
    } catch (error) {
      if (error instanceof ZipError) throw error;
      throw new ZipError(`${e.name} cannot be decompressed`);
    }
  }
  if (out.length !== e.size) throw new ZipError(`${e.name} has the wrong size`);
  if (crc32(out) !== e.crc)
    throw new ZipError(`${e.name} failed its CRC check`);
  return out;
}

/** DOS date and time of a moment, local time as zip tools write it. */
function dosStamp(now: Date): { time: number; date: number } {
  const year = Math.max(1980, now.getFullYear());
  return {
    time:
      (now.getHours() << 11) |
      (now.getMinutes() << 5) |
      (now.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate(),
  };
}

/** A new deflated entry; its date is the moment it was made. */
export async function deflateEntry(
  name: string,
  content: Uint8Array,
): Promise<ZipEntry> {
  const data = await run(
    content,
    new CompressionStream("deflate-raw"),
    Infinity,
  );
  return {
    name,
    method: METHOD_DEFLATE,
    crc: crc32(content),
    size: content.length,
    data,
    ...dosStamp(new Date()),
  };
}

/** Writes the archive: local entries in the order given, then the central directory. */
export function writeZip(entries: readonly ZipEntry[]): Uint8Array {
  if (entries.length > 0xfffe)
    throw new ZipError("the archive has too many entries");
  const items = entries.map((e) => {
    if (e.method !== METHOD_STORED && e.method !== METHOD_DEFLATE) {
      throw new ZipError(
        `${e.name} uses compression method ${e.method}, which is not supported`,
      );
    }
    return { e, name: encoder.encode(e.name), at: 0 };
  });
  let total = 22;
  for (const { e, name } of items)
    total += 30 + name.length + e.data.length + 46 + name.length;

  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let p = 0;
  for (const item of items) {
    const { e, name } = item;
    item.at = p;
    view.setUint32(p, LOCAL_SIG, true);
    view.setUint16(p + 4, 20, true);
    view.setUint16(p + 6, FLAG_UTF8, true);
    view.setUint16(p + 8, e.method, true);
    view.setUint16(p + 10, e.time, true);
    view.setUint16(p + 12, e.date, true);
    view.setUint32(p + 14, e.crc, true);
    view.setUint32(p + 18, e.data.length, true);
    view.setUint32(p + 22, e.size, true);
    view.setUint16(p + 26, name.length, true);
    out.set(name, p + 30);
    p += 30 + name.length;
    out.set(e.data, p);
    p += e.data.length;
  }

  const cdStart = p;
  for (const { e, name, at } of items) {
    view.setUint32(p, CENTRAL_SIG, true);
    view.setUint16(p + 4, 20, true);
    view.setUint16(p + 6, 20, true);
    view.setUint16(p + 8, FLAG_UTF8, true);
    view.setUint16(p + 10, e.method, true);
    view.setUint16(p + 12, e.time, true);
    view.setUint16(p + 14, e.date, true);
    view.setUint32(p + 16, e.crc, true);
    view.setUint32(p + 20, e.data.length, true);
    view.setUint32(p + 24, e.size, true);
    view.setUint16(p + 28, name.length, true);
    view.setUint32(p + 42, at, true);
    out.set(name, p + 46);
    p += 46 + name.length;
  }

  view.setUint32(p, EOCD_SIG, true);
  view.setUint16(p + 8, entries.length, true);
  view.setUint16(p + 10, entries.length, true);
  view.setUint32(p + 12, p - cdStart, true);
  view.setUint32(p + 16, cdStart, true);
  return out;
}
