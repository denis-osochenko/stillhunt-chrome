// Builds zips byte by byte, so the reader is checked against something other
// than our own writer. Node's zlib is the independent deflate and CRC.
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

export const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

export interface ZipSpec {
  name: string;
  data: string | Uint8Array;
  method?: 0 | 8;
  flags?: number;
  /** Sizes and CRC only after the data and in the central directory. */
  descriptor?: boolean;
  /** Sizes and offset in zip64 extra fields, as some streaming writers do. */
  zip64?: boolean;
  extra?: Uint8Array;
  comment?: string;
  time?: number;
  date?: number;
  crc?: number;
  /** The uncompressed size the directory claims. */
  size?: number;
}

const le = (...fields: [value: number, bytes: number][]): Uint8Array => {
  const out: number[] = [];
  for (const [value, bytes] of fields) {
    let v = BigInt(value);
    for (let i = 0; i < bytes; i++, v >>= 8n) out.push(Number(v & 255n));
  }
  return Uint8Array.from(out);
};

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function buildZip(
  specs: readonly ZipSpec[],
  options: { comment?: string; zip64?: boolean } = {},
): Uint8Array {
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const s of specs) {
    const raw = typeof s.data === "string" ? utf8(s.data) : s.data;
    const method = s.method ?? 8;
    const data = method === 8 ? new Uint8Array(deflateRawSync(raw)) : raw;
    const name = utf8(s.name);
    const flags = (s.flags ?? 0x800) | (s.descriptor ? 8 : 0);
    const crc = s.crc ?? crc32(raw);
    const size = s.size ?? raw.length;
    const extra = s.extra ?? new Uint8Array();
    const comment = utf8(s.comment ?? "");
    const wide = 0xffffffff;
    const localExtra = s.zip64
      ? concat([le([1, 2], [16, 2], [size, 8], [data.length, 8]), extra])
      : extra;
    const centralExtra = s.zip64
      ? concat([
          le([1, 2], [24, 2], [size, 8], [data.length, 8], [offset, 8]),
          extra,
        ])
      : extra;
    const common = (packed: number, unpacked: number, sum: number) =>
      le(
        [20, 2],
        [flags, 2],
        [method, 2],
        [s.time ?? 0x6000, 2],
        [s.date ?? 0x5999, 2],
        [sum, 4],
        [packed, 4],
        [unpacked, 4],
        [name.length, 2],
      );
    const head = concat([
      le([0x04034b50, 4]),
      s.descriptor
        ? common(0, 0, 0)
        : s.zip64
          ? common(wide, wide, crc)
          : common(data.length, size, crc),
      le([localExtra.length, 2]),
      name,
      localExtra,
    ]);
    const tail = s.descriptor
      ? le([0x08074b50, 4], [crc, 4], [data.length, 4], [size, 4])
      : new Uint8Array();
    central.push(
      concat([
        le([0x02014b50, 4], [20, 2]),
        s.zip64 ? common(wide, wide, crc) : common(data.length, size, crc),
        le(
          [centralExtra.length, 2],
          [comment.length, 2],
          [0, 2],
          [0, 2],
          [0, 4],
          [s.zip64 ? wide : offset, 4],
        ),
        name,
        centralExtra,
        comment,
      ]),
    );
    local.push(head, data, tail);
    offset += head.length + data.length + tail.length;
  }
  const directory = concat(central);
  const comment = utf8(options.comment ?? "");
  const count = specs.length;
  const end64 = options.zip64
    ? concat([
        le(
          [0x06064b50, 4],
          [44, 8],
          [45, 2],
          [45, 2],
          [0, 4],
          [0, 4],
          [count, 8],
          [count, 8],
          [directory.length, 8],
          [offset, 8],
        ),
        le([0x07064b50, 4], [0, 4], [offset + directory.length, 8], [1, 4]),
      ])
    : new Uint8Array();
  const end = le(
    [0x06054b50, 4],
    [0, 2],
    [0, 2],
    [options.zip64 ? 0xffff : count, 2],
    [options.zip64 ? 0xffff : count, 2],
    [options.zip64 ? 0xffffffff : directory.length, 4],
    [options.zip64 ? 0xffffffff : offset, 4],
    [comment.length, 2],
  );
  return concat([...local, directory, end64, end, comment]);
}

export interface RawEntry {
  name: string;
  flags: number;
  method: number;
  time: number;
  date: number;
  data: Uint8Array;
  localExtra: Uint8Array;
  centralExtra: Uint8Array;
  comment: Uint8Array;
  content: Uint8Array;
}

/** The entries of a plain (not zip64) zip as stored, checked with zlib. */
export function rawEntries(zip: Uint8Array): RawEntry[] {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (v.getUint32(end, true) !== 0x06054b50) end--;
  let at = v.getUint32(end + 16, true);
  return Array.from({ length: v.getUint16(end + 10, true) }, () => {
    const u16 = (o: number) => v.getUint16(at + o, true);
    const u32 = (o: number) => v.getUint32(at + o, true);
    const [n, e, c, local] = [u16(28), u16(30), u16(32), u32(42)];
    const localName = v.getUint16(local + 26, true);
    const localExtra = v.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    const data = zip.slice(start, start + u32(20));
    const content =
      u16(10) === 8 ? new Uint8Array(inflateRawSync(data)) : data.slice();
    if (crc32(content) !== u32(16) || content.length !== u32(24))
      throw new Error("bad entry");
    const entry = {
      name: new TextDecoder().decode(zip.subarray(at + 46, at + 46 + n)),
      flags: u16(8),
      method: u16(10),
      time: u16(12),
      date: u16(14),
      data,
      localExtra: zip.slice(local + 30 + localName, start),
      centralExtra: zip.slice(at + 46 + n, at + 46 + n + e),
      comment: zip.slice(at + 46 + n + e, at + 46 + n + e + c),
      content,
    };
    at += 46 + n + e + c;
    return entry;
  });
}
