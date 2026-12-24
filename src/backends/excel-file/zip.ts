/**
 * A pure TypeScript ZIP reader and writer for `.xlsx` packages (HLD §6).
 * xlsx files are ZIP archives; only the parts the extension rewrites are
 * recompressed, everything else is copied byte for byte by the workbook layer.
 * Stored (method 0) and raw-DEFLATE (method 8) entries are supported, which
 * covers every file Excel and Google Sheets write.
 */

/** One decompressed archive part. */
export interface ZipPart {
  name: string;
  bytes: Uint8Array;
}

/** One part to write: `bytes` are the uncompressed contents. */
export interface ZipEntry {
  name: string;
  bytes: Uint8Array;
}

/** What went wrong with an archive; the backend layer maps it to a TrackerError. */
export class ZipError extends Error {
  constructor(
    readonly reason: "corrupt" | "unsupported" | "encrypted",
    message: string,
  ) {
    super(message);
  }
}

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
/** Fixed modification time (2026-01-01 00:00) so output is reproducible. */
const DOS_TIME = 0;
const DOS_DATE = (46 << 9) | (1 << 5) | 1;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

/** CRC-32 of `bytes`, the checksum every ZIP entry carries. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    const entry = CRC_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff];
    c = (entry ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const textDecoder = new TextDecoder("utf-8");

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** True for a legacy Office container (an encrypted or .xls file), not a ZIP. */
export function isOfficeContainer(bytes: Uint8Array): boolean {
  const magic = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  return magic.every((b, i) => bytes[i] === b);
}

/** True when `needle` occurs in `haystack`. */
function contains(haystack: Uint8Array, needle: Uint8Array): boolean {
  if (needle.length > haystack.length) return false;
  for (let p = 0; p + needle.length <= haystack.length; p++) {
    let hit = true;
    for (let i = 0; i < needle.length; i++)
      if (haystack[p + i] !== needle[i]) {
        hit = false;
        break;
      }
    if (hit) return true;
  }
  return false;
}

/**
 * A legacy Office container is a password-protected workbook — its "Encrypted
 * Package" stream marks one, and stream names live in UTF-16LE inside the
 * container — or not a workbook at all. The first gets the §4.4 password
 * refusal, the second the unreadable one (PRD §4.4).
 */
function officeContainerError(bytes: Uint8Array): ZipError {
  const marker = Uint8Array.from(
    [..."EncryptedPackage"].flatMap((ch) => [ch.charCodeAt(0), 0]),
  );
  return contains(bytes, marker)
    ? new ZipError("encrypted", "The container holds an encrypted package")
    : new ZipError("corrupt", "Not a ZIP archive");
}

interface CentralEntry {
  name: string;
  method: number;
  crc: number;
  compSize: number;
  localOffset: number;
  encrypted: boolean;
}

function findEocd(bytes: Uint8Array): number {
  const v = view(bytes);
  const floor = Math.max(0, bytes.length - 22 - 0xffff);
  for (let p = bytes.length - 22; p >= floor; p--)
    if (v.getUint32(p, true) === SIG_EOCD) return p;
  throw new ZipError("corrupt", "No ZIP end-of-central-directory record");
}

function readCentral(bytes: Uint8Array): CentralEntry[] {
  const v = view(bytes);
  const eocd = findEocd(bytes);
  const count = v.getUint16(eocd + 10, true);
  let offset = v.getUint32(eocd + 16, true);
  if (count === 0xffff || offset === 0xffffffff)
    throw new ZipError("unsupported", "ZIP64 archives are not supported");
  const entries: CentralEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (offset + 46 > bytes.length || v.getUint32(offset, true) !== SIG_CENTRAL)
      throw new ZipError("corrupt", "Broken ZIP central directory");
    const flags = v.getUint16(offset + 8, true);
    entries.push({
      name: textDecoder.decode(
        bytes.subarray(
          offset + 46,
          offset + 46 + v.getUint16(offset + 28, true),
        ),
      ),
      method: v.getUint16(offset + 10, true),
      crc: v.getUint32(offset + 16, true),
      compSize: v.getUint32(offset + 20, true),
      localOffset: v.getUint32(offset + 42, true),
      encrypted: (flags & 1) !== 0,
    });
    offset +=
      46 +
      v.getUint16(offset + 28, true) +
      v.getUint16(offset + 30, true) +
      v.getUint16(offset + 32, true);
  }
  return entries;
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([compressed as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Decompress every entry of an archive, verifying each CRC-32. */
export async function readZip(bytes: Uint8Array): Promise<ZipPart[]> {
  if (isOfficeContainer(bytes)) throw officeContainerError(bytes);
  const parts: ZipPart[] = [];
  for (const entry of readCentral(bytes)) {
    if (entry.encrypted)
      throw new ZipError("encrypted", `ZIP entry "${entry.name}" is encrypted`);
    const v = view(bytes);
    if (
      entry.localOffset + 30 > bytes.length ||
      v.getUint32(entry.localOffset, true) !== SIG_LOCAL
    )
      throw new ZipError("corrupt", `Broken local header for "${entry.name}"`);
    const nameLen = v.getUint16(entry.localOffset + 26, true);
    const extraLen = v.getUint16(entry.localOffset + 28, true);
    const start = entry.localOffset + 30 + nameLen + extraLen;
    const raw = bytes.subarray(start, start + entry.compSize);
    let data: Uint8Array;
    if (entry.method === 0) data = raw.slice();
    else if (entry.method === 8) {
      try {
        data = await inflateRaw(raw);
      } catch {
        // A broken DEFLATE stream is a broken archive, not a crash (PRD §4.4).
        throw new ZipError(
          "corrupt",
          `"${entry.name}" could not be decompressed`,
        );
      }
    } else
      throw new ZipError(
        "unsupported",
        `ZIP entry "${entry.name}" uses compression method ${entry.method}`,
      );
    if (crc32(data) !== entry.crc)
      throw new ZipError("corrupt", `"${entry.name}" failed its CRC-32 check`);
    parts.push({ name: entry.name, bytes: data });
  }
  return parts;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function putU16(v: DataView, offset: number, value: number): void {
  v.setUint16(offset, value, true);
}

function putU32(v: DataView, offset: number, value: number): void {
  v.setUint32(offset, value, true);
}

/** Build a ZIP archive: every entry is raw-DEFLATE compressed. */
export async function writeZip(entries: ZipEntry[]): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const data = await deflateRaw(entry.bytes);
    const crc = crc32(entry.bytes);
    const local = new Uint8Array(30 + name.length);
    const lv = view(local);
    putU32(lv, 0, SIG_LOCAL);
    putU16(lv, 4, 20);
    putU16(lv, 6, 0);
    putU16(lv, 8, 8);
    putU16(lv, 10, DOS_TIME);
    putU16(lv, 12, DOS_DATE);
    putU32(lv, 14, crc);
    putU32(lv, 18, data.length);
    putU32(lv, 22, entry.bytes.length);
    putU16(lv, 26, name.length);
    local.set(name, 30);
    locals.push(local, data);
    const central = new Uint8Array(46 + name.length);
    const cv = view(central);
    putU32(cv, 0, SIG_CENTRAL);
    putU16(cv, 4, 20);
    putU16(cv, 6, 20);
    putU16(cv, 8, 0);
    putU16(cv, 10, 8);
    putU16(cv, 12, DOS_TIME);
    putU16(cv, 14, DOS_DATE);
    putU32(cv, 16, crc);
    putU32(cv, 20, data.length);
    putU32(cv, 24, entry.bytes.length);
    putU16(cv, 28, name.length);
    putU32(cv, 42, offset);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const centralSize = centrals.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(offset + centralSize + 22);
  let at0 = 0;
  for (const chunk of locals) {
    out.set(chunk, at0);
    at0 += chunk.length;
  }
  let at = offset;
  for (const c of centrals) {
    out.set(c, at);
    at += c.length;
  }
  const ev = view(out);
  putU32(ev, at, SIG_EOCD);
  putU16(ev, at + 4, 0);
  putU16(ev, at + 6, 0);
  putU16(ev, at + 8, entries.length);
  putU16(ev, at + 10, entries.length);
  putU32(ev, at + 12, centralSize);
  putU32(ev, at + 16, offset);
  putU16(ev, at + 20, 0);
  return out;
}
