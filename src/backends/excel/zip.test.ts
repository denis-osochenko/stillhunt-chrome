import { describe, expect, it } from "vitest";
import {
  deflateEntry,
  inflate,
  readZip,
  writeZip,
  ZipEncryptedError,
  ZipError,
  type ZipEntry,
} from "./zip";

const bytes = (s: string) => new TextEncoder().encode(s);
const archive = async () =>
  writeZip([
    await deflateEntry("a.xml", bytes("hello ".repeat(100))),
    await deflateEntry("ü.xml", bytes("ü")),
  ]);

describe("zip", () => {
  it("reads back what it wrote, with names in UTF-8", async () => {
    const entries = readZip(await archive()) as [ZipEntry, ZipEntry];
    expect(entries.map((e) => e.name)).toEqual(["a.xml", "ü.xml"]);
    const first = await inflate(entries[0]);
    expect(new TextDecoder().decode(first)).toBe("hello ".repeat(100));
  });

  it("copies untouched entries without recompressing them", async () => {
    const source = await archive();
    expect(writeZip(readZip(source))).toEqual(source);
  });

  it("refuses a damaged part", async () => {
    const [entry] = readZip(await archive()) as [ZipEntry];
    await expect(inflate({ ...entry, crc: 1 })).rejects.toThrow(ZipError);
  });

  it("refuses what is not a ZIP, a truncated one and an encrypted one", async () => {
    expect(() => readZip(bytes("Company,Title\n"))).toThrow(ZipError);
    const source = await archive();
    expect(() => readZip(source.subarray(30))).toThrow(ZipError);
    const locked = source.slice();
    const view = new DataView(locked.buffer);
    const directory = view.getUint32(locked.length - 6, true);
    view.setUint16(directory + 8, 1, true);
    expect(() => readZip(locked)).toThrow(ZipEncryptedError);
  });
});
