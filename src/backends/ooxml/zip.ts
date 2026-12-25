// The zip container of an .xlsx (excel LLD §4.1). Entries that are not changed
// keep their compressed bytes.
import { fileProblem } from "@/errors";

export interface ZipEntry {
  readonly name: string;
  readonly method: 0 | 8;
  readonly flags: number;
  readonly time: number;
  readonly date: number;
  readonly crc: number;
  /** Unpacked size. */
  readonly size: number;
  /** The bytes as stored. */
  readonly data: Uint8Array;
  readonly madeBy: number;
  readonly internalAttrs: number;
  readonly externalAttrs: number;
}

/** A changed or added part: compressed on writing. */
export interface NewEntry {
  readonly name: string;
  readonly content: Uint8Array;
}

export const MAX_UNPACKED = 200 * 1024 * 1024;
const CONTENT_TYPES = "[Content_Types].xml";
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/** 1980-01-01, the zip epoch: new parts need no clock. */
const DOS_EPOCH = 0x21;

const notReadable = () => fileProblem({ reason: "not-readable" });

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++)
    c = (CRC_TABLE[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

async function pipe(
  data: Uint8Array,
  stream: CompressionStream | DecompressionStream,
  limit: number,
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // A damaged stream fails on the reading side, which reports it.
  writer.write(data as Uint8Array<ArrayBuffer>).catch(() => {});
  writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return concat(chunks);
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw notReadable();
    }
    chunks.push(value);
  }
}

export const inflate = (
  data: Uint8Array,
  limit = MAX_UNPACKED,
): Promise<Uint8Array> =>
  pipe(data, new DecompressionStream("deflate-raw"), limit).catch(() => {
    throw notReadable();
  });

export const deflate = (data: Uint8Array): Promise<Uint8Array> =>
  pipe(data, new CompressionStream("deflate-raw"), Number.MAX_SAFE_INTEGER);

/** The unpacked bytes of an entry; a wrong size or CRC is a damaged file. */
export async function readEntry(entry: ZipEntry): Promise<Uint8Array> {
  const bytes =
    entry.method === 0 ? entry.data : await inflate(entry.data, entry.size);
  if (bytes.length !== entry.size || crc32(bytes) !== entry.crc)
    throw notReadable();
  return bytes;
}

const viewOf = (b: Uint8Array): DataView =>
  new DataView(b.buffer, b.byteOffset, b.byteLength);

/** An OLE container is how Excel stores a workbook that has a password. */
function hasPassword(bytes: Uint8Array): boolean {
  const view = viewOf(bytes);
  const sector = 1 << view.getUint16(30, true);
  const perFat = sector / 4;
  const name = "EncryptedPackage";
  const seen = new Set<number>();
  let at = view.getUint32(48, true);
  while (at < 0xfffffffa && !seen.has(at)) {
    seen.add(at);
    const start = (at + 1) * sector;
    for (let e = start; e + 128 <= start + sector; e += 128) {
      let found = view.getUint16(e + name.length * 2, true) === 0;
      for (let i = 0; found && i < name.length; i++)
        found = view.getUint16(e + i * 2, true) === name.charCodeAt(i);
      if (found) return true;
    }
    const fat = view.getUint32(76 + 4 * Math.floor(at / perFat), true);
    at = view.getUint32((fat + 1) * sector + 4 * (at % perFat), true);
  }
  return false;
}

function findEnd(view: DataView): number {
  const min = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let i = view.byteLength - 22; i >= min; i--)
    if (view.getUint32(i, true) === 0x06054b50) return i;
  throw notReadable();
}

const long = (view: DataView, at: number): number =>
  Number(view.getBigUint64(at, true));

/** Entry count and central directory offset, zip64 included. */
function directory(view: DataView): { count: number; offset: number } {
  const end = findEnd(view);
  let count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  if (end >= 20 && view.getUint32(end - 20, true) === 0x07064b50) {
    const end64 = long(view, end - 12);
    if (view.getUint32(end64, true) !== 0x06064b50) throw notReadable();
    count = long(view, end64 + 32);
    offset = long(view, end64 + 48);
  }
  return { count, offset };
}

/** The zip64 extra field replaces each 32-bit value that is all ones, in this order. */
function widen(extra: DataView, values: number[]): number[] {
  let at = 0;
  while (at + 4 <= extra.byteLength) {
    const id = extra.getUint16(at, true);
    const length = extra.getUint16(at + 2, true);
    if (id === 1) {
      let field = at + 4;
      return values.map((v) => {
        if (v !== 0xffffffff) return v;
        const wide = long(extra, field);
        field += 8;
        return wide;
      });
    }
    at += 4 + length;
  }
  return values;
}

function parse(bytes: Uint8Array): ZipEntry[] {
  const view = viewOf(bytes);
  const { count, offset } = directory(view);
  const names = new Set<string>();
  const out: ZipEntry[] = [];
  const decoder = new TextDecoder();
  let at = offset;
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw notReadable();
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const extraAt = at + 46 + nameLength;
    const [size, packed, local] = widen(
      new DataView(view.buffer, view.byteOffset + extraAt, extraLength),
      [
        view.getUint32(at + 24, true),
        view.getUint32(at + 20, true),
        view.getUint32(at + 42, true),
      ],
    ) as [number, number, number];
    if (flags & 1 || (method !== 0 && method !== 8)) throw notReadable();
    if (names.has(name)) throw notReadable();
    names.add(name);
    total += size;
    if (total > MAX_UNPACKED) throw notReadable();
    if (view.getUint32(local, true) !== 0x04034b50) throw notReadable();
    const start =
      local +
      30 +
      view.getUint16(local + 26, true) +
      view.getUint16(local + 28, true);
    if (start + packed > bytes.length) throw notReadable();
    out.push({
      name,
      method,
      flags,
      time: view.getUint16(at + 12, true),
      date: view.getUint16(at + 14, true),
      crc: view.getUint32(at + 16, true),
      size,
      data: bytes.subarray(start, start + packed),
      madeBy: view.getUint16(at + 4, true),
      internalAttrs: view.getUint16(at + 36, true),
      externalAttrs: view.getUint32(at + 38, true),
    });
    at = extraAt + extraLength + commentLength;
  }
  return out;
}

/** The entries in central directory order; FileProblem `password` or `not-readable`. */
export function readZip(bytes: Uint8Array): ZipEntry[] {
  try {
    if (OLE.every((b, i) => bytes[i] === b) && hasPassword(bytes))
      throw fileProblem({ reason: "password" });
    return parse(bytes);
  } catch (e) {
    // A read past the end of a cut-off file is a RangeError.
    if (e instanceof RangeError) throw notReadable();
    throw e;
  }
}

async function packed(entry: ZipEntry | NewEntry): Promise<ZipEntry> {
  if (!("content" in entry)) return entry;
  return {
    name: entry.name,
    method: 8,
    flags: 0x800,
    time: 0,
    date: DOS_EPOCH,
    crc: crc32(entry.content),
    size: entry.content.length,
    data: await deflate(entry.content),
    madeBy: 20,
    internalAttrs: 0,
    externalAttrs: 0,
  };
}

/** A header: `[byte width, value]` pairs, little-endian. */
function record(fields: [2 | 4, number][]): Uint8Array {
  const out = new Uint8Array(fields.reduce((n, [w]) => n + w, 0));
  const view = viewOf(out);
  let at = 0;
  for (const [width, value] of fields) {
    if (width === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value >>> 0, true);
    at += width;
  }
  return out;
}

export async function writeZip(
  entries: readonly (ZipEntry | NewEntry)[],
): Promise<Uint8Array> {
  const ordered = [...entries].sort(
    (a, b) =>
      Number(b.name === CONTENT_TYPES) - Number(a.name === CONTENT_TYPES),
  );
  const all = await Promise.all(ordered.map(packed));
  const encoder = new TextEncoder();
  const body: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of all) {
    const name = encoder.encode(e.name);
    // Bit 3 (data descriptor) is cleared: the header holds CRC and sizes.
    const common: [2 | 4, number][] = [
      [2, 20],
      [2, e.flags & ~8],
      [2, e.method],
      [2, e.time],
      [2, e.date],
      [4, e.crc],
      [4, e.data.length],
      [4, e.size],
      [2, name.length],
      [2, 0],
    ];
    const local = record([[4, 0x04034b50], ...common]);
    body.push(local, name, e.data);
    central.push(
      record([
        [4, 0x02014b50],
        [2, e.madeBy],
        ...common,
        [2, 0],
        [2, 0],
        [2, e.internalAttrs],
        [4, e.externalAttrs],
        [4, offset],
      ]),
      name,
    );
    offset += local.length + name.length + e.data.length;
  }
  const directoryBytes = concat(central);
  const end = record([
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, all.length],
    [2, all.length],
    [4, directoryBytes.length],
    [4, offset],
    [2, 0],
  ]);
  return concat([...body, directoryBytes, end]);
}
