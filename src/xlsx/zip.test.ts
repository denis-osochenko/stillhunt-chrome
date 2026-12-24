import { describe, expect, it } from "vitest";
import { FIXTURE_NAMES, fixture } from "@@/test/fakes/excel/workbook";
import { crc32 } from "./crc32";
import { XlsxError, type XlsxErrorKind } from "./errors";
import {
  budget,
  packEntry,
  readEntry,
  readZip,
  writeZip,
  MAX_ENTRIES,
  type ZipEntry,
} from "./zip";

const utf8 = new TextEncoder();
const text = async (e: ZipEntry) =>
  new TextDecoder().decode(await readEntry(e, budget()));

async function kindOf(fn: () => unknown): Promise<XlsxErrorKind | "none"> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof XlsxError) return e.kind;
    throw e;
  }
  return "none";
}

const archive = async (name = "a.txt", body = "hello hello hello") =>
  writeZip([await packEntry(name, utf8.encode(body))]);

/** A stored entry with a data descriptor and zip64 end records, written by hand. */
function zip64WithDescriptor(): Uint8Array {
  const name = utf8.encode("s.txt");
  const data = utf8.encode("stored");
  const crc = crc32(data);
  const le = (size: number, ...values: [number, number][]): Uint8Array => {
    const out = new Uint8Array(size);
    const v = new DataView(out.buffer);
    for (const [at, value] of values) v.setUint32(at, value, true);
    return out;
  };
  const local = le(30, [0, 0x04034b50]);
  const lv = new DataView(local.buffer);
  lv.setUint16(6, 8, true); // data descriptor: sizes are zero here
  lv.setUint16(26, name.length, true);
  const descriptor = le(16, [0, 0x08074b50], [4, crc], [8, 6], [12, 6]);
  const central = le(46, [0, 0x02014b50], [16, crc]);
  const cv = new DataView(central.buffer);
  cv.setUint16(8, 8, true);
  cv.setUint16(28, name.length, true);
  cv.setUint16(30, 28, true);
  cv.setUint32(20, 0xffffffff, true);
  cv.setUint32(24, 0xffffffff, true);
  cv.setUint32(42, 0xffffffff, true);
  const extra = le(28, [4, 6], [12, 6], [20, 0]);
  new DataView(extra.buffer).setUint16(0, 1, true);
  new DataView(extra.buffer).setUint16(2, 24, true);
  const dirAt = local.length + name.length + data.length + descriptor.length;
  const dirSize = central.length + name.length + extra.length;
  const end64 = le(56, [0, 0x06064b50], [32, 1], [40, dirSize], [48, dirAt]);
  const locator = le(20, [0, 0x07064b50], [8, dirAt + dirSize], [16, 1]);
  const end = le(22, [0, 0x06054b50], [16, 0xffffffff]);
  new DataView(end.buffer).setUint16(10, 0xffff, true);
  const chunks = [
    local,
    name,
    data,
    descriptor,
    central,
    name,
    extra,
    end64,
    locator,
    end,
  ];
  return Uint8Array.from(chunks.flatMap((c) => [...c]));
}

describe("zip", () => {
  it.each(FIXTURE_NAMES)(
    "%s: a round trip keeps every entry's compressed bytes",
    async (name) => {
      const before = readZip(await fixture(name));
      const after = readZip(writeZip(before));
      expect(after.map((e) => e.name)).toEqual(before.map((e) => e.name));
      for (const [i, e] of after.entries())
        expect(e.compressed).toEqual(before[i]?.compressed);
    },
  );

  it("reads stored entries, data descriptors and zip64, and writes plain headers", async () => {
    const [entry] = readZip(zip64WithDescriptor());
    expect(entry?.method).toBe(0);
    expect(await text(entry as ZipEntry)).toBe("stored");
    const written = writeZip([entry as ZipEntry]);
    const v = new DataView(written.buffer);
    expect(v.getUint16(6, true) & 8).toBe(0);
    expect(v.getUint32(18, true)).toBe(6);
    expect(await text(readZip(written)[0] as ZipEntry)).toBe("stored");
  });

  it("keeps UTF-8 names", async () => {
    const [e] = readZip(await archive("xl/Звіт ✓.xml"));
    expect(e?.name).toBe("xl/Звіт ✓.xml");
  });

  it("refuses a bad CRC and a truncated archive as corrupt", async () => {
    const [e] = readZip(await archive());
    const bad = { ...(e as ZipEntry), crc: 1 };
    expect(await kindOf(() => readEntry(bad, budget()))).toBe("corrupt");
    const bytes = await archive();
    expect(await kindOf(() => readZip(bytes.subarray(0, 30)))).toBe("corrupt");
    const broken = { ...(e as ZipEntry), compressed: utf8.encode("\xff\xff") };
    expect(await kindOf(() => readEntry(broken, budget()))).toBe("corrupt");
  });

  it("caps the entry count and the inflated size, whatever the header says", async () => {
    const one = await packEntry("a", new Uint8Array(1));
    const many = writeZip(Array.from({ length: MAX_ENTRIES + 1 }, () => one));
    expect(await kindOf(() => readZip(many))).toBe("tooLarge");
    const big = await packEntry("big", new Uint8Array(5000));
    const lying = { ...big, size: 1 };
    expect(await kindOf(() => readEntry(lying, budget(4000)))).toBe("tooLarge");
    const spent = budget(6000);
    await readEntry(big, spent);
    expect(await kindOf(() => readEntry(big, spent))).toBe("tooLarge");
  });

  it("tells an encrypted workbook, another compound file and a PDF apart", async () => {
    const compound = (stream: string) => {
      const out = new Uint8Array(1024);
      out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
      out.set(
        [...stream].flatMap((c) => [c.charCodeAt(0), 0]),
        512,
      );
      return out;
    };
    expect(await kindOf(() => readZip(compound("EncryptedPackage")))).toBe(
      "encrypted",
    );
    expect(await kindOf(() => readZip(compound("Workbook")))).toBe("notZip");
    const pdf = utf8.encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");
    expect(await kindOf(() => readZip(pdf))).toBe("notZip");
    const [e] = readZip(await archive());
    const locked = { ...(e as ZipEntry), encrypted: true };
    expect(await kindOf(() => readEntry(locked, budget()))).toBe("encrypted");
  });
});
