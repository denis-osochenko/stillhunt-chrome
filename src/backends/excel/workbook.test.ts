import { describe, expect, it } from "vitest";
import { buildXlsx } from "@@/test/helpers/xlsx";
import { Workbook } from "./workbook";
import { Zip } from "./zip";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const code = (bytes: Uint8Array): Promise<string> =>
  Workbook.open(bytes).then(
    () => "opened",
    (e: { code: string }) => e.code,
  );

/** The OLE container Excel uses, with a directory entry of this name. */
function ole(stream: string): Uint8Array {
  const b = new Uint8Array(1536);
  b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  [...stream].forEach((c, i) => (b[1024 + i * 2] = c.charCodeAt(0)));
  return b;
}

const book = (): Promise<Uint8Array> =>
  buildXlsx({ sheets: [{ name: "One" }, { name: "Two" }] });

async function without(part: string): Promise<Uint8Array> {
  const zip = Zip.read(await book());
  zip.delete(part);
  return zip.toBytes();
}

describe("Workbook.open", () => {
  it("tells a password from an old or foreign file", async () => {
    expect(await code(ole("EncryptedPackage"))).toBe("FilePassword");
    expect(await code(ole("Workbook"))).toBe("FileUnreadable");
  });

  it("refuses what is not a whole workbook", async () => {
    expect(await code(await book())).toBe("opened");
    expect(await code(enc("a,b,c"))).toBe("FileUnreadable");
    expect(await code(new Uint8Array())).toBe("FileUnreadable");
    expect(await code((await book()).slice(0, 700))).toBe("FileUnreadable");
    for (const part of [
      "_rels/.rels",
      "xl/workbook.xml",
      "[Content_Types].xml",
    ])
      expect(await code(await without(part)), part).toBe("FileUnreadable");
    const zip = Zip.read(await book());
    await zip.set("xl/workbook.xml", enc("<document/>"));
    expect(await code(zip.toBytes())).toBe("FileUnreadable");
    await zip.set("xl/workbook.xml", enc("<workbook><sheets/></workbook>"));
    expect(await code(zip.toBytes())).toBe("FileUnreadable");
  });
});

describe("Workbook", () => {
  it("takes the Tracker tab, else the first", async () => {
    const wb = await Workbook.open(await book());
    expect(wb.mainSheet().name).toBe("One");
    const other = await Workbook.open(
      await buildXlsx({ sheets: [{ name: "One" }, { name: "TRACKER " }] }),
    );
    expect(other.mainSheet().index).toBe(1);
  });

  it("numbers an added tab past the ones there are", async () => {
    const wb = await Workbook.open(await book());
    const info = await wb.addSheet(
      "Three",
      (await wb.tree(wb.mainSheet().part)).clone(),
    );
    expect(info).toEqual({
      name: "Three",
      part: "xl/worksheets/sheet3.xml",
      index: 2,
    });
    const back = await Workbook.open(await wb.save());
    expect(back.sheets.map((s) => s.part)).toEqual([
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
      "xl/worksheets/sheet3.xml",
    ]);
    expect(await back.source("xl/workbook.xml")).toContain(
      '<sheet name="Three" sheetId="3" r:id="rId5"/>',
    );
  });
});
