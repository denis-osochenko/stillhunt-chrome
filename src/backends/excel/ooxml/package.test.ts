import { describe, expect, it } from "vitest";
import { XlsxPackage, resolveTarget } from "./package";
import { ZipArchive } from "./zip";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const MAIN =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";

async function bytes(over: Record<string, string | null> = {}) {
  const parts: Record<string, string | null> = {
    "[Content_Types].xml": `<Types xmlns="t"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${MAIN}"/></Types>`,
    "_rels/.rels":
      '<Relationships xmlns="r"><Relationship Id="rId1" Type="http://x/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": "<workbook/>",
    ...over,
  };
  const zip = new ZipArchive();
  for (const [name, text] of Object.entries(parts))
    if (text !== null) await zip.set(name, enc(text));
  return zip.toBytes();
}

describe("XlsxPackage", () => {
  it("resolves targets against the part they belong to", () => {
    expect(resolveTarget("xl/workbook.xml", "worksheets/s.xml")).toBe(
      "xl/worksheets/s.xml",
    );
    expect(resolveTarget("xl/worksheets/s.xml", "../comments1.xml")).toBe(
      "xl/comments1.xml",
    );
    expect(resolveTarget("xl/workbook.xml", "/xl/styles.xml")).toBe(
      "xl/styles.xml",
    );
  });

  it("finds the workbook and writes only what changed", async () => {
    const pkg = await XlsxPackage.open(await bytes());
    const part = pkg.workbookPart();
    expect(part).toBe("xl/workbook.xml");
    expect(pkg.dirty).toBe(false);
    pkg.addPart("xl/new.xml", "text/new", "<n/>");
    const id = pkg.addRel(part, "http://x/new", "new.xml");
    expect(id).toBe("rId1");
    const again = await XlsxPackage.open(await pkg.save());
    expect(again.contentType("xl/new.xml")).toBe("text/new");
    expect(again.rels(part)).toEqual([
      { id: "rId1", kind: "new", target: "xl/new.xml", external: false },
    ]);
    again.removeRel(part, "rId1");
    again.removePart("xl/new.xml");
    const last = await XlsxPackage.open(await again.save());
    expect(last.has("xl/new.xml")).toBe(false);
    expect(last.contentType("xl/new.xml")).toBe("application/xml");
    expect(last.rels(part)).toEqual([]);
  });

  it("reads UTF-16 parts", async () => {
    const zip = ZipArchive.read(await bytes());
    const text = "\ufeff<workbook a='é'/>";
    const data = new Uint8Array(text.length * 2);
    [...text].forEach((c, i) => {
      data[i * 2] = c.charCodeAt(0) & 255;
      data[i * 2 + 1] = c.charCodeAt(0) >> 8;
    });
    await zip.set("xl/workbook.xml", data);
    const pkg = await XlsxPackage.open(zip.toBytes());
    expect(pkg.xml("xl/workbook.xml").get("a")).toBe("é");
  });

  it("tells a password from an old Office file", async () => {
    const ole = new Uint8Array(2048);
    ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    await expect(XlsxPackage.open(ole)).rejects.toMatchObject({
      problem: "unreadable",
    });
    [..."EncryptedPackage"].forEach((c, i) => {
      ole[1024 + i * 2] = c.charCodeAt(0);
    });
    await expect(XlsxPackage.open(ole)).rejects.toMatchObject({
      problem: "password",
    });
  });

  it("refuses macros and files that are not workbooks", async () => {
    const types = (type: string): string =>
      `<Types xmlns="t"><Override PartName="/xl/workbook.xml" ContentType="${type}"/></Types>`;
    const open = async (over: Record<string, string | null>) =>
      (await XlsxPackage.open(await bytes(over))).workbookPart();
    await expect(
      open({
        "[Content_Types].xml": types(
          "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
        ),
      }),
    ).rejects.toMatchObject({ problem: "content", what: "macros" });
    await expect(
      open({ "[Content_Types].xml": types("application/msword") }),
    ).rejects.toMatchObject({ problem: "unreadable" });
    await expect(open({ "_rels/.rels": null })).rejects.toMatchObject({
      problem: "unreadable",
    });
    await expect(open({ "[Content_Types].xml": null })).rejects.toMatchObject({
      problem: "unreadable",
    });
  });
});
