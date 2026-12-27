/** The zip container of an `.xlsx`: entries that do not change are copied as the same compressed bytes (Excel storage HLD §2 E2, E4). */
import { unreadable } from "./problem";

export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  size: number;
  /** DOS date and time, kept as they were. */
  time: number;
  /** The compressed bytes. */
  data: Uint8Array;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const STORED = 0;
const DEFLATED = 8;
const ENCRYPTED = 1;
const UTF8_NAME = 0x0800;
const MAX_32 = 0xffffffff;
/** No tracker is this large; a crafted entry must not fill the memory. */
const MAX_PART = 512 * 1024 * 1024;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

export function crc32(bytes: Uint8Array): number {
  let c = MAX_32;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ MAX_32) >>> 0;
}

async function pipe(
  data: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const body = new Blob([data as Uint8Array<ArrayBuffer>]).stream();
  const out = body.pipeThrough(
    stream as unknown as ReadableWritablePair<Uint8Array, Uint8Array>,
  );
  return new Uint8Array(await new Response(out as BodyInit).arrayBuffer());
}

const view = (b: Uint8Array): DataView =>
  new DataView(b.buffer, b.byteOffset, b.byteLength);

/** The size and offset a zip64 extra field holds in place of `0xffffffff`, in the order the format fixes. */
function zip64(
  extra: Uint8Array,
  fields: { size: number; packed: number; offset: number },
): void {
  const v = view(extra);
  for (let p = 0; p + 4 <= extra.length;) {
    const id = v.getUint16(p, true);
    const length = v.getUint16(p + 2, true);
    if (id === 1) {
      let q = p + 4;
      for (const key of ["size", "packed", "offset"] as const) {
        if (fields[key] !== MAX_32) continue;
        fields[key] = Number(v.getBigUint64(q, true));
        q += 8;
      }
      return;
    }
    p += 4 + length;
  }
}

function endRecord(v: DataView): number {
  const lowest = Math.max(0, v.byteLength - 22 - 0xffff);
  for (let p = v.byteLength - 22; p >= lowest; p--)
    if (v.getUint32(p, true) === END) return p;
  throw unreadable();
}

/** The entries in their order; throws `FileUnreadable` when the bytes are no intact zip file. */
export function readZip(bytes: Uint8Array): ZipEntry[] {
  try {
    const v = view(bytes);
    const end = endRecord(v);
    const count = v.getUint16(end + 10, true);
    let p = v.getUint32(end + 16, true);
    const entries: ZipEntry[] = [];
    for (let i = 0; i < count; i++) {
      if (v.getUint32(p, true) !== CENTRAL) throw unreadable();
      const flags = v.getUint16(p + 8, true);
      const method = v.getUint16(p + 10, true);
      const nameLength = v.getUint16(p + 28, true);
      const extraLength = v.getUint16(p + 30, true);
      const commentLength = v.getUint16(p + 32, true);
      const nameAt = p + 46;
      const at = {
        packed: v.getUint32(p + 20, true),
        size: v.getUint32(p + 24, true),
        offset: v.getUint32(p + 42, true),
      };
      const extraAt = nameAt + nameLength;
      zip64(bytes.subarray(extraAt, extraAt + extraLength), at);
      if (flags & ENCRYPTED || (method !== STORED && method !== DEFLATED))
        throw unreadable();
      if (v.getUint32(at.offset, true) !== LOCAL) throw unreadable();
      const dataAt =
        at.offset +
        30 +
        v.getUint16(at.offset + 26, true) +
        v.getUint16(at.offset + 28, true);
      if (dataAt + at.packed > bytes.length || at.size > MAX_PART)
        throw unreadable();
      entries.push({
        name: new TextDecoder().decode(bytes.subarray(nameAt, extraAt)),
        method,
        crc: v.getUint32(p + 16, true),
        size: at.size,
        time: v.getUint32(p + 12, true),
        data: bytes.subarray(dataAt, dataAt + at.packed),
      });
      p = extraAt + extraLength + commentLength;
    }
    return entries;
  } catch {
    throw unreadable(); // also a read past the end
  }
}

/** The uncompressed bytes, checked against the entry's size and CRC. */
export async function unpack(e: ZipEntry): Promise<Uint8Array> {
  let out: Uint8Array;
  try {
    out =
      e.method === STORED
        ? e.data
        : await pipe(e.data, new DecompressionStream("deflate-raw"));
  } catch {
    throw unreadable();
  }
  if (out.length !== e.size || crc32(out) !== e.crc) throw unreadable();
  return out;
}

export async function pack(
  name: string,
  content: Uint8Array,
  time: number,
): Promise<ZipEntry> {
  return {
    name,
    method: DEFLATED,
    crc: crc32(content),
    size: content.length,
    time,
    data: await pipe(content, new CompressionStream("deflate-raw")),
  };
}

export function writeZip(entries: readonly ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const names = entries.map((e) => encoder.encode(e.name));
  const total = entries.reduce(
    (n, e, i) => n + 76 + 2 * (names[i] as Uint8Array).length + e.data.length,
    22,
  );
  const out = new Uint8Array(total);
  const v = view(out);
  let p = 0;
  /** The fields a local and a central header share, from "version needed" to the extra field's length. */
  const shared = (at: number, e: ZipEntry, nameLength: number): void => {
    v.setUint16(at, 20, true);
    v.setUint16(at + 2, UTF8_NAME, true);
    v.setUint16(at + 4, e.method, true);
    v.setUint32(at + 6, e.time, true);
    v.setUint32(at + 10, e.crc, true);
    v.setUint32(at + 14, e.data.length, true);
    v.setUint32(at + 18, e.size, true);
    v.setUint16(at + 22, nameLength, true);
  };
  const offsets = entries.map((e, i) => {
    const name = names[i] as Uint8Array;
    const at = p;
    v.setUint32(p, LOCAL, true);
    shared(p + 4, e, name.length);
    out.set(name, p + 30);
    out.set(e.data, p + 30 + name.length);
    p += 30 + name.length + e.data.length;
    return at;
  });
  const directory = p;
  entries.forEach((e, i) => {
    const name = names[i] as Uint8Array;
    v.setUint32(p, CENTRAL, true);
    v.setUint16(p + 4, 20, true);
    shared(p + 6, e, name.length);
    v.setUint32(p + 42, offsets[i] as number, true);
    out.set(name, p + 46);
    p += 46 + name.length;
  });
  v.setUint32(p, END, true);
  v.setUint16(p + 8, entries.length, true);
  v.setUint16(p + 10, entries.length, true);
  v.setUint32(p + 12, p - directory, true);
  v.setUint32(p + 16, directory, true);
  return out;
}
