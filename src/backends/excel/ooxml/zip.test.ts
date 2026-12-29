import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readZip, writeZip, ZipError, type ZipEntry } from "./zip";

/** The first entry of an archive that has one. */
function first(zip: Uint8Array): ZipEntry {
  const [entry] = readZip(zip);
  if (!entry) throw new Error("The archive is empty.");
  return entry;
}

interface Spec {
  name: string;
  data?: Uint8Array;
  method?: number;
  flags?: number;
  /** Bit 3: sizes and CRC are zero in the local header and follow the data. */
  descriptor?: boolean;
  /** Sizes and offset are 0xFFFFFFFF, the real ones are in the zip64 extra. */
  zip64?: boolean;
  crc?: number;
  size?: number;
}

const utf8 = new TextEncoder();
const bytes = (text: string) => utf8.encode(text);

function record(...fields: [size: 2 | 4 | 8, value: number][]): Uint8Array {
  const out = new Uint8Array(fields.reduce((n, [size]) => n + size, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else if (size === 4) view.setUint32(at, value, true);
    else view.setBigUint64(at, BigInt(value), true);
    at += size;
  }
  return out;
}

function join(parts: Uint8Array[]): Uint8Array {
  return new Uint8Array(Buffer.concat(parts));
}

/** A zip as another program might write it. */
function build(specs: Spec[]): Uint8Array {
  const body: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const spec of specs) {
    const data = spec.data ?? new Uint8Array();
    const method = spec.method ?? 8;
    const packed = method === 8 ? new Uint8Array(deflateRawSync(data)) : data;
    const crc = spec.crc ?? crc32(data);
    const size = spec.size ?? data.length;
    const flags = (spec.flags ?? 0x0800) | (spec.descriptor ? 8 : 0);
    const name = bytes(spec.name);
    const local = join([
      record(
        [4, 0x04034b50],
        [2, 20],
        [2, flags],
        [2, method],
        [4, 0x58210000],
        [4, spec.descriptor ? 0 : crc],
        [4, spec.descriptor ? 0 : packed.length],
        [4, spec.descriptor ? 0 : size],
        [2, name.length],
        [2, 0],
      ),
      name,
      packed,
      spec.descriptor
        ? record([4, 0x08074b50], [4, crc], [4, packed.length], [4, size])
        : new Uint8Array(),
    ]);
    const extra = spec.zip64
      ? record([2, 1], [2, 24], [8, size], [8, packed.length], [8, offset])
      : new Uint8Array();
    directory.push(
      record(
        [4, 0x02014b50],
        [2, 45],
        [2, 45],
        [2, flags],
        [2, method],
        [4, 0x58210000],
        [4, crc],
        [4, spec.zip64 ? 0xffffffff : packed.length],
        [4, spec.zip64 ? 0xffffffff : size],
        [2, name.length],
        [2, extra.length],
        [2, 0],
        [2, 0],
        [2, 0],
        [4, 0],
        [4, spec.zip64 ? 0xffffffff : offset],
      ),
      name,
      extra,
    );
    body.push(local);
    offset += local.length;
  }
  const cd = join(directory);
  const end = record(
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, specs.length],
    [2, specs.length],
    [4, cd.length],
    [4, offset],
    [2, 0],
  );
  return join([...body, cd, end]);
}

/** The compressed bytes of each entry, found through the central directory. */
function packedOf(zip: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const out = new Map<string, Uint8Array>();
  let at = view.getUint32(zip.length - 6, true);
  while (view.getUint32(at, true) === 0x02014b50) {
    const length = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const start =
      local +
      30 +
      view.getUint16(local + 26, true) +
      view.getUint16(local + 28, true);
    const name = new TextDecoder().decode(
      zip.subarray(at + 46, at + 46 + nameLength),
    );
    out.set(name, zip.slice(start, start + length));
    at +=
      46 +
      nameLength +
      view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true);
  }
  return out;
}

async function contents(entries: ZipEntry[]): Promise<[string, string][]> {
  const out: [string, string][] = [];
  for (const entry of entries)
    out.push([entry.name, new TextDecoder().decode(await entry.read())]);
  return out;
}

const long = "a row of a worksheet ".repeat(200);

describe("readZip", () => {
  it("reads stored, deflated and empty entries in archive order", async () => {
    const zip = build([
      { name: "z/stored.bin", data: bytes("abc"), method: 0 },
      { name: "a/listy ąę €.xml", data: bytes(long) },
      { name: "empty", method: 0 },
    ]);
    expect(await contents(readZip(zip))).toEqual([
      ["z/stored.bin", "abc"],
      ["a/listy ąę €.xml", long],
      ["empty", ""],
    ]);
  });

  it("reads an entry with a data descriptor", async () => {
    const zip = build([
      { name: "a", data: bytes(long), descriptor: true },
      { name: "b", data: bytes("next"), descriptor: true },
    ]);
    expect(await contents(readZip(zip))).toEqual([
      ["a", long],
      ["b", "next"],
    ]);
  });

  it("reads zip64 sizes from the extra field", async () => {
    const zip = build([
      { name: "a", data: bytes(long), zip64: true },
      { name: "b", data: bytes("next"), zip64: true },
    ]);
    expect(await contents(readZip(zip))).toEqual([
      ["a", long],
      ["b", "next"],
    ]);
  });

  it("does not hand out the archive's own bytes", async () => {
    const zip = build([{ name: "a", data: bytes("abc"), method: 0 }]);
    const entry = first(zip);
    (await entry.read()).fill(0);
    expect(await contents([entry])).toEqual([["a", "abc"]]);
  });

  it("does not hand out the bytes of a Buffer either", async () => {
    const zip = build([{ name: "a", data: bytes("abc"), method: 0 }]);
    const entry = first(Buffer.from(zip));
    (await entry.read()).fill(0);
    expect(await contents([entry])).toEqual([["a", "abc"]]);
  });

  it("refuses a directory with more entries than it counts", () => {
    const zip = build([{ name: "a" }, { name: "b" }]);
    zip[zip.length - 12] = 1;
    expect(() => readZip(zip)).toThrow(ZipError);
  });

  const good = () => build([{ name: "a", data: bytes(long) }]);
  it.each([
    ["plain text", () => bytes("Company,Title\nAcme,Engineer\n".repeat(9))],
    ["nothing", () => new Uint8Array()],
    ["a file cut at the end", () => good().slice(0, -5)],
    ["a file cut at the start", () => good().slice(7)],
    ["an encrypted entry", () => build([{ name: "a", flags: 1 }])],
    ["another method", () => build([{ name: "a", method: 12 }])],
  ])("refuses %s", (_, make) => {
    expect(() => readZip(make())).toThrow(ZipError);
  });

  it.each([
    ["a wrong CRC", { crc: 1 }],
    ["a wrong CRC of a stored entry", { crc: 1, method: 0 }],
    ["an entry that inflates past its declared size", { size: 10 }],
    ["an entry shorter than its declared size", { size: 100_000 }],
  ])("refuses %s when it is read", async (_, spec) => {
    const entry = first(build([{ name: "a", data: bytes(long), ...spec }]));
    await expect(entry.read()).rejects.toThrow(ZipError);
  });

  it("refuses damaged compressed bytes", async () => {
    const zip = build([{ name: "a", data: bytes(long) }]);
    zip.fill(0xff, 31, 35);
    await expect(first(zip).read()).rejects.toThrow(ZipError);
  });

  it("refuses a declared total over 512 MB before inflating", () => {
    const half = 300 * 1024 * 1024;
    const zip = build([
      { name: "a", size: half },
      { name: "b", size: half },
    ]);
    expect(() => readZip(zip)).toThrow(/512 MB/);
  });
});

describe("writeZip", () => {
  it("round-trips new stored, deflated and empty entries", async () => {
    const out = await writeZip([
      { name: "short", data: bytes("x") },
      { name: "długi €.xml", data: bytes(long) },
      { name: "empty", data: new Uint8Array() },
    ]);
    expect(out.length).toBeLessThan(long.length);
    expect(await contents(readZip(out))).toEqual([
      ["short", "x"],
      ["długi €.xml", long],
      ["empty", ""],
    ]);
  });

  it("copies the compressed bytes of an unchanged entry", async () => {
    // Level 1 differs from what CompressionStream makes, so a rewrite shows.
    const source = build([
      { name: "keep ą", data: bytes(long), descriptor: true },
      { name: "change", data: bytes("old"), method: 0 },
    ]);
    const keep = first(source);
    const out = await writeZip([{ name: "change", data: bytes("new") }, keep]);
    expect(packedOf(out).get("keep ą")).toEqual(packedOf(source).get("keep ą"));
    expect(await contents(readZip(out))).toEqual([
      ["change", "new"],
      ["keep ą", long],
    ]);
  });

  it("writes sizes in the local headers and no data descriptor", async () => {
    const source = build([{ name: "a", data: bytes(long), descriptor: true }]);
    const out = await writeZip([
      ...readZip(source),
      { name: "b", data: bytes(long) },
    ]);
    const view = new DataView(out.buffer);
    let at = 0;
    let count = 0;
    while (view.getUint32(at, true) === 0x04034b50) {
      expect(view.getUint16(at + 6, true) & 8).toBe(0);
      expect(view.getUint32(at + 14, true)).toBe(crc32(bytes(long)));
      expect(view.getUint32(at + 22, true)).toBe(long.length);
      at += 30 + view.getUint16(at + 26, true) + view.getUint32(at + 18, true);
      count++;
    }
    expect(count).toBe(2);
    expect(view.getUint32(at, true)).toBe(0x02014b50);
  });

  it("writes the same bytes for the same entries", async () => {
    const entries = [{ name: "a", data: bytes(long) }];
    expect(await writeZip(entries)).toEqual(await writeZip(entries));
  });
});
