import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildXlsx, readParts } from "@@/test/helpers/workbook";
import {
  concat,
  crc32,
  deflate,
  inflate,
  readEntry,
  readZip,
  writeZip,
  type ZipEntry,
} from "./zip";

const text = (b: Uint8Array) => new TextDecoder().decode(b);
const sample = () =>
  buildXlsx({
    "xl/a.xml": "<a>" + "hello ".repeat(200) + "</a>",
    "[Content_Types].xml": "<Types/>",
  });

const reason = (run: () => unknown): string | undefined => {
  try {
    run();
  } catch (e) {
    return (e as { file?: { reason: string } }).file?.reason;
  }
  return undefined;
};

/** Offset of the first central directory header. */
const centralAt = (b: Uint8Array): number => {
  const view = new DataView(b.buffer, b.byteOffset);
  return view.getUint32(b.length - 22 + 16, true);
};

const patched = (at: (b: Uint8Array) => number, value: number) => {
  const b = sample().slice();
  b[at(b)] = value;
  return b;
};

describe("zip", () => {
  it("round-trips parts, keeping untouched compressed bytes", async () => {
    const entries = readZip(sample());
    const [a] = entries.filter((e) => e.name === "xl/a.xml") as [ZipEntry];
    const out = await writeZip([
      ...entries,
      { name: "xl/b.xml", content: strToU8("<b/>") },
    ]);
    const again = readZip(out);
    expect(again.map((e) => e.name)).toEqual([
      "[Content_Types].xml",
      "xl/a.xml",
      "xl/b.xml",
    ]);
    expect(again[1]?.data).toEqual(a.data);
    expect(again[1]?.time).toBe(a.time);
    expect(readParts(out)["xl/b.xml"]).toBe("<b/>");
    expect(readParts(out)["xl/a.xml"]).toContain("hello");
  });

  it("reads stored and deflated entries", async () => {
    const bytes = zipSync({
      stored: [strToU8("plain"), { level: 0 }],
      packed: strToU8("x".repeat(100)),
    });
    const [stored, packed] = readZip(bytes) as [ZipEntry, ZipEntry];
    expect([stored.method, packed.method]).toEqual([0, 8]);
    expect(text(await readEntry(stored))).toBe("plain");
    expect((await readEntry(packed)).length).toBe(100);
  });

  it("reads entries with data descriptors and zip64 sizes", async () => {
    const data = await deflate(strToU8("zip64 content"));
    const name = strToU8("a.xml");
    const le = (value: number, width: number) =>
      new Uint8Array(width).map((_, i) =>
        Number((BigInt(value) >> BigInt(8 * i)) & 0xffn),
      );
    const crc = crc32(strToU8("zip64 content"));
    // Local header with bit 3: CRC and sizes are zero and follow the data.
    const local = concat(
      [
        [0x04034b50, 4],
        [45, 2],
        [8, 2],
        [8, 2],
        [0, 4],
        [0, 4],
        [0, 4],
        [0, 4],
        [name.length, 2],
        [0, 2],
      ].map(([v, w]) => le(v as number, w as number)),
    );
    const descriptor = concat([le(0x08074b50, 4), le(crc, 4)]);
    const body = concat([local, name, data, descriptor]);
    const extra = concat([
      le(1, 2),
      le(24, 2),
      le(13, 8),
      le(data.length, 8),
      le(0, 8),
    ]);
    const central = concat([
      ...[
        [0x02014b50, 4],
        [45, 2],
        [45, 2],
        [8, 2],
        [8, 2],
        [0, 4],
        [crc, 4],
        [0xffffffff, 4],
        [0xffffffff, 4],
        [name.length, 2],
        [extra.length, 2],
        [0, 2],
        [0, 2],
        [0, 2],
        [0, 4],
        [0xffffffff, 4],
      ].map(([v, w]) => le(v as number, w as number)),
      name,
      extra,
    ]);
    const end64 = concat([
      le(0x06064b50, 4),
      le(44, 8),
      le(45, 2),
      le(45, 2),
      le(0, 4),
      le(0, 4),
      le(1, 8),
      le(1, 8),
      le(central.length, 8),
      le(body.length, 8),
    ]);
    const locator = concat([
      le(0x07064b50, 4),
      le(0, 4),
      le(body.length + central.length, 8),
      le(1, 4),
    ]);
    const end = concat([
      le(0x06054b50, 4),
      le(0, 4),
      le(0xffff, 2),
      le(0xffff, 2),
      le(0xffffffff, 4),
      le(0xffffffff, 4),
      le(0, 2),
    ]);
    const [entry] = readZip(concat([body, central, end64, locator, end])) as [
      ZipEntry,
    ];
    expect(text(await readEntry(entry))).toBe("zip64 content");
  });

  it.each([
    ["no end record", () => sample().subarray(0, 60)],
    ["a cut-off start", () => sample().subarray(40)],
    ["random bytes", () => new Uint8Array(500).map((_, i) => (i * 7) % 251)],
    ["an empty file", () => new Uint8Array()],
    ["an encrypted entry", () => patched((b) => centralAt(b) + 8, 1)],
    ["another method", () => patched((b) => centralAt(b) + 10, 12)],
    ["over 200 MB unpacked", () => patched((b) => centralAt(b) + 27, 0x7f)],
    [
      "two entries of one name",
      () => {
        const b = zipSync({ aa: strToU8("1"), ab: strToU8("2") });
        const s = Buffer.from(b);
        for (let i = s.indexOf("ab"); i >= 0; i = s.indexOf("ab", i)) {
          b[i + 1] = 0x61;
          s[i + 1] = 0x61;
        }
        return b;
      },
    ],
  ])("refuses %s", (_, make) => {
    expect(reason(() => readZip(make()))).toBe("not-readable");
  });

  it("refuses a part with a wrong CRC or damaged data when it is read", async () => {
    const [first] = readZip(sample()) as [ZipEntry];
    await expect(readEntry({ ...first, crc: 1 })).rejects.toMatchObject({
      file: { reason: "not-readable" },
    });
    await expect(inflate(new Uint8Array([255, 255, 0]))).rejects.toMatchObject({
      file: { reason: "not-readable" },
    });
    // A directory that understates the size stops the inflation.
    await expect(
      inflate(await deflate(new Uint8Array(1000)), 10),
    ).rejects.toMatchObject({ file: { reason: "not-readable" } });
  });

  it("tells a password-protected workbook from another OLE file", () => {
    const ole = (stream: string) => {
      const b = new Uint8Array(1536);
      b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
      const view = new DataView(b.buffer);
      view.setUint16(30, 9, true); // 512-byte sectors
      view.setUint32(48, 1, true); // directory in sector 1
      view.setUint32(76, 0, true); // FAT in sector 0
      view.setUint32(512 + 4, 0xfffffffe, true);
      [...stream].forEach((c, i) =>
        view.setUint16(1024 + 128 + i * 2, c.charCodeAt(0), true),
      );
      return b;
    };
    expect(reason(() => readZip(ole("EncryptedPackage")))).toBe("password");
    expect(reason(() => readZip(ole("Workbook")))).toBe("not-readable");
  });
});
