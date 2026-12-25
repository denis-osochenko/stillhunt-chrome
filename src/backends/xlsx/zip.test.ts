import { describe, expect, it } from "vitest";
import { buildZip, concat, rawEntries, utf8 } from "@@/test/helpers/xlsx";
import { readZip, writeZip, ZipError } from "./zip";

const text = (b: Uint8Array | undefined) => new TextDecoder().decode(b);
const sheet = "<worksheet>" + "<row/>".repeat(200) + "</worksheet>";
const sample = () =>
  buildZip(
    [
      { name: "a.xml", data: sheet },
      { name: "b.bin", data: Uint8Array.of(0, 255, 7), method: 0 },
      {
        name: "Üü/č 😀.xml",
        data: "<u/>",
        descriptor: true,
        extra: Uint8Array.of(0x55, 0x54, 1, 0, 9),
        comment: "entry note",
        time: 0x1234,
        date: 0x4321,
      },
    ],
    { comment: "archive comment PK\x05\x06 inside" },
  );
const changes = (o: Record<string, string | null>) =>
  new Map(Object.entries(o).map(([k, v]) => [k, v === null ? null : utf8(v)]));

describe("zip.ts reading", () => {
  it("reads stored, deflated and descriptor entries in directory order", async () => {
    const zip = await readZip(sample());
    expect(zip.names()).toEqual(["a.xml", "b.bin", "Üü/č 😀.xml"]);
    expect(text(zip.read("a.xml"))).toBe(sheet);
    expect(zip.read("b.bin")).toEqual(Uint8Array.of(0, 255, 7));
    expect(text(zip.read("Üü/č 😀.xml"))).toBe("<u/>");
    expect(zip.read("missing")).toBeUndefined();
  });

  it("reads zip64 records with small values", async () => {
    const bytes = buildZip([{ name: "a", data: "hello", zip64: true }], {
      zip64: true,
    });
    expect(text((await readZip(bytes)).read("a"))).toBe("hello");
  });

  it("does not depend on the caller's buffer afterwards", async () => {
    const bytes = sample();
    const zip = await readZip(bytes);
    bytes.fill(0);
    const out = await readZip(await writeZip(zip, new Map()));
    expect(text(out.read("a.xml"))).toBe(sheet);
  });

  it.each([
    [
      "random bytes",
      Uint8Array.from({ length: 500 }, (_, i) => (i * 97) % 251),
    ],
    ["nothing", new Uint8Array()],
    ["a cut end", sample().slice(0, -5)],
    ["a cut start", sample().slice(10)],
    ["a cut middle", concat([sample().slice(0, 40), sample().slice(60)])],
    ["a wrong CRC", buildZip([{ name: "a", data: "x", crc: 1 }])],
    ["an encrypted entry", buildZip([{ name: "a", data: "x", flags: 1 }])],
    [
      "a name twice",
      buildZip([
        { name: "a", data: "1" },
        { name: "a", data: "2" },
      ]),
    ],
    [
      "more data than declared",
      buildZip([{ name: "a", data: "x".repeat(100), size: 5 }]),
    ],
    ["less data than declared", buildZip([{ name: "a", data: "x", size: 5 }])],
    [
      "a zip64 size over 4 GB",
      buildZip([{ name: "a", data: "x", zip64: true, size: 2 ** 32 }]),
    ],
  ])("throws ZipError on %s", async (_, bytes) => {
    await expect(readZip(bytes)).rejects.toThrow(ZipError);
  });

  it("refuses more than 256 MB of inflated data in total", async () => {
    const size = 200 * 1024 * 1024;
    const bytes = buildZip([
      { name: "a", data: "x", size },
      { name: "b", data: "x", size },
    ]);
    await expect(readZip(bytes)).rejects.toThrow(/256 MB/);
  });

  it("throws ZipError on broken deflate data", async () => {
    const bytes = buildZip([{ name: "a", data: sheet }]);
    bytes[31] = 0xff;
    bytes[32] = 0xff;
    await expect(readZip(bytes)).rejects.toThrow(ZipError);
  });
});

describe("zip.ts writing", () => {
  it("copies unchanged entries verbatim", async () => {
    const source = sample();
    const out = await writeZip(await readZip(source), new Map());
    const before = rawEntries(source);
    const after = rawEntries(out);
    // The data descriptor is folded into the header.
    expect(after).toEqual(before.map((e) => ({ ...e, flags: e.flags & ~8 })));
    expect(text(out.subarray(-32))).toContain("inside");
  });

  it("drops the zip64 extra it no longer needs and keeps the others", async () => {
    const extra = Uint8Array.of(0x55, 0x54, 1, 0, 9);
    const source = buildZip(
      [{ name: "a", data: "hello", zip64: true, extra }],
      { zip64: true },
    );
    const [entry] = rawEntries(
      await writeZip(await readZip(source), new Map()),
    );
    expect(entry?.localExtra).toEqual(extra);
    expect(entry?.centralExtra).toEqual(extra);
  });

  it("replaces in place, removes and appends", async () => {
    const zip = await readZip(sample());
    const out = await writeZip(
      zip,
      changes({ "new/ž.xml": "<n/>", "b.bin": null, "a.xml": sheet + "!" }),
    );
    const entries = rawEntries(out);
    expect(entries.map((e) => e.name)).toEqual([
      "a.xml",
      "Üü/č 😀.xml",
      "new/ž.xml",
    ]);
    expect(entries.map((e) => text(e.content))).toEqual([
      sheet + "!",
      "<u/>",
      "<n/>",
    ]);
    expect(entries[0]?.method).toBe(8);
    expect((entries[2]?.flags ?? 0) & 0x800).toBe(0x800);
    expect((await readZip(out)).names()).toHaveLength(3);
  });

  it("builds an archive from nothing", async () => {
    const out = await writeZip(null, changes({ a: "1", gone: null, b: "" }));
    const zip = await readZip(out);
    expect(zip.names()).toEqual(["a", "b"]);
    expect(text(zip.read("a"))).toBe("1");
    expect(zip.read("b")).toEqual(new Uint8Array());
  });
});
