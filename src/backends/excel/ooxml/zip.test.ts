import { describe, expect, it } from "vitest";
import { WorkbookError } from "./errors";
import { crc32, ZipArchive } from "./zip";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array | undefined): string => new TextDecoder().decode(b);

async function sample(): Promise<Uint8Array> {
  const zip = new ZipArchive();
  await zip.set("a.xml", enc("<a>" + "x".repeat(500) + "</a>"));
  await zip.set("dir/b.bin", new Uint8Array([1, 2, 3]));
  return zip.toBytes();
}

const problemOf = (bytes: Uint8Array): string => {
  try {
    ZipArchive.read(bytes);
  } catch (e) {
    return e instanceof WorkbookError ? e.problem : "other";
  }
  return "none";
};

describe("ZipArchive", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(enc("123456789"))).toBe(0xcbf43926);
  });

  it("reads back what it wrote, in order, ignoring case in names", async () => {
    const zip = ZipArchive.read(await sample());
    expect(zip.names()).toEqual(["a.xml", "dir/b.bin"]);
    expect(dec(await zip.get("A.XML"))).toContain("xxx");
    expect([...((await zip.get("dir/b.bin")) ?? [])]).toEqual([1, 2, 3]);
    expect(await zip.get("missing")).toBeUndefined();
  });

  it("writes an unchanged archive back byte for byte", async () => {
    const bytes = await sample();
    expect(ZipArchive.read(bytes).toBytes()).toEqual(bytes);
  });

  it("replaces an entry in place and deletes entries", async () => {
    const zip = ZipArchive.read(await sample());
    await zip.set("A.xml", enc("new"));
    expect(zip.names()).toEqual(["a.xml", "dir/b.bin"]);
    zip.delete("dir/b.bin");
    const again = ZipArchive.read(zip.toBytes());
    expect(again.names()).toEqual(["a.xml"]);
    expect(dec(await again.get("a.xml"))).toBe("new");
  });

  it("refuses what is not a whole zip file", async () => {
    const bytes = await sample();
    expect(problemOf(enc("not a zip"))).toBe("unreadable");
    expect(problemOf(new Uint8Array())).toBe("unreadable");
    expect(problemOf(bytes.slice(0, -30))).toBe("unreadable");
    expect(problemOf(bytes.slice(40))).toBe("unreadable");
  });

  it("refuses an entry whose content does not match its checksum", async () => {
    const zip = new ZipArchive();
    await zip.set("a.xml", enc("hello hello hello"));
    const bytes = zip.toBytes();
    bytes[14] = 0; // the local header copy is not used
    const at = bytes.length - 22 - 46 - 5 + 16;
    bytes[at] = (bytes[at] as number) ^ 0xff;
    await expect(ZipArchive.read(bytes).get("a.xml")).rejects.toMatchObject({
      problem: "unreadable",
    });
  });

  describe("a damaged archive", () => {
    const NAME = "a.xml";
    /** One entry, with a number of its directory record (or, from the end, of the last record) overwritten. */
    async function patched(at: number, value: number, wide = true) {
      const zip = new ZipArchive();
      await zip.set(NAME, enc("hello hello hello hello"));
      const bytes = zip.toBytes();
      const record = bytes.length - 22 - 46 - NAME.length;
      const view = new DataView(bytes.buffer);
      if (wide) view.setUint32(record + at, value, true);
      else view.setUint16(record + at, value, true);
      return bytes;
    }
    const END = 46 + NAME.length;

    it.each([
      ["a directory record with a wrong mark", 0, 7, true],
      ["an entry that is not where the directory says", 42, 1, true],
      ["an entry longer than the file", 20, 1_000_000, true],
      ["one that would unpack to gigabytes", 24, 0x7fffffff, true],
      ["the 64-bit format", END + 10, 0xffff, false],
    ])("is refused when it is read: %s", async (_, at, value, wide) => {
      expect(problemOf(await patched(at, value, wide))).toBe("unreadable");
    });

    it.each([
      ["an unknown compression", 10, 12, false],
      ["more content than announced", 24, 3, true],
      ["less content than announced", 24, 500, true],
    ])("is refused when the entry is used: %s", async (_, at, value, wide) => {
      const zip = ZipArchive.read(await patched(at, value, wide));
      await expect(zip.get(NAME)).rejects.toMatchObject({
        problem: "unreadable",
      });
    });

    it("is refused when the compressed bytes are broken", async () => {
      const bytes = await patched(4, 20, false);
      bytes.fill(0xff, 30 + NAME.length, 30 + NAME.length + 4);
      await expect(ZipArchive.read(bytes).get(NAME)).rejects.toMatchObject({
        problem: "unreadable",
      });
    });

    it("is refused when two entries have one name", async () => {
      const zip = new ZipArchive();
      await zip.set("a", enc("1"));
      await zip.set("b", enc("2"));
      const bytes = zip.toBytes();
      bytes[bytes.length - 22 - 1] = "A".charCodeAt(0);
      expect(problemOf(bytes)).toBe("unreadable");
    });
  });

  it("reports encrypted entries as a password", async () => {
    const zip = new ZipArchive();
    await zip.set("a", enc("x"));
    const bytes = zip.toBytes();
    const central = bytes.length - 22 - 47;
    bytes[central + 8] = 1;
    expect(problemOf(bytes)).toBe("password");
  });
});
