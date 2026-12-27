import { describe, expect, it } from "vitest";
import { crc32, pack, readZip, unpack, writeZip, type ZipEntry } from "./zip";

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

const sample = async () =>
  writeZip([
    await pack("a.xml", bytes("<a/>".repeat(500)), 0x21),
    await pack("папка/b.xml", bytes(""), 0x21),
  ]);

describe("zip", () => {
  it("computes the standard CRC", () => {
    expect(crc32(bytes("123456789"))).toBe(0xcbf43926);
  });

  it("reads back what it wrote, with names and dates", async () => {
    const entries = readZip(await sample());
    expect(entries.map((e) => e.name)).toEqual(["a.xml", "папка/b.xml"]);
    expect(entries[0]?.time).toBe(0x21);
    expect(text(await unpack(entries[0] as ZipEntry))).toBe("<a/>".repeat(500));
    expect(text(await unpack(entries[1] as ZipEntry))).toBe("");
  });

  it("copies an entry as the same compressed bytes", async () => {
    const [a] = readZip(await sample());
    const [again] = readZip(writeZip([a as ZipEntry]));
    expect(again?.data).toEqual(a?.data);
  });

  it("reads a stored entry", async () => {
    const data = bytes("plain");
    const e: ZipEntry = {
      name: "p",
      method: 0,
      crc: crc32(data),
      size: data.length,
      time: 0,
      data,
    };
    const [back] = readZip(writeZip([e]));
    expect(text(await unpack(back as ZipEntry))).toBe("plain");
  });

  it("refuses bytes that are no zip, a cut file and a damaged entry", async () => {
    const good = await sample();
    const unreadable = expect.objectContaining({ code: "FileUnreadable" });
    expect(() => readZip(bytes("hello"))).toThrow(unreadable);
    expect(() => readZip(new Uint8Array())).toThrow(unreadable);
    expect(() => readZip(good.slice(0, good.length - 30))).toThrow(unreadable);
    const [entry] = readZip(good);
    const e = entry as ZipEntry;
    await expect(unpack({ ...e, crc: e.crc ^ 1 })).rejects.toEqual(unreadable);
    await expect(unpack({ ...e, data: e.data.slice(2) })).rejects.toEqual(
      unreadable,
    );
  });
});
