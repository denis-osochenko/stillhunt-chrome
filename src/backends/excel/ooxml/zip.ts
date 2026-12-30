/**
 * ZIP entries with their raw data (excel LLD §4.1): an entry that is not touched is written
 * again with the bytes it came with.
 */
import { OoxmlError, unreadable, unsupported } from "./error";

const TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 as ZIP uses it. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++)
    c = (TABLE[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  name: string;
  /** The data as stored in the file, compressed when `method` is 8. */
  raw: Uint8Array;
  method: number;
  flags: number;
  crc: number;
  /** Size after unpacking, as the directory states it. */
  size: number;
  /** Time and date words of the format. */
  time: number;
  date: number;
  versionMade: number;
  versionNeeded: number;
  attributes: number;
}

export const MAX_ENTRIES = 10_000;
export const MAX_UNPACKED = 200 * 1024 * 1024;
const TOO_MUCH = "too much data";

const END = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const DESCRIPTOR = 0x08074b50;
const END_SIZE = 22;
const ENCRYPTED = 1;
const HAS_DESCRIPTOR = 8;
const UTF8_NAME = 0x800;

const view = (b: Uint8Array): DataView =>
  new DataView(b.buffer, b.byteOffset, b.byteLength);

/** An old compound file (`D0 CF 11 E0`): a workbook with a password, or an `.xls`. */
function refuseCompound(bytes: Uint8Array): void {
  const magic = [0xd0, 0xcf, 0x11, 0xe0];
  if (!magic.every((b, i) => bytes[i] === b)) return;
  // Directory names are UTF-16 LE.
  const name = "EncryptedPackage";
  outer: for (let i = 0; i + name.length * 2 <= bytes.length; i += 2) {
    for (let k = 0; k < name.length; k++)
      if (bytes[i + k * 2] !== name.charCodeAt(k) || bytes[i + k * 2 + 1] !== 0)
        continue outer;
    throw new OoxmlError("password");
  }
  throw unreadable("a compound file");
}

/** Offset of the end record: the last one whose comment reaches the end of the file. */
function findEnd(bytes: Uint8Array, dv: DataView): number {
  const lowest = Math.max(0, bytes.length - END_SIZE - 0xffff);
  for (let i = bytes.length - END_SIZE; i >= lowest; i--)
    if (
      dv.getUint32(i, true) === END &&
      i + END_SIZE + dv.getUint16(i + 20, true) <= bytes.length
    )
      return i;
  throw unreadable("no end record");
}

function checkName(name: string, seen: Set<string>): void {
  if (name.startsWith("/") || name.split(/[\\/]/).includes(".."))
    throw unreadable(`entry name ${name}`);
  const key = name.toLowerCase();
  if (seen.has(key)) throw unreadable(`two entries named ${name}`);
  seen.add(key);
}

export function readZip(bytes: Uint8Array): ZipEntry[] {
  refuseCompound(bytes);
  if (bytes.length < END_SIZE) throw unreadable("too short");
  const dv = view(bytes);
  const end = findEnd(bytes, dv);
  const count = dv.getUint16(end + 10, true);
  const at = dv.getUint32(end + 16, true);
  if (dv.getUint16(end + 4, true) !== 0 || dv.getUint16(end + 6, true) !== 0)
    throw unreadable("more than one disk");
  if (count === 0xffff || at === 0xffffffff) throw unreadable("ZIP64");
  if (count > MAX_ENTRIES) throw unsupported(TOO_MUCH);
  const decoder = new TextDecoder();
  const seen = new Set<string>();
  const entries: ZipEntry[] = [];
  let p = at;
  for (let n = 0; n < count; n++) {
    if (p + 46 > end || dv.getUint32(p, true) !== CENTRAL)
      throw unreadable("directory");
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const packed = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLength = dv.getUint16(p + 28, true);
    const local = dv.getUint32(p + 42, true);
    if ([packed, size, local].includes(0xffffffff)) throw unreadable("ZIP64");
    if (flags & ENCRYPTED) throw unreadable("an encrypted entry");
    if (method !== 0 && method !== 8) throw unreadable(`method ${method}`);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLength));
    checkName(name, seen);
    if (local + 30 > at || dv.getUint32(local, true) !== LOCAL)
      throw unreadable("local header");
    const data =
      local +
      30 +
      dv.getUint16(local + 26, true) +
      dv.getUint16(local + 28, true);
    if (data + packed > at) throw unreadable("entry data");
    entries.push({
      name,
      raw: bytes.subarray(data, data + packed),
      method,
      flags,
      crc: dv.getUint32(p + 16, true),
      size,
      time: dv.getUint16(p + 12, true),
      date: dv.getUint16(p + 14, true),
      versionMade: dv.getUint16(p + 4, true),
      versionNeeded: dv.getUint16(p + 6, true),
      attributes: dv.getUint32(p + 38, true),
    });
    p +=
      46 + nameLength + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return entries;
}

/** Counts unpacked bytes over all entries of a file. */
export interface Budget {
  left: number;
}

const concat = (chunks: readonly Uint8Array[], size: number): Uint8Array => {
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
};

/** The entry's content; stops as soon as `budget` is used up, whatever the directory claims. */
export async function unpack(
  entry: ZipEntry,
  budget: Budget,
): Promise<Uint8Array> {
  let out: Uint8Array;
  if (entry.method === 0) {
    out = entry.raw;
    budget.left -= out.length;
    if (budget.left < 0) throw unsupported(TOO_MUCH);
  } else {
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = new Blob([entry.raw as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"))
      .getReader();
    for (;;) {
      let step: ReadableStreamReadResult<Uint8Array>;
      try {
        step = await reader.read();
      } catch {
        throw unreadable(`packed data of ${entry.name}`);
      }
      if (step.done) break;
      size += step.value.length;
      budget.left -= step.value.length;
      if (budget.left < 0) {
        void reader.cancel().catch(() => undefined);
        throw unsupported(TOO_MUCH);
      }
      chunks.push(step.value);
    }
    out = concat(chunks, size);
  }
  if (out.length !== entry.size || crc32(out) !== entry.crc)
    throw unreadable(`checksum of ${entry.name}`);
  return out;
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const packed = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(packed).arrayBuffer());
}

/** An entry with new content: deflated unless that is no smaller, at the present time, without a data descriptor. */
export async function packEntry(
  name: string,
  bytes: Uint8Array,
  now: Date,
): Promise<ZipEntry> {
  const packed = await deflate(bytes);
  const small = packed.length < bytes.length;
  return {
    name,
    raw: small ? packed : bytes,
    method: small ? 8 : 0,
    flags: UTF8_NAME,
    crc: crc32(bytes),
    size: bytes.length,
    time:
      (now.getHours() << 11) |
      (now.getMinutes() << 5) |
      (now.getSeconds() >> 1),
    date:
      (Math.max(0, now.getFullYear() - 1980) << 9) |
      ((now.getMonth() + 1) << 5) |
      now.getDate(),
    versionMade: 20,
    versionNeeded: 20,
    attributes: 0,
  };
}

/** The fields the local and the central header share, from "version needed" to "size". */
function writeCommon(dv: DataView, at: number, e: ZipEntry): void {
  dv.setUint16(at, e.versionNeeded, true);
  dv.setUint16(at + 2, e.flags, true);
  dv.setUint16(at + 4, e.method, true);
  dv.setUint16(at + 6, e.time, true);
  dv.setUint16(at + 8, e.date, true);
}

export function writeZip(entries: readonly ZipEntry[]): Uint8Array {
  const names = entries.map((e) => new TextEncoder().encode(e.name));
  const sizes = entries.map((e, i) => {
    const name = (names[i] as Uint8Array).length;
    const descriptor = e.flags & HAS_DESCRIPTOR ? 16 : 0;
    return { local: 30 + name + e.raw.length + descriptor, central: 46 + name };
  });
  const directoryAt = sizes.reduce((n, s) => n + s.local, 0);
  const directorySize = sizes.reduce((n, s) => n + s.central, 0);
  const out = new Uint8Array(directoryAt + directorySize + END_SIZE);
  const dv = view(out);
  let p = 0;
  let c = directoryAt;
  entries.forEach((e, i) => {
    const name = names[i] as Uint8Array;
    const later = (e.flags & HAS_DESCRIPTOR) !== 0;
    dv.setUint32(c, CENTRAL, true);
    dv.setUint16(c + 4, e.versionMade, true);
    writeCommon(dv, c + 6, e);
    dv.setUint32(c + 16, e.crc, true);
    dv.setUint32(c + 20, e.raw.length, true);
    dv.setUint32(c + 24, e.size, true);
    dv.setUint16(c + 28, name.length, true);
    dv.setUint32(c + 38, e.attributes, true);
    dv.setUint32(c + 42, p, true);
    out.set(name, c + 46);
    c += 46 + name.length;

    dv.setUint32(p, LOCAL, true);
    writeCommon(dv, p + 4, e);
    if (!later) {
      dv.setUint32(p + 14, e.crc, true);
      dv.setUint32(p + 18, e.raw.length, true);
      dv.setUint32(p + 22, e.size, true);
    }
    dv.setUint16(p + 26, name.length, true);
    out.set(name, p + 30);
    out.set(e.raw, p + 30 + name.length);
    p += 30 + name.length + e.raw.length;
    if (later) {
      dv.setUint32(p, DESCRIPTOR, true);
      dv.setUint32(p + 4, e.crc, true);
      dv.setUint32(p + 8, e.raw.length, true);
      dv.setUint32(p + 12, e.size, true);
      p += 16;
    }
  });
  dv.setUint32(c, END, true);
  dv.setUint16(c + 8, entries.length, true);
  dv.setUint16(c + 10, entries.length, true);
  dv.setUint32(c + 12, directorySize, true);
  dv.setUint32(c + 16, directoryAt, true);
  return out;
}
