/**
 * The zip container of an .xlsx (excel LLD §2). An entry that is not changed is
 * written back as the compressed bytes it was read with (excel LLD §1.3).
 */

export interface ZipEntry {
  readonly name: string;
  read(): Promise<Uint8Array>;
}

export class ZipError extends Error {}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const MAX16 = 0xffff;
const MAX32 = 0xffffffff;
const ENCRYPTED = 0x0001;
const DESCRIPTOR = 0x0008;
const UTF8 = 0x0800;
/** A guard against a small file that unpacks into all of the worker's memory. */
const MAX_TOTAL = 512 * 1024 * 1024;
/** 1980-01-01: new entries carry no clock, so equal content gives equal files. */
const NEW_DATE = 0x00210000;

interface Packed {
  name: Uint8Array;
  flags: number;
  method: number;
  /** DOS time in the low half, DOS date in the high one. */
  date: number;
  crc: number;
  size: number;
  data: Uint8Array;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(bytes: Uint8Array): number {
  let c = MAX32;
  for (let i = 0; i < bytes.length; i++)
    c = (CRC_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ MAX32) >>> 0;
}

/** Runs `bytes` through a (de)compression stream, stopping past `limit`. */
async function pipe(
  bytes: Uint8Array,
  transform: CompressionStream | DecompressionStream,
  limit = Infinity,
): Promise<Uint8Array> {
  const reader = new Blob([bytes as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(transform)
    .getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await reader.cancel();
      throw new ZipError("An entry is larger than it says.");
    }
    chunks.push(value as Uint8Array<ArrayBuffer>);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

class StoredEntry implements ZipEntry {
  readonly name: string;
  readonly packed: Packed;

  constructor(name: string, packed: Packed) {
    this.name = name;
    this.packed = packed;
  }

  async read(): Promise<Uint8Array> {
    const { method, data, size, crc } = this.packed;
    let out: Uint8Array;
    try {
      out =
        method === 0
          ? new Uint8Array(data)
          : await pipe(data, new DecompressionStream("deflate-raw"), size);
    } catch (error) {
      if (error instanceof ZipError) throw error;
      throw new ZipError(`${this.name} cannot be unpacked.`, { cause: error });
    }
    if (out.length !== size || crc32(out) !== crc)
      throw new ZipError(`${this.name} is damaged.`);
    return out;
  }
}

function uint64(view: DataView, at: number): number {
  return Number(view.getBigUint64(at, true));
}

/** Where the central directory is, how long it is and how many entries it has. */
function findDirectory(view: DataView) {
  const last = view.byteLength - 22;
  let end = last;
  while (end >= 0 && end >= last - MAX16) {
    if (
      view.getUint32(end, true) === END &&
      end + 22 + view.getUint16(end + 20, true) <= view.byteLength
    )
      break;
    end--;
  }
  if (end < 0 || end < last - MAX16) throw new ZipError("Not a zip file.");
  if (view.getUint32(end + 4, true) !== 0)
    throw new ZipError("A zip in several parts.");
  let count = view.getUint16(end + 10, true);
  let length = view.getUint32(end + 12, true);
  let start = view.getUint32(end + 16, true);
  let limit = end;
  if (end >= 20 && view.getUint32(end - 20, true) === LOCATOR64) {
    limit = uint64(view, end - 12);
    if (view.getUint32(limit, true) !== END64)
      throw new ZipError("The zip is damaged.");
    count = uint64(view, limit + 32);
    length = uint64(view, limit + 40);
    start = uint64(view, limit + 48);
  }
  if (start + length !== limit) throw new ZipError("The zip is cut short.");
  return { count, start, end: limit };
}

/**
 * The values of a central record, taking from the zip64 extra field, in order,
 * those whose 32-bit fields are all ones.
 */
function widen(view: DataView, at: number, length: number) {
  const end = at + length;
  let next = end;
  while (at + 4 <= end) {
    if (view.getUint16(at, true) === 1) {
      next = at + 4;
      break;
    }
    at += 4 + view.getUint16(at + 2, true);
  }
  return (value: number): number => {
    if (value !== MAX32 || next === end) return value;
    next += 8;
    return uint64(view, next - 8);
  };
}

function parseZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const directory = findDirectory(view);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let at = directory.start;
  let total = 0;
  for (let i = 0; i < directory.count; i++) {
    if (view.getUint32(at, true) !== CENTRAL)
      throw new ZipError("The zip is damaged.");
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const name = bytes.subarray(at + 46, at + 46 + nameLength);
    const wide = widen(view, at + 46 + nameLength, extraLength);
    // The order of the zip64 values: size, compressed size, offset.
    const size = wide(view.getUint32(at + 24, true));
    const packedSize = wide(view.getUint32(at + 20, true));
    const local = wide(view.getUint32(at + 42, true));
    if (flags & ENCRYPTED) throw new ZipError("The zip is encrypted.");
    if (method !== 0 && method !== 8)
      throw new ZipError(`Unknown compression method ${method}.`);
    total += size;
    if (total > MAX_TOTAL)
      throw new ZipError("The zip unpacks to more than 512 MB.");
    if (view.getUint32(local, true) !== LOCAL)
      throw new ZipError("The zip is damaged.");
    // The local header's own lengths: its extra field may differ.
    const data =
      local +
      30 +
      view.getUint16(local + 26, true) +
      view.getUint16(local + 28, true);
    if (data + packedSize > directory.start)
      throw new ZipError("The zip is cut short.");
    entries.push(
      new StoredEntry(decoder.decode(name), {
        name,
        flags,
        method,
        date: view.getUint32(at + 12, true),
        crc: view.getUint32(at + 16, true),
        size,
        data: bytes.subarray(data, data + packedSize),
      }),
    );
    at += 46 + nameLength + extraLength + view.getUint16(at + 32, true);
  }
  if (at !== directory.end) throw new ZipError("The zip is damaged.");
  return entries;
}

/**
 * Entries in archive order. Throws ZipError when it is not a zip, is cut short,
 * is encrypted or uses a method other than 0 or 8.
 */
export function readZip(bytes: Uint8Array): ZipEntry[] {
  try {
    return parseZip(bytes);
  } catch (error) {
    // A DataView read past the end.
    if (error instanceof RangeError)
      throw new ZipError("The zip is cut short.", { cause: error });
    throw error;
  }
}

async function pack(text: string, content: Uint8Array): Promise<Packed> {
  const name = new TextEncoder().encode(text);
  const deflated = await pipe(content, new CompressionStream("deflate-raw"));
  const smaller = deflated.length < content.length;
  return {
    name,
    flags: name.length === text.length ? 0 : UTF8,
    method: smaller ? 8 : 0,
    date: NEW_DATE,
    crc: crc32(content),
    size: content.length,
    data: smaller ? deflated : content,
  };
}

/** The fields a local header and a central record share, from `at` on. */
function writeCommon(view: DataView, at: number, entry: Packed): void {
  view.setUint16(at, 20, true);
  view.setUint16(at + 2, entry.flags & ~DESCRIPTOR, true);
  view.setUint16(at + 4, entry.method, true);
  view.setUint32(at + 6, entry.date, true);
  view.setUint32(at + 10, entry.crc, true);
  view.setUint32(at + 14, entry.data.length, true);
  view.setUint32(at + 18, entry.size, true);
  view.setUint16(at + 22, entry.name.length, true);
}

/**
 * An entry from readZip is copied as its compressed bytes; `data` is
 * compressed. Entries keep the given order.
 */
export async function writeZip(
  entries: readonly (ZipEntry | { name: string; data: Uint8Array })[],
): Promise<Uint8Array> {
  if (entries.length >= MAX16) throw new ZipError("Too many entries.");
  const packed: Packed[] = [];
  for (const entry of entries) {
    if (entry instanceof StoredEntry) packed.push(entry.packed);
    else {
      const content = "data" in entry ? entry.data : await entry.read();
      packed.push(await pack(entry.name, content));
    }
  }
  const sum = (header: number, data: boolean) =>
    packed.reduce(
      (n, e) => n + header + e.name.length + (data ? e.data.length : 0),
      0,
    );
  const start = sum(30, true);
  const length = sum(46, false);
  const out = new Uint8Array(start + length + 22);
  const view = new DataView(out.buffer);
  let local = 0;
  let at = start;
  for (const entry of packed) {
    view.setUint32(local, LOCAL, true);
    writeCommon(view, local + 4, entry);
    out.set(entry.name, local + 30);
    out.set(entry.data, local + 30 + entry.name.length);

    view.setUint32(at, CENTRAL, true);
    view.setUint16(at + 4, 20, true);
    writeCommon(view, at + 6, entry);
    view.setUint32(at + 42, local, true);
    out.set(entry.name, at + 46);

    local += 30 + entry.name.length + entry.data.length;
    at += 46 + entry.name.length;
  }
  view.setUint32(at, END, true);
  view.setUint16(at + 8, packed.length, true);
  view.setUint16(at + 10, packed.length, true);
  view.setUint32(at + 12, length, true);
  view.setUint32(at + 16, start, true);
  return out;
}
