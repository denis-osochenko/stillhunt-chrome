// The zip container of an .xlsx file (Excel HLD §7). Entries nobody changed
// are copied as stored, so saving cannot alter them.

/** Not a zip, truncated, encrypted, zip64 with values over 4 GB, or a bad CRC. */
export class ZipError extends Error {}

export interface ZipArchive {
  names(): readonly string[]; // central directory order
  read(name: string): Uint8Array | undefined; // inflated; every entry is inflated and CRC-checked by readZip
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const WIDE = 0xffffffff;
const UTF8_FLAG = 0x800;
const DESCRIPTOR_FLAG = 8;
// Bit 0 encryption, bit 6 strong encryption, bit 13 masked headers.
const ENCRYPTED_FLAGS = 0x2041;
// A zip bomb must not take the worker down.
const MAX_INFLATED = 256 * 1024 * 1024;
// 1980-01-01, the DOS epoch, as Excel writes it.
const EPOCH_DATE = 0x21;

interface Entry {
  name: string;
  rawName: Uint8Array;
  madeBy: number;
  needed: number;
  flags: number;
  method: number;
  time: number;
  date: number;
  crc: number;
  size: number; // inflated
  data: Uint8Array; // as stored
  localExtra: Uint8Array;
  centralExtra: Uint8Array;
  comment: Uint8Array;
  internal: number;
  external: number;
}

class Archive implements ZipArchive {
  constructor(
    readonly entries: readonly Entry[],
    private readonly contents: ReadonlyMap<string, Uint8Array>,
    readonly comment: Uint8Array,
  ) {}
  names(): readonly string[] {
    return this.entries.map((e) => e.name);
  }
  read(name: string): Uint8Array | undefined {
    return this.contents.get(name);
  }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = WIDE;
  for (let i = 0; i < bytes.length; i++)
    c = (crcTable[(c ^ (bytes[i] ?? 0)) & 255] ?? 0) ^ (c >>> 8);
  return (c ^ WIDE) >>> 0;
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function slice(bytes: Uint8Array, at: number, length: number): Uint8Array {
  if (at < 0 || at + length > bytes.length)
    throw new ZipError("The zip is truncated");
  return bytes.subarray(at, at + length);
}

function number64(v: DataView, at: number): number {
  const n = v.getBigUint64(at, true);
  if (n > BigInt(WIDE)) throw new ZipError("The zip holds values over 4 GB");
  return Number(n);
}

/** Splits off the zip64 field: its values, and the other fields to keep. */
function splitExtra(extra: Uint8Array): {
  wide: DataView | null;
  rest: Uint8Array;
} {
  const v = view(extra);
  for (let at = 0; at + 4 <= extra.length;) {
    const next = at + 4 + v.getUint16(at + 2, true);
    if (next > extra.length) break;
    if (v.getUint16(at, true) === 1) {
      const rest = new Uint8Array(extra.length - (next - at));
      rest.set(extra.subarray(0, at));
      rest.set(extra.subarray(next), at);
      return { wide: view(extra.subarray(at + 4, next)), rest };
    }
    at = next;
  }
  return { wide: null, rest: extra };
}

interface Directory {
  count: number;
  offset: number;
  comment: Uint8Array;
}

function findDirectory(bytes: Uint8Array): Directory {
  const v = view(bytes);
  const lowest = Math.max(0, bytes.length - 22 - 0xffff);
  let at = bytes.length - 22;
  while (
    at >= lowest &&
    !(
      v.getUint32(at, true) === END &&
      at + 22 + v.getUint16(at + 20, true) === bytes.length
    )
  )
    at--;
  if (at < lowest) throw new ZipError("Not a zip");
  if (v.getUint16(at + 4, true) !== 0 || v.getUint16(at + 6, true) !== 0)
    throw new ZipError("The zip spans several disks");
  const comment = bytes.subarray(at + 22);
  let count = v.getUint16(at + 10, true);
  let size = v.getUint32(at + 12, true);
  let offset = v.getUint32(at + 16, true);
  let end = at;
  if (at >= 20 && v.getUint32(at - 20, true) === LOCATOR64) {
    end = number64(v, at - 12);
    const record = view(slice(bytes, end, 56));
    if (record.getUint32(0, true) !== END64)
      throw new ZipError("The zip64 record is missing");
    count = number64(record, 32);
    size = number64(record, 40);
    offset = number64(record, 48);
  }
  if (offset + size !== end) throw new ZipError("The zip is truncated");
  return { count, offset, comment };
}

function readEntry(
  bytes: Uint8Array,
  at: number,
): { entry: Entry; next: number } {
  const v = view(slice(bytes, at, 46));
  if (v.getUint32(0, true) !== CENTRAL)
    throw new ZipError("The zip directory is damaged");
  const flags = v.getUint16(8, true);
  if (flags & ENCRYPTED_FLAGS) throw new ZipError("The zip is encrypted");
  const method = v.getUint16(10, true);
  if (method !== 0 && method !== 8)
    throw new ZipError(`Unknown compression method ${method}`);
  const nameLength = v.getUint16(28, true);
  const extraLength = v.getUint16(30, true);
  const commentLength = v.getUint16(32, true);
  const rawName = slice(bytes, at + 46, nameLength);
  const extra = splitExtra(slice(bytes, at + 46 + nameLength, extraLength));
  const comment = slice(
    bytes,
    at + 46 + nameLength + extraLength,
    commentLength,
  );
  // The zip64 field holds only the values that did not fit, in this order.
  let used = 0;
  const value = (short: number): number => {
    if (short !== WIDE) return short;
    if (!extra.wide || used + 8 > extra.wide.byteLength)
      throw new ZipError("The zip64 field is missing");
    used += 8;
    return number64(extra.wide, used - 8);
  };
  const size = value(v.getUint32(24, true));
  const packed = value(v.getUint32(20, true));
  const local = value(v.getUint32(42, true));

  const head = view(slice(bytes, local, 30));
  if (head.getUint32(0, true) !== LOCAL)
    throw new ZipError("A zip entry is damaged");
  const localNameLength = head.getUint16(26, true);
  const localExtraLength = head.getUint16(28, true);
  const localName = slice(bytes, local + 30, localNameLength);
  if (
    localName.length !== rawName.length ||
    localName.some((b, i) => b !== rawName[i])
  )
    throw new ZipError("A zip entry has two names");
  const extraAt = local + 30 + localNameLength;
  return {
    entry: {
      name: new TextDecoder("utf-8", { ignoreBOM: true }).decode(rawName),
      rawName,
      madeBy: v.getUint16(4, true),
      needed: v.getUint16(6, true),
      flags,
      method,
      time: v.getUint16(12, true),
      date: v.getUint16(14, true),
      crc: v.getUint32(16, true),
      size,
      data: slice(bytes, extraAt + localExtraLength, packed),
      localExtra: splitExtra(slice(bytes, extraAt, localExtraLength)).rest,
      centralExtra: extra.rest,
      comment,
      internal: v.getUint16(36, true),
      external: v.getUint32(38, true),
    },
    next: at + 46 + nameLength + extraLength + commentLength,
  };
}

function pipe(
  bytes: Uint8Array,
  through: CompressionStream | DecompressionStream,
): ReadableStreamDefaultReader<Uint8Array> {
  return new Blob([bytes as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(through)
    .getReader();
}

/** Stops as soon as the output passes the declared size. */
async function inflate(data: Uint8Array, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  let length = 0;
  try {
    const reader = pipe(data, new DecompressionStream("deflate-raw"));
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > size) {
        await reader.cancel();
        throw new ZipError("A zip entry is larger than declared");
      }
      out.set(value, length);
      length += value.length;
    }
  } catch (error) {
    if (error instanceof ZipError) throw error;
    throw new ZipError("A zip entry cannot be inflated", { cause: error });
  }
  if (length !== size) throw new ZipError("A zip entry is cut short");
  return out;
}

export async function readZip(bytes: Uint8Array): Promise<ZipArchive> {
  const own = new Uint8Array(bytes); // a copy: entries are views into it
  const { count, offset, comment } = findDirectory(own);
  const entries: Entry[] = [];
  const names = new Set<string>();
  let at = offset;
  let total = 0;
  for (let i = 0; i < count; i++) {
    const { entry, next } = readEntry(own, at);
    if (names.has(entry.name))
      throw new ZipError(`The zip holds ${entry.name} twice`);
    names.add(entry.name);
    total += entry.size;
    if (total > MAX_INFLATED)
      throw new ZipError("The zip inflates to more than 256 MB");
    entries.push(entry);
    at = next;
  }
  // A wrong count would silently drop the entries left over.
  if (at + 4 <= own.length && view(own).getUint32(at, true) === CENTRAL)
    throw new ZipError("The zip directory holds more entries than it says");

  const contents = new Map<string, Uint8Array>();
  for (const e of entries) {
    if (e.method === 0 && e.data.length !== e.size)
      throw new ZipError("A zip entry is cut short");
    const content =
      e.method === 0 ? e.data.slice() : await inflate(e.data, e.size);
    if (crc32(content) !== e.crc)
      throw new ZipError(`Bad checksum in ${e.name}`);
    contents.set(e.name, content);
  }
  return new Archive(entries, contents, comment);
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const reader = pipe(bytes, new CompressionStream("deflate-raw"));
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return join(chunks);
    chunks.push(value);
  }
}

function join(chunks: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

async function packed(
  name: string,
  content: Uint8Array,
  old: Entry | undefined,
): Promise<Entry> {
  const rawName = old?.rawName ?? new TextEncoder().encode(name);
  return {
    name,
    rawName,
    madeBy: old?.madeBy ?? 20,
    needed: 20,
    flags: old
      ? old.flags & UTF8_FLAG
      : rawName.length === name.length
        ? 0
        : UTF8_FLAG,
    method: 8,
    time: old?.time ?? 0,
    date: old?.date ?? EPOCH_DATE,
    crc: crc32(content),
    size: content.length,
    data: await deflate(content),
    localExtra: new Uint8Array(),
    centralExtra: new Uint8Array(),
    comment: old?.comment ?? new Uint8Array(),
    internal: 0,
    external: old?.external ?? 0,
  };
}

/** The fields a local header and a directory record share. */
function common(v: DataView, at: number, e: Entry): void {
  v.setUint16(at, e.needed, true);
  // Sizes are known here, so no data descriptor follows.
  v.setUint16(at + 2, e.flags & ~DESCRIPTOR_FLAG, true);
  v.setUint16(at + 4, e.method, true);
  v.setUint16(at + 6, e.time, true);
  v.setUint16(at + 8, e.date, true);
  v.setUint32(at + 10, e.crc, true);
  v.setUint32(at + 14, e.data.length, true);
  v.setUint32(at + 18, e.size, true);
  v.setUint16(at + 22, e.rawName.length, true);
}

function localHeader(e: Entry): Uint8Array {
  const head = new Uint8Array(30);
  const v = view(head);
  v.setUint32(0, LOCAL, true);
  common(v, 4, e);
  v.setUint16(28, e.localExtra.length, true);
  return join([head, e.rawName, e.localExtra]);
}

function centralRecord(e: Entry, offset: number): Uint8Array {
  const head = new Uint8Array(46);
  const v = view(head);
  v.setUint32(0, CENTRAL, true);
  v.setUint16(4, e.madeBy, true);
  common(v, 6, e);
  v.setUint16(30, e.centralExtra.length, true);
  v.setUint16(32, e.comment.length, true);
  v.setUint16(36, e.internal, true);
  v.setUint32(38, e.external, true);
  v.setUint32(42, offset, true);
  return join([head, e.rawName, e.centralExtra, e.comment]);
}

/** New archive: entries in the old order, unchanged ones copied verbatim (compressed bytes, method, times, extra), changed ones deflated, null removes, new names appended. */
export async function writeZip(
  from: ZipArchive | null,
  changes: ReadonlyMap<string, Uint8Array | null>,
): Promise<Uint8Array> {
  if (from && !(from instanceof Archive))
    throw new ZipError("Only an archive from readZip can be rewritten");
  const entries: Entry[] = [];
  const old = new Set<string>();
  for (const e of from?.entries ?? []) {
    old.add(e.name);
    const change = changes.get(e.name);
    if (change === undefined) entries.push(e);
    else if (change !== null) entries.push(await packed(e.name, change, e));
  }
  for (const [name, content] of changes) {
    if (content !== null && !old.has(name))
      entries.push(await packed(name, content, undefined));
  }

  const body: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const head = localHeader(e);
    directory.push(centralRecord(e, offset));
    body.push(head, e.data);
    offset += head.length + e.data.length;
  }
  const size = directory.reduce((n, r) => n + r.length, 0);
  if (entries.length >= 0xffff || offset + size >= WIDE)
    throw new ZipError("Too large to write without zip64");
  const comment = from?.comment ?? new Uint8Array();
  const end = new Uint8Array(22);
  const v = view(end);
  v.setUint32(0, END, true);
  v.setUint16(8, entries.length, true);
  v.setUint16(10, entries.length, true);
  v.setUint32(12, size, true);
  v.setUint32(16, offset, true);
  v.setUint16(20, comment.length, true);
  return join([...body, ...directory, end, comment]);
}
