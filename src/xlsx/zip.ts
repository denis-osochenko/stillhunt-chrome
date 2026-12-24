/** Zip reader and writer that copies untouched entries byte for byte (excel LLD §4.2). */
import { crc32 } from "./crc32";
import { XlsxError } from "./errors";

export const MAX_ENTRIES = 10_000;
export const MAX_UNCOMPRESSED = 200 * 1024 * 1024;

export interface ZipEntry {
  name: string;
  /** 0 stored, 8 deflate. */
  method: number;
  /** The entry's bytes as they are in the archive. */
  compressed: Uint8Array;
  crc: number;
  size: number;
  /** DOS time and date, kept as found. */
  time: number;
  date: number;
  encrypted: boolean;
}

/** Bytes inflated so far in one archive; the declared sizes are not trusted. */
export interface Budget {
  used: number;
  max: number;
}

export const budget = (max = MAX_UNCOMPRESSED): Budget => ({ used: 0, max });

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const ZIP64_EOCD = 0x06064b50;
const ZIP64_LOCATOR = 0x07064b50;
const UTF8_FLAG = 0x800;
const COMPOUND = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/** 1 January 1980, the first DOS date. */
const DOS_EPOCH = 0x21;

const corrupt = (): never => {
  throw new XlsxError("corrupt");
};

/** A password-protected workbook is a compound file holding an EncryptedPackage stream. */
function refuseNonZip(bytes: Uint8Array): never {
  if (COMPOUND.every((b, i) => bytes[i] === b)) {
    const name = [..."EncryptedPackage"].flatMap((c) => [c.charCodeAt(0), 0]);
    for (let i = 0; i + name.length <= bytes.length; i += 2)
      if (name.every((b, k) => bytes[i + k] === b))
        throw new XlsxError("encrypted");
  }
  throw new XlsxError("notZip");
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

const u64 = (v: DataView, at: number): number =>
  v.getUint32(at, true) + v.getUint32(at + 4, true) * 0x100000000;

function findEocd(v: DataView): number {
  const from = v.byteLength - 22;
  for (let at = from; at >= 0 && at >= from - 0xffff; at--)
    if (v.getUint32(at, true) === EOCD) return at;
  return -1;
}

function directory(v: DataView, eocd: number) {
  let count = v.getUint16(eocd + 10, true);
  let offset = v.getUint32(eocd + 16, true);
  const locator = eocd - 20;
  if (locator >= 0 && v.getUint32(locator, true) === ZIP64_LOCATOR) {
    const at = u64(v, locator + 8);
    if (v.getUint32(at, true) !== ZIP64_EOCD) corrupt();
    count = u64(v, at + 32);
    offset = u64(v, at + 48);
  }
  return { count, offset };
}

/** The sizes and offset a zip64 extra field holds, in the order the format fixes. */
function zip64(
  v: DataView,
  from: number,
  length: number,
  values: number[],
): number[] {
  for (let at = from; at + 4 <= from + length;) {
    const size = v.getUint16(at + 2, true);
    if (v.getUint16(at, true) === 1) {
      let p = at + 4;
      return values.map((value) => {
        if (value !== 0xffffffff) return value;
        const next = u64(v, p);
        p += 8;
        return next;
      });
    }
    at += 4 + size;
  }
  return values;
}

export function readZip(bytes: Uint8Array): ZipEntry[] {
  const v = view(bytes);
  if (bytes.length < 22 || v.getUint32(0, true) !== LOCAL) refuseNonZip(bytes);
  try {
    const eocd = findEocd(v);
    if (eocd < 0) corrupt();
    const { count, offset } = directory(v, eocd);
    if (count > MAX_ENTRIES) throw new XlsxError("tooLarge");
    const utf8 = new TextDecoder();
    const entries: ZipEntry[] = [];
    let at = offset;
    for (let i = 0; i < count; i++) {
      if (v.getUint32(at, true) !== CENTRAL) corrupt();
      const nameLength = v.getUint16(at + 28, true);
      const extraLength = v.getUint16(at + 30, true);
      const commentLength = v.getUint16(at + 32, true);
      const [size, packed, local] = zip64(
        v,
        at + 46 + nameLength,
        extraLength,
        [24, 20, 42].map((o) => v.getUint32(at + o, true)),
      ) as [number, number, number];
      if (v.getUint32(local, true) !== LOCAL) corrupt();
      const data =
        local +
        30 +
        v.getUint16(local + 26, true) +
        v.getUint16(local + 28, true);
      if (data + packed > bytes.length) corrupt();
      entries.push({
        name: utf8.decode(bytes.subarray(at + 46, at + 46 + nameLength)),
        method: v.getUint16(at + 10, true),
        compressed: bytes.subarray(data, data + packed),
        crc: v.getUint32(at + 16, true),
        size,
        time: v.getUint16(at + 12, true),
        date: v.getUint16(at + 14, true),
        encrypted: (v.getUint16(at + 8, true) & 1) === 1,
      });
      at += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } catch (e) {
    // A DataView read past the end is a truncated archive.
    if (e instanceof RangeError) corrupt();
    throw e;
  }
}

async function pipe(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
  limit: number,
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // A failure shows on the reading side; these only silence the other one.
  writer.write(bytes as Uint8Array<ArrayBuffer>).catch(() => undefined);
  writer.close().catch(() => undefined);
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new XlsxError("tooLarge");
    }
    chunks.push(value);
  }
  return concat(chunks, total);
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** The entry's content, checked against its CRC. */
export async function readEntry(
  entry: ZipEntry,
  spent: Budget,
): Promise<Uint8Array> {
  if (entry.encrypted) throw new XlsxError("encrypted");
  const left = spent.max - spent.used;
  let out: Uint8Array;
  if (entry.method === 0) {
    if (entry.compressed.length > left) throw new XlsxError("tooLarge");
    out = entry.compressed;
  } else if (entry.method === 8) {
    try {
      out = await pipe(
        entry.compressed,
        new DecompressionStream("deflate-raw"),
        left,
      );
    } catch (e) {
      if (e instanceof XlsxError) throw e;
      return corrupt();
    }
  } else return corrupt();
  spent.used += out.length;
  if (crc32(out) !== entry.crc) corrupt();
  return out;
}

/** A new or changed entry, deflated. */
export async function packEntry(
  name: string,
  data: Uint8Array,
  like?: ZipEntry,
): Promise<ZipEntry> {
  return {
    name,
    method: 8,
    compressed: await pipe(
      data,
      new CompressionStream("deflate-raw"),
      Number.MAX_SAFE_INTEGER,
    ),
    crc: crc32(data),
    size: data.length,
    time: like?.time ?? 0,
    date: like?.date ?? DOS_EPOCH,
    encrypted: false,
  };
}

/** Plain headers with sizes and CRC in the local header: no data descriptor, no extra fields. */
export function writeZip(entries: readonly ZipEntry[]): Uint8Array {
  const utf8 = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = utf8.encode(e.name);
    const flags = name.length === e.name.length ? 0 : UTF8_FLAG;
    const head = new Uint8Array(30 + name.length);
    const h = view(head);
    h.setUint32(0, LOCAL, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, flags, true);
    h.setUint16(8, e.method, true);
    h.setUint16(10, e.time, true);
    h.setUint16(12, e.date, true);
    h.setUint32(14, e.crc, true);
    h.setUint32(18, e.compressed.length, true);
    h.setUint32(22, e.size, true);
    h.setUint16(26, name.length, true);
    head.set(name, 30);
    const record = new Uint8Array(46 + name.length);
    const c = view(record);
    c.setUint32(0, CENTRAL, true);
    c.setUint16(4, 20, true);
    record.set(head.subarray(4, 30), 6);
    c.setUint32(42, offset, true);
    record.set(name, 46);
    central.push(record);
    chunks.push(head, e.compressed);
    offset += head.length + e.compressed.length;
  }
  const size = central.reduce((n, r) => n + r.length, 0);
  const end = new Uint8Array(22);
  const d = view(end);
  d.setUint32(0, EOCD, true);
  d.setUint16(8, entries.length, true);
  d.setUint16(10, entries.length, true);
  d.setUint32(12, size, true);
  d.setUint32(16, offset, true);
  return concat([...chunks, ...central, end], offset + size + end.length);
}
