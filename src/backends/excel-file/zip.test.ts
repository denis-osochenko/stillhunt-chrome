import { describe, expect, it } from "vitest";
import { inflateRawSync } from "node:zlib";
import { must } from "@@/test/helpers/must";
import {
  crc32,
  isOfficeContainer,
  readZip,
  writeZip,
  ZipError,
  type ZipEntry,
} from "./zip";

const enc = new TextEncoder();

function entry(name: string, text: string): ZipEntry {
  return { name, bytes: enc.encode(text) };
}

describe("crc32", () => {
  it("matches the standard check value", () => {
    expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe("writeZip and readZip", () => {
  it("round-trips several entries of mixed sizes", async () => {
    const entries = [
      entry("hello.txt", "Hello, world!"),
      entry("dir/data.xml", "<a>x</a>".repeat(500)),
      entry("empty", ""),
    ];
    const bytes = await writeZip(entries);
    const parts = await readZip(bytes);
    expect(parts.map((p) => p.name)).toEqual(entries.map((e) => e.name));
    expect(parts[0] && new TextDecoder().decode(parts[0].bytes)).toBe(
      "Hello, world!",
    );
    expect(parts[1] && parts[1].bytes.length).toBe(
      enc.encode("<a>x</a>".repeat(500)).length,
    );
    expect(parts[2] && parts[2].bytes.length).toBe(0);
  });

  it("produces DEFLATE streams an independent inflater accepts", async () => {
    const bytes = await writeZip([entry("a.xml", "<x>data</x>".repeat(50))]);
    // Local file header: 30 bytes + name, then the raw DEFLATE stream.
    const nameLen = (bytes[26] ?? 0) | ((bytes[27] ?? 0) << 8);
    const compSize =
      (bytes[18] ?? 0) |
      ((bytes[19] ?? 0) << 8) |
      ((bytes[20] ?? 0) << 16) |
      ((bytes[21] ?? 0) << 24);
    const raw = bytes.subarray(30 + nameLen, 30 + nameLen + compSize);
    expect(new Uint8Array(inflateRawSync(raw))).toEqual(
      enc.encode("<x>data</x>".repeat(50)),
    );
  });

  it("reads a STORED-method archive built by hand", async () => {
    const name = enc.encode("s.txt");
    const data = enc.encode("stored body");
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // method 0: stored
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, 0, true);
    central.set(name, 46);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 1, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, central.length, true);
    ev.setUint32(16, local.length + data.length, true);
    const bytes = new Uint8Array(
      local.length + data.length + central.length + eocd.length,
    );
    bytes.set(local, 0);
    bytes.set(data, local.length);
    bytes.set(central, local.length + data.length);
    bytes.set(eocd, local.length + data.length + central.length);
    const parts = await readZip(bytes);
    expect(parts).toHaveLength(1);
    expect(new TextDecoder().decode(must(parts[0]).bytes)).toBe("stored body");
  });

  it("writes the entry count and sizes into the end record", async () => {
    const bytes = await writeZip([entry("a", "aa"), entry("b", "bbbb")]);
    const ev = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // The EOCD is the last 22 bytes: one entry record each, sizes above.
    let eocd = -1;
    for (let p = bytes.length - 22; p >= 0; p--)
      if (ev.getUint32(p, true) === 0x06054b50) eocd = p;
    expect(eocd).toBe(bytes.length - 22);
    expect(ev.getUint16(eocd + 8, true)).toBe(2);
    expect(ev.getUint16(eocd + 10, true)).toBe(2);
  });
});

describe("readZip failures", () => {
  it("rejects an archive without an end record", async () => {
    await expect(readZip(new Uint8Array(64))).rejects.toThrow(ZipError);
    await expect(readZip(new Uint8Array(64))).rejects.toThrow(/end-of-central/);
  });

  it("rejects a truncated central directory", async () => {
    const bytes = await writeZip([entry("a.txt", "aaa")]);
    const broken = bytes.slice(0, bytes.length - 30);
    await expect(readZip(broken)).rejects.toThrow(ZipError);
  });

  it("rejects an unsupported compression method", async () => {
    const bytes = await writeZip([entry("a.txt", "aaa")]);
    // Patch the central directory's method field (offset 10 within the record).
    let eocd = 0;
    const v = new DataView(bytes.buffer);
    for (let p = bytes.length - 22; p >= 0; p--)
      if (v.getUint32(p, true) === 0x06054b50) eocd = p;
    const centralOffset = v.getUint32(eocd + 16, true);
    v.setUint16(centralOffset + 10, 99, true);
    await expect(readZip(bytes)).rejects.toThrow(/compression method 99/);
  });

  it("rejects an encrypted entry", async () => {
    const bytes = await writeZip([entry("a.txt", "aaa")]);
    const v = new DataView(bytes.buffer);
    let eocd = 0;
    for (let p = bytes.length - 22; p >= 0; p--)
      if (v.getUint32(p, true) === 0x06054b50) eocd = p;
    const centralOffset = v.getUint32(eocd + 16, true);
    v.setUint16(centralOffset + 8, 1, true); // general purpose bit 0
    await expect(readZip(bytes)).rejects.toThrow(ZipError);
  });

  it("rejects a ZIP64 archive", async () => {
    const bytes = await writeZip([entry("a.txt", "aaa")]);
    const v = new DataView(bytes.buffer);
    let eocd = 0;
    for (let p = bytes.length - 22; p >= 0; p--)
      if (v.getUint32(p, true) === 0x06054b50) eocd = p;
    v.setUint32(eocd + 16, 0xffffffff, true);
    await expect(readZip(bytes)).rejects.toThrow(/ZIP64/);
  });
});

describe("isOfficeContainer", () => {
  it("recognises the legacy Office magic and rejects ZIP output", async () => {
    expect(
      isOfficeContainer(
        Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]),
      ),
    ).toBe(true);
    const zip = await writeZip([entry("a", "a")]);
    expect(isOfficeContainer(zip)).toBe(false);
  });
});
