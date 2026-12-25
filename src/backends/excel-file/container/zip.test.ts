import { describe, expect, it } from "vitest";
import {
  ZipError,
  crc32,
  deflateEntry,
  inflateEntry,
  readZip,
  writeZip,
  type ZipEntry,
} from "./zip";

const enc = new TextEncoder();
const dec = new TextDecoder();

function stored(name: string, content: string): ZipEntry {
  const data = enc.encode(content);
  return {
    name,
    method: 0,
    crc: crc32(data),
    size: data.length,
    data,
    time: 0,
    date: 0x21,
  };
}

/** Copies the archive and lets `fn` change the copy. */
function patched(bytes: Uint8Array, fn: (v: DataView) => void): Uint8Array {
  const copy = bytes.slice();
  fn(new DataView(copy.buffer));
  return copy;
}

/** The first central directory header of an archive written by writeZip (no comment). */
function centralAt(bytes: Uint8Array): number {
  return new DataView(bytes.buffer).getUint32(bytes.length - 22 + 16, true);
}

/** The entry at `i`; fails the test when there is none. */
function entryAt(list: readonly ZipEntry[], i: number): ZipEntry {
  const entry = list[i];
  if (!entry) throw new Error(`no entry ${i}`);
  return entry;
}

function errorOf(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error("no error was thrown");
}

/** A deflated-style archive by hand: sizes live in a data descriptor after the data. */
function descriptorZip(name: string, content: string): Uint8Array {
  const nameBytes = enc.encode(name);
  const data = enc.encode(content);
  const crc = crc32(data);
  const local = 30 + nameBytes.length;
  const cd = 46 + nameBytes.length;
  const out = new Uint8Array(local + data.length + 16 + cd + 22);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x04034b50, true);
  v.setUint16(4, 20, true);
  v.setUint16(6, 0x0008, true);
  v.setUint16(26, nameBytes.length, true);
  out.set(nameBytes, 30);
  let p = local;
  out.set(data, p);
  p += data.length;
  v.setUint32(p, 0x08074b50, true);
  v.setUint32(p + 4, crc, true);
  v.setUint32(p + 8, data.length, true);
  v.setUint32(p + 12, data.length, true);
  p += 16;
  const cdStart = p;
  v.setUint32(p, 0x02014b50, true);
  v.setUint16(p + 4, 20, true);
  v.setUint16(p + 6, 20, true);
  v.setUint16(p + 8, 0x0008, true);
  v.setUint32(p + 16, crc, true);
  v.setUint32(p + 20, data.length, true);
  v.setUint32(p + 24, data.length, true);
  v.setUint16(p + 28, nameBytes.length, true);
  out.set(nameBytes, p + 46);
  p += cd;
  v.setUint32(p, 0x06054b50, true);
  v.setUint16(p + 8, 1, true);
  v.setUint16(p + 10, 1, true);
  v.setUint32(p + 12, cd, true);
  v.setUint32(p + 16, cdStart, true);
  return out;
}

describe("crc32", () => {
  it("matches the check value of CRC-32 (IEEE)", () => {
    expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
  });
});

describe("zip round trip", () => {
  it("keeps stored and deflated entries, non-ASCII names and their order", async () => {
    const entries = [
      stored("plain.txt", "stored text"),
      await deflateEntry("xl/Ünïcode/名前.xml", enc.encode("<a>".repeat(200))),
      await deflateEntry("empty.bin", new Uint8Array()),
    ];
    const back = readZip(writeZip(entries));
    expect(back.map((e) => e.name)).toEqual([
      "plain.txt",
      "xl/Ünïcode/名前.xml",
      "empty.bin",
    ]);
    expect(back.map((e) => e.method)).toEqual([0, 8, 8]);
    expect(back.map((e) => e.data)).toEqual(entries.map((e) => e.data));
    expect(back.map((e) => e.crc)).toEqual(entries.map((e) => e.crc));
    expect(back.map((e) => e.size)).toEqual([11, 600, 0]);
    expect(dec.decode(await inflateEntry(entryAt(back, 0)))).toBe(
      "stored text",
    );
    expect(dec.decode(await inflateEntry(entryAt(back, 1)))).toBe(
      "<a>".repeat(200),
    );
    expect(await inflateEntry(entryAt(back, 2))).toEqual(new Uint8Array());
  });

  it("marks every name as UTF-8 with flag bit 11", () => {
    const bytes = writeZip([stored("名.txt", "x")]);
    const cd = centralAt(bytes);
    const flags = new DataView(bytes.buffer).getUint16(cd + 8, true);
    expect(flags & 0x0800).toBe(0x0800);
    expect(flags & 0x0001).toBe(0);
  });

  it("finds the end record when a comment follows it", async () => {
    const bytes = writeZip([stored("a.txt", "hello")]);
    const comment = enc.encode("archive comment");
    const withComment = new Uint8Array(bytes.length + comment.length);
    withComment.set(bytes);
    withComment.set(comment, bytes.length);
    new DataView(withComment.buffer).setUint16(
      bytes.length - 2,
      comment.length,
      true,
    );
    const entry = entryAt(readZip(withComment), 0);
    expect(entry.name).toBe("a.txt");
    expect(dec.decode(await inflateEntry(entry))).toBe("hello");
  });

  it("reads sizes and CRC from the central directory when a data descriptor follows the data", async () => {
    const entry = entryAt(readZip(descriptorZip("word.txt", "abc")), 0);
    expect(entry.name).toBe("word.txt");
    expect(entry.size).toBe(3);
    expect(entry.crc).toBe(crc32(enc.encode("abc")));
    expect(dec.decode(await inflateEntry(entry))).toBe("abc");
  });
});

describe("readZip refusals", () => {
  it("refuses bytes with no end record", () => {
    expect(() =>
      readZip(enc.encode("not a zip file at all, nothing here")),
    ).toThrow(ZipError);
    expect(() => readZip(new Uint8Array())).toThrow(ZipError);
  });

  it("refuses a cut-off file", () => {
    const bytes = writeZip([stored("a.txt", "hello world")]);
    expect(() => readZip(bytes.slice(0, bytes.length - 10))).toThrow(ZipError);
  });

  it("refuses a central directory that runs past the end of the file", () => {
    const bytes = writeZip([stored("a.txt", "hello")]);
    const cut = patched(bytes, (v) =>
      v.setUint32(bytes.length - 22 + 16, bytes.length + 100, true),
    );
    expect(() => readZip(cut)).toThrow(ZipError);
  });

  it("refuses a local header that runs past the end of the file", () => {
    const bytes = writeZip([stored("a.txt", "hello")]);
    const cd = centralAt(bytes);
    const cut = patched(bytes, (v) =>
      v.setUint32(cd + 42, bytes.length + 500, true),
    );
    expect(() => readZip(cut)).toThrow(ZipError);
  });

  it("refuses zip64 archives by the locator record", () => {
    const bytes = writeZip([stored("a.txt", "hello")]);
    const eocd = bytes.length - 22;
    const out = new Uint8Array(bytes.length + 20);
    out.set(bytes.subarray(0, eocd));
    new DataView(out.buffer).setUint32(eocd, 0x07064b50, true);
    out.set(bytes.subarray(eocd), eocd + 20);
    expect(() => readZip(out)).toThrow(ZipError);
  });

  it("refuses zip64 archives by the 0xFFFF and 0xFFFFFFFF markers", () => {
    const bytes = writeZip([stored("a.txt", "hello")]);
    const entriesMarked = patched(bytes, (v) =>
      v.setUint16(bytes.length - 22 + 10, 0xffff, true),
    );
    expect(() => readZip(entriesMarked)).toThrow(ZipError);
    const offsetMarked = patched(bytes, (v) =>
      v.setUint32(bytes.length - 22 + 16, 0xffffffff, true),
    );
    expect(() => readZip(offsetMarked)).toThrow(ZipError);
  });

  it("refuses a compression method other than stored or deflated", () => {
    const bytes = writeZip([stored("a.txt", "hello")]);
    const cd = centralAt(bytes);
    const bzip = patched(bytes, (v) => v.setUint16(cd + 10, 12, true));
    expect(() => readZip(bzip)).toThrow(ZipError);
  });

  it("refuses more than 10,000 entries", () => {
    const bytes = writeZip([stored("a.txt", "hello")]);
    const many = patched(bytes, (v) =>
      v.setUint16(bytes.length - 22 + 10, 10001, true),
    );
    expect(() => readZip(many)).toThrow(ZipError);
  });

  it("refuses more than 300 MB of declared content", () => {
    const bytes = writeZip([stored("a.txt", "hello")]);
    const cd = centralAt(bytes);
    const big = patched(bytes, (v) =>
      v.setUint32(cd + 24, 300 * 1024 * 1024 + 1, true),
    );
    expect(() => readZip(big)).toThrow(ZipError);
  });

  it("refuses an encrypted entry, marked as encrypted", () => {
    const bytes = writeZip([stored("a.txt", "hello")]);
    const cd = centralAt(bytes);
    const locked = patched(bytes, (v) => v.setUint16(cd + 8, 0x0801, true));
    const error = errorOf(() => readZip(locked));
    expect(error).toBeInstanceOf(ZipError);
    expect((error as ZipError).encrypted).toBe(true);
  });

  it("does not mark an ordinary error as encrypted", () => {
    expect(new ZipError("x").encrypted).toBe(false);
  });
});

describe("inflateEntry", () => {
  it("refuses an entry whose CRC does not match", async () => {
    const entry = entryAt(readZip(writeZip([stored("a.txt", "hello")])), 0);
    await expect(
      inflateEntry({ ...entry, crc: (entry.crc + 1) >>> 0 }),
    ).rejects.toBeInstanceOf(ZipError);
  });

  it("refuses an entry whose size does not match", async () => {
    const entry = entryAt(readZip(writeZip([stored("a.txt", "hello")])), 0);
    await expect(
      inflateEntry({ ...entry, size: entry.size + 1 }),
    ).rejects.toBeInstanceOf(ZipError);
  });

  it("refuses deflated bytes that are not deflate data", async () => {
    const junk: ZipEntry = {
      name: "junk.bin",
      method: 8,
      crc: 0,
      size: 5,
      data: new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff]),
      time: 0,
      date: 0x21,
    };
    await expect(inflateEntry(junk)).rejects.toBeInstanceOf(ZipError);
  });
});
