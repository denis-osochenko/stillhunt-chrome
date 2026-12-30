/**
 * A small zip reader and writer for .xlsx files. Entries that are not changed
 * are written back with the compressed bytes they had, so a save cannot alter them.
 */
import { unreadable, WorkbookError } from "./errors";

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END_SIZE = 22;
const MAX_COMMENT = 0xffff;
const STORED = 0;
const DEFLATED = 8;
const FLAG_ENCRYPTED = 0x1;
const FLAG_DESCRIPTOR = 0x8;
const FLAG_UTF8 = 0x800;
/** 1980-01-01, the earliest zip date: new entries carry no clock time. */
const NO_DATE = 0x0021;
/** Refuses a file that would unpack to more than this; a tracker is far below it. */
const MAX_UNPACKED = 512 * 1024 * 1024;

interface Entry {
  nameBytes: Uint8Array;
  flags: number;
  method: number;
  time: number;
  date: number;
  crc: number;
  size: number;
  data: Uint8Array;
  externalAttrs: number;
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

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++)
    c = (CRC_TABLE[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function pipe(
  data: Uint8Array,
  stream: CompressionStream | DecompressionStream,
  limit = Infinity,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(
      stream as ReadableWritablePair<Uint8Array, BlobPart & Uint8Array>,
    )
    .getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw unreadable("An entry is larger than it says.");
    }
    chunks.push(value);
  }
  return concat(chunks, total);
}

function concat(chunks: Uint8Array[], total: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const keyOf = (name: string): string =>
  name.replace(/\\/g, "/").replace(/^\//, "").toLowerCase();

function findEnd(view: DataView): number {
  const stop = Math.max(0, view.byteLength - END_SIZE - MAX_COMMENT);
  for (let i = view.byteLength - END_SIZE; i >= stop; i--)
    if (
      view.getUint32(i, true) === END &&
      i + END_SIZE + view.getUint16(i + 20, true) === view.byteLength
    )
      return i;
  throw unreadable("Not a zip file.");
}

export class ZipArchive {
  /** By case-folded name, in file order. */
  private readonly entries = new Map<string, Entry>();

  static read(bytes: Uint8Array): ZipArchive {
    try {
      return ZipArchive.parse(bytes);
    } catch (e) {
      if (e instanceof WorkbookError) throw e;
      throw unreadable("The zip directory is damaged."); // a RangeError past the end
    }
  }

  private static parse(bytes: Uint8Array): ZipArchive {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = findEnd(view);
    const count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    if (count === 0xffff || at === 0xffffffff)
      throw unreadable("Zip64 files are not supported.");
    const zip = new ZipArchive();
    let unpacked = 0;
    for (let n = 0; n < count; n++) {
      if (view.getUint32(at, true) !== CENTRAL)
        throw unreadable("The zip directory is damaged.");
      const flags = view.getUint16(at + 8, true);
      const nameLength = view.getUint16(at + 28, true);
      const packed = view.getUint32(at + 20, true);
      const local = view.getUint32(at + 42, true);
      const nameBytes = bytes.slice(at + 46, at + 46 + nameLength);
      if (flags & FLAG_ENCRYPTED)
        throw new WorkbookError("password", "The zip entries are encrypted.");
      if (view.getUint32(local, true) !== LOCAL)
        throw unreadable("A zip entry is damaged.");
      const start =
        local +
        30 +
        view.getUint16(local + 26, true) +
        view.getUint16(local + 28, true);
      if (start + packed > bytes.length)
        throw unreadable("The zip file is cut short.");
      const entry: Entry = {
        nameBytes,
        flags: flags & ~FLAG_DESCRIPTOR,
        method: view.getUint16(at + 10, true),
        time: view.getUint16(at + 12, true),
        date: view.getUint16(at + 14, true),
        crc: view.getUint32(at + 16, true),
        size: view.getUint32(at + 24, true),
        data: bytes.subarray(start, start + packed),
        externalAttrs: view.getUint32(at + 38, true),
      };
      unpacked += entry.size;
      if (unpacked > MAX_UNPACKED) throw unreadable("The file is too large.");
      const name = new TextDecoder().decode(nameBytes);
      const key = keyOf(name);
      if (zip.entries.has(key)) throw unreadable("A zip entry is repeated.");
      if (!name.endsWith("/")) zip.entries.set(key, entry);
      at +=
        46 +
        nameLength +
        view.getUint16(at + 30, true) +
        view.getUint16(at + 32, true);
    }
    return zip;
  }

  /** Case-folded names in file order. */
  names(): string[] {
    return [...this.entries.keys()];
  }

  has(name: string): boolean {
    return this.entries.has(keyOf(name));
  }

  async get(name: string): Promise<Uint8Array | undefined> {
    const e = this.entries.get(keyOf(name));
    if (e === undefined) return undefined;
    let data: Uint8Array;
    if (e.method === STORED) data = e.data;
    else if (e.method === DEFLATED)
      try {
        data = await pipe(
          e.data,
          new DecompressionStream("deflate-raw"),
          e.size,
        );
      } catch (error) {
        if (error instanceof WorkbookError) throw error;
        throw unreadable(`${name} is damaged.`);
      }
    else throw unreadable("Unknown zip compression.");
    if (data.length !== e.size || crc32(data) !== e.crc)
      throw unreadable(`${name} is damaged.`);
    return data;
  }

  /** Replaces an entry in its place, or adds one at the end. */
  async set(name: string, content: Uint8Array): Promise<void> {
    const old = this.entries.get(keyOf(name));
    this.entries.set(keyOf(name), {
      nameBytes: old?.nameBytes ?? new TextEncoder().encode(name),
      flags: (old?.flags ?? 0) & FLAG_UTF8,
      method: DEFLATED,
      time: old?.time ?? 0,
      date: old?.date ?? NO_DATE,
      crc: crc32(content),
      size: content.length,
      data: await pipe(content, new CompressionStream("deflate-raw")),
      externalAttrs: old?.externalAttrs ?? 0,
    });
  }

  delete(name: string): void {
    this.entries.delete(keyOf(name));
  }

  toBytes(): Uint8Array<ArrayBuffer> {
    const chunks: Uint8Array[] = [];
    const directory: Uint8Array[] = [];
    let at = 0;
    let directorySize = 0;
    for (const e of this.entries.values()) {
      const local = new Uint8Array(30 + e.nameBytes.length);
      const central = new Uint8Array(46 + e.nameBytes.length);
      const lv = new DataView(local.buffer);
      const cv = new DataView(central.buffer);
      lv.setUint32(0, LOCAL, true);
      cv.setUint32(0, CENTRAL, true);
      cv.setUint16(4, 20, true);
      // Version to name length sit side by side in both headers, two bytes apart.
      for (const [v, o] of [
        [lv, 4],
        [cv, 6],
      ] as const) {
        v.setUint16(o, 20, true);
        v.setUint16(o + 2, e.flags, true);
        v.setUint16(o + 4, e.method, true);
        v.setUint16(o + 6, e.time, true);
        v.setUint16(o + 8, e.date, true);
        v.setUint32(o + 10, e.crc, true);
        v.setUint32(o + 14, e.data.length, true);
        v.setUint32(o + 18, e.size, true);
        v.setUint16(o + 22, e.nameBytes.length, true);
      }
      cv.setUint32(38, e.externalAttrs, true);
      cv.setUint32(42, at, true);
      local.set(e.nameBytes, 30);
      central.set(e.nameBytes, 46);
      chunks.push(local, e.data);
      directory.push(central);
      at += local.length + e.data.length;
      directorySize += central.length;
    }
    const end = new Uint8Array(END_SIZE);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, END, true);
    ev.setUint16(8, directory.length, true);
    ev.setUint16(10, directory.length, true);
    ev.setUint32(12, directorySize, true);
    ev.setUint32(16, at, true);
    return concat(
      [...chunks, ...directory, end],
      at + directorySize + END_SIZE,
    );
  }
}
