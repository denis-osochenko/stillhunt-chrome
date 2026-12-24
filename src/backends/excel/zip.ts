/**
 * The zip container of an .xlsx, read and written with the platform's own
 * deflate streams. A part that is not changed is copied as its stored bytes,
 * so saving never re-encodes what is not ours.
 */

/** The bytes are not a zip we can read whole. */
export class ZipError extends Error {}

interface Entry {
  /** The name as stored in the archive. */
  name: string;
  method: number;
  crc: number;
  size: number;
  /** The stored (usually deflated) bytes. */
  raw: Uint8Array;
  time: number;
  date: number;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const STORED = 0;
const DEFLATED = 8;
const ENCRYPTED = 1;
const UTF8 = 0x0800;
/** 1980-01-01, the zip epoch: a new part carries no real time. */
const EPOCH_DATE = 0x21;
/** More unpacked bytes than any real tracker: refuse instead of exhausting the worker. */
const MAX_UNPACKED = 400 * 1024 * 1024;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes)
    c = ((CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8)) >>> 0;
  return (c ^ 0xffffffff) >>> 0;
}

async function through(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const body = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(stream as unknown as TransformStream<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(body).arrayBuffer());
}

const view = (b: Uint8Array): DataView =>
  new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Where the end-of-central-directory record starts; it may be followed by a comment. */
function findEnd(v: DataView): number {
  const last = v.byteLength - 22;
  for (let i = last; i >= 0 && i >= last - 0xffff; i--)
    if (v.getUint32(i, true) === END) return i;
  throw new ZipError("no end record");
}

/** Part names compare without case, with `/` between folders and none in front. */
const keyOf = (name: string): string =>
  name.replace(/\\/g, "/").replace(/^\//, "").toLowerCase();

/** An archive in memory: read a part, replace it, add or remove one, write it all out. */
export class Zip {
  private readonly entries = new Map<string, Entry>();

  static read(bytes: Uint8Array): Zip {
    try {
      return Zip.parse(bytes);
    } catch (e) {
      if (e instanceof RangeError) throw new ZipError("cut off");
      throw e;
    }
  }

  private static parse(bytes: Uint8Array): Zip {
    const zip = new Zip();
    const v = view(bytes);
    const end = findEnd(v);
    const count = v.getUint16(end + 10, true);
    let at = v.getUint32(end + 16, true);
    if (count === 0xffff || at === 0xffffffff) throw new ZipError("zip64");
    const utf8 = new TextDecoder();
    let unpacked = 0;
    for (let n = 0; n < count; n++) {
      if (v.getUint32(at, true) !== CENTRAL) throw new ZipError("bad entry");
      const flags = v.getUint16(at + 8, true);
      const method = v.getUint16(at + 10, true);
      const packed = v.getUint32(at + 20, true);
      const size = v.getUint32(at + 24, true);
      const nameLength = v.getUint16(at + 28, true);
      const local = v.getUint32(at + 42, true);
      const name = utf8.decode(bytes.subarray(at + 46, at + 46 + nameLength));
      if (flags & ENCRYPTED) throw new ZipError("encrypted entry");
      if (method !== STORED && method !== DEFLATED)
        throw new ZipError("unknown compression");
      unpacked += size;
      if (unpacked > MAX_UNPACKED) throw new ZipError("too large");
      if (v.getUint32(local, true) !== LOCAL) throw new ZipError("bad header");
      const start =
        local +
        30 +
        v.getUint16(local + 26, true) +
        v.getUint16(local + 28, true);
      if (start + packed > bytes.length) throw new ZipError("cut off");
      zip.entries.set(keyOf(name), {
        name,
        method,
        crc: v.getUint32(at + 16, true),
        size,
        raw: bytes.subarray(start, start + packed),
        time: v.getUint16(at + 12, true),
        date: v.getUint16(at + 14, true),
      });
      at +=
        46 +
        nameLength +
        v.getUint16(at + 30, true) +
        v.getUint16(at + 32, true);
    }
    return zip;
  }

  has(name: string): boolean {
    return this.entries.has(keyOf(name));
  }

  /** Stored names, in archive order; a folder entry is left out. */
  names(): string[] {
    return [...this.entries.values()]
      .map((e) => e.name.replace(/\\/g, "/").replace(/^\//, ""))
      .filter((n) => !n.endsWith("/"));
  }

  /** The part's bytes, checked against its checksum. */
  async bytes(name: string): Promise<Uint8Array> {
    const e = this.entries.get(keyOf(name));
    if (e === undefined) throw new ZipError(`missing part ${name}`);
    let data = e.raw;
    if (e.method === DEFLATED)
      try {
        data = await through(e.raw, new DecompressionStream("deflate-raw"));
      } catch {
        throw new ZipError(`damaged part ${name}`);
      }
    if (data.length !== e.size || crc32(data) !== e.crc)
      throw new ZipError(`damaged part ${name}`);
    return data;
  }

  /** Adds or replaces a part. */
  async set(name: string, data: Uint8Array): Promise<void> {
    const old = this.entries.get(keyOf(name));
    this.entries.set(keyOf(name), {
      name: old?.name ?? name,
      method: DEFLATED,
      crc: crc32(data),
      size: data.length,
      raw: await through(data, new CompressionStream("deflate-raw")),
      time: old?.time ?? 0,
      date: old?.date ?? EPOCH_DATE,
    });
  }

  delete(name: string): void {
    this.entries.delete(keyOf(name));
  }

  toBytes(): Uint8Array {
    const encoder = new TextEncoder();
    const items = [...this.entries.values()].map((e) => ({
      e,
      name: encoder.encode(e.name),
    }));
    const total = items.reduce(
      (n, { e, name }) => n + 30 + 46 + 2 * name.length + e.raw.length,
      22,
    );
    const out = new Uint8Array(total);
    const v = view(out);
    const offsets: number[] = [];
    let at = 0;
    /** The fields the local and the central header share, from "flags" on. */
    const shared = (p: number, e: Entry, nameLength: number): void => {
      v.setUint16(p, UTF8, true);
      v.setUint16(p + 2, e.method, true);
      v.setUint16(p + 4, e.time, true);
      v.setUint16(p + 6, e.date, true);
      v.setUint32(p + 8, e.crc, true);
      v.setUint32(p + 12, e.raw.length, true);
      v.setUint32(p + 16, e.size, true);
      v.setUint16(p + 20, nameLength, true);
    };
    for (const { e, name } of items) {
      offsets.push(at);
      v.setUint32(at, LOCAL, true);
      v.setUint16(at + 4, 20, true);
      shared(at + 6, e, name.length);
      out.set(name, at + 30);
      out.set(e.raw, at + 30 + name.length);
      at += 30 + name.length + e.raw.length;
    }
    const directory = at;
    items.forEach(({ e, name }, i) => {
      v.setUint32(at, CENTRAL, true);
      v.setUint16(at + 4, 20, true);
      v.setUint16(at + 6, 20, true);
      shared(at + 8, e, name.length);
      v.setUint32(at + 42, offsets[i] as number, true);
      out.set(name, at + 46);
      at += 46 + name.length;
    });
    v.setUint32(at, END, true);
    v.setUint16(at + 8, items.length, true);
    v.setUint16(at + 10, items.length, true);
    v.setUint32(at + 12, at - directory, true);
    v.setUint32(at + 16, directory, true);
    return out;
  }
}
