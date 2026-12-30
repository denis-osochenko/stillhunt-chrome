import { describe, expect, it } from "vitest";
import { unzip } from "@@/test/helpers/check-xlsx";
import { makeZip } from "@@/test/fakes/excel/zip";
import { OoxmlError } from "./error";
import {
  crc32,
  MAX_UNPACKED,
  packEntry,
  readZip,
  unpack,
  writeZip,
  type ZipEntry,
} from "./zip";

const text = (b: Uint8Array): string => new TextDecoder().decode(b);
const budget = () => ({ left: MAX_UNPACKED });
const NOW = new Date(2026, 11, 22, 14, 5, 10);
const long = "abc ".repeat(200);

function kindOf(run: () => unknown): string {
  try {
    run();
  } catch (e) {
    if (e instanceof OoxmlError) return e.kind;
    throw e;
  }
  return "none";
}
const kindOfAsync = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  return e instanceof OoxmlError ? `${e.kind} ${e.what ?? ""}`.trim() : "none";
};

describe("crc32", () => {
  it("is the usual check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
});

describe("readZip", () => {
  it("reads stored and deflated entries, also behind a comment", async () => {
    const entries = readZip(
      makeZip(
        [
          { name: "a.xml", data: long },
          { name: "b/é.xml", data: "x", stored: true },
          { name: "c.xml", data: long, descriptor: true },
        ],
        { comment: "made by hand" },
      ),
    );
    expect(entries.map((e) => [e.name, e.method])).toEqual([
      ["a.xml", 8],
      ["b/é.xml", 0],
      ["c.xml", 8],
    ]);
    const all = await Promise.all(entries.map((e) => unpack(e, budget())));
    expect(all.map(text)).toEqual([long, "x", long]);
  });

  it("passes over an end signature in the comment that claims more than is there", () => {
    // The signature, the fields of an end record, and a comment length beyond the file.
    const fake = `PK\u0005\u0006${"\u0001".repeat(18)}`;
    const entries = readZip(
      makeZip([{ name: "a.xml", data: "x" }], { comment: `see ${fake} here` }),
    );
    expect(entries.map((e) => e.name)).toEqual(["a.xml"]);
  });

  it.each([
    ["no end record", () => new TextEncoder().encode("plain text, not a zip!")],
    ["too short", () => new Uint8Array(3)],
    ["two disks", () => makeZip([{ name: "a", data: "" }], { disk: 1 })],
    ["ZIP64", () => makeZip([{ name: "a", data: "" }], { count: 0xffff })],
    ["an encrypted entry", () => makeZip([{ name: "a", data: "x", flags: 1 }])],
    ["another method", () => makeZip([{ name: "a", data: "x", method: 12 }])],
    [
      "names equal but for case",
      () =>
        makeZip([
          { name: "A.xml", data: "" },
          { name: "a.xml", data: "" },
        ]),
    ],
    ["a name with ..", () => makeZip([{ name: "xl/../a", data: "" }])],
    ["a leading slash", () => makeZip([{ name: "/a", data: "" }])],
    [
      "an old .xls",
      () => new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, ...new Array(600).fill(0)]),
    ],
  ])("refuses %s as unreadable", (_, make) => {
    expect(kindOf(() => readZip(make()))).toBe("unreadable");
  });

  it("knows a workbook with a password", () => {
    const name = Buffer.from("EncryptedPackage", "utf16le");
    const bytes = Buffer.concat([
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0]),
      Buffer.alloc(508),
      name,
      Buffer.alloc(64),
    ]);
    expect(kindOf(() => readZip(new Uint8Array(bytes)))).toBe("password");
  });

  it("refuses a checksum that does not match and damaged data", async () => {
    const [bad] = readZip(makeZip([{ name: "a", data: "x", crc: 1 }]));
    expect(await kindOfAsync(unpack(bad as ZipEntry, budget()))).toMatch(
      /^unreadable/,
    );
    const [e] = readZip(makeZip([{ name: "a", data: long }]));
    const broken = { ...(e as ZipEntry), raw: new Uint8Array([7, 7, 7, 7]) };
    expect(await kindOfAsync(unpack(broken, budget()))).toMatch(/^unreadable/);
  });

  it("stops while unpacking when there is too much data, whatever the directory says", async () => {
    const [e] = readZip(
      makeZip([{ name: "a", data: "0".repeat(5_000_000), size: 10 }]),
    );
    expect(await kindOfAsync(unpack(e as ZipEntry, { left: 100_000 }))).toBe(
      "unsupported too much data",
    );
    const [s] = readZip(makeZip([{ name: "a", data: "12345", stored: true }]));
    expect(await kindOfAsync(unpack(s as ZipEntry, { left: 4 }))).toBe(
      "unsupported too much data",
    );
  });

  it("refuses more than 10,000 entries", () => {
    expect(
      kindOf(() =>
        readZip(makeZip([{ name: "a", data: "" }], { count: 10_001 })),
      ),
    ).toBe("unsupported");
  });
});

describe("writeZip", () => {
  it("keeps the order and the data, method, time and flags of untouched entries", async () => {
    const source = makeZip([
      { name: "a.xml", data: long },
      { name: "b.png", data: "png", stored: true },
      { name: "c.xml", data: long, descriptor: true },
    ]);
    const before = readZip(source);
    const changed = await packEntry(
      "b.png",
      new TextEncoder().encode("new ".repeat(50)),
      NOW,
    );
    const out = writeZip([
      before[0] as ZipEntry,
      changed,
      before[2] as ZipEntry,
    ]);
    const after = readZip(out);
    expect(after.map((e) => e.name)).toEqual(["a.xml", "b.png", "c.xml"]);
    expect(after[0]).toEqual(before[0]);
    expect(after[2]).toEqual(before[2]);
    expect(after[1]).toMatchObject({ method: 8, flags: 0x800 });
    // The judge that does not use this module agrees.
    expect(unzip(out).get("b.png")?.toString()).toBe("new ".repeat(50));
    expect(unzip(out).get("c.xml")?.toString()).toBe(long);
  });

  it("stores content that does not get smaller and writes the time", async () => {
    const e = await packEntry("a", new TextEncoder().encode("x"), NOW);
    expect(e.method).toBe(0);
    expect([e.date >> 9, (e.date >> 5) & 15, e.date & 31]).toEqual([
      46, 12, 22,
    ]);
    expect([e.time >> 11, (e.time >> 5) & 63]).toEqual([14, 5]);
  });
});
