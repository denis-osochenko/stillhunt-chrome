import { describe, expect, it } from "vitest";
import { crc32, Zip, ZipError } from "./zip";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array): string => new TextDecoder().decode(b);

async function sample(): Promise<Uint8Array> {
  const zip = new Zip();
  await zip.set("a.txt", enc("alpha"));
  await zip.set("dir/ünï.txt", enc("beta".repeat(1000)));
  return zip.toBytes();
}

describe("Zip", () => {
  it("knows the CRC-32 check value", () => {
    expect(crc32(enc("123456789"))).toBe(0xcbf43926);
  });

  it("reads back what it wrote, names compared without case", async () => {
    const zip = Zip.read(await sample());
    expect(zip.names()).toEqual(["a.txt", "dir/ünï.txt"]);
    expect(dec(await zip.bytes("A.TXT"))).toBe("alpha");
    expect((await zip.bytes("dir/ünï.txt")).length).toBe(4000);
    expect(zip.has("/a.txt")).toBe(true);
    expect(zip.has("b.txt")).toBe(false);
  });

  it("keeps the stored bytes of a part that did not change", async () => {
    const before = await sample();
    const zip = Zip.read(before);
    expect(zip.toBytes()).toEqual(before);
    await zip.set("a.txt", enc("changed"));
    zip.delete("dir/ünï.txt");
    const after = Zip.read(zip.toBytes());
    expect(after.names()).toEqual(["a.txt"]);
    expect(dec(await after.bytes("a.txt"))).toBe("changed");
  });

  it("refuses what is not a whole zip", async () => {
    const good = await sample();
    expect(() => Zip.read(enc("hello"))).toThrow(ZipError);
    expect(() => Zip.read(new Uint8Array())).toThrow(ZipError);
    expect(() => Zip.read(good.slice(0, -30))).toThrow(ZipError);
    expect(() => Zip.read(good.slice(200))).toThrow(ZipError);
  });

  it("refuses a part whose content does not match its checksum", async () => {
    const bytes = await sample();
    bytes[35 + 2] = (bytes[35 + 2] ?? 0) ^ 0xff; // inside the first part
    await expect(Zip.read(bytes).bytes("a.txt")).rejects.toThrow(ZipError);
    await expect(Zip.read(bytes).bytes("none")).rejects.toThrow(ZipError);
  });

  it("refuses an encrypted or unknown entry", async () => {
    const at = (b: Uint8Array): number => {
      for (let i = 0; i < b.length; i++)
        if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 1) return i;
      throw new Error("no directory");
    };
    const encrypted = await sample();
    encrypted[at(encrypted) + 8] = 1;
    expect(() => Zip.read(encrypted)).toThrow("encrypted");
    const odd = await sample();
    odd[at(odd) + 10] = 12;
    expect(() => Zip.read(odd)).toThrow("compression");
  });
});
