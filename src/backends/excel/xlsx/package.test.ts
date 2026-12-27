import { describe, expect, it } from "vitest";
import { CONTENT_TYPES, Package } from "./package";
import { readZip } from "./zip";

const TYPES = `<Types xmlns="t"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/calcChain.xml" ContentType="calc"/></Types>`;
const rel = (id: string, type: string, target: string, more = "") =>
  `<Relationship Id="${id}" Type="http://x/${type}" Target="${target}"${more}/>`;

const sample = () =>
  Package.create({
    [CONTENT_TYPES]: TYPES,
    "xl/workbook.xml": "<workbook/>",
    "xl/calcChain.xml": "<calcChain/>",
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="r">${rel("rId1", "calcChain", "calcChain.xml")}${rel("rId7", "worksheet", "/xl/a.xml")}${rel("x", "theme", "../th.xml")}${rel("h", "hyperlink", "https://e.com/a b", ' TargetMode="External"')}</Relationships>`,
  });

describe("Package", () => {
  it("resolves relationship targets and keeps addresses as they are", () => {
    expect(
      sample()
        .relationships("xl/workbook.xml")
        .map((r) => [r.id, r.type, r.target, r.external]),
    ).toEqual([
      ["rId1", "calcChain", "xl/calcChain.xml", false],
      ["rId7", "worksheet", "xl/a.xml", false],
      ["x", "theme", "th.xml", false],
      ["h", "hyperlink", "https://e.com/a b", true],
    ]);
    expect(sample().relationships("xl/none.xml")).toEqual([]);
  });

  it("writes only edited parts again; the others keep their bytes", async () => {
    const before = await sample().bytes();
    const p = await Package.open(before);
    expect(p.edited).toBe(false);
    p.root("xl/workbook.xml");
    expect(p.edited).toBe(false);
    p.edit("xl/workbook.xml").set("a", 1);
    const [old, now] = [readZip(before), readZip(await p.bytes())];
    now.forEach((e, i) => {
      const same = e.crc === old[i]?.crc;
      expect(same, e.name).toBe(e.name !== "xl/workbook.xml");
      if (same) expect(e.data).toEqual(old[i]?.data);
    });
  });

  it("finds a part whatever the case of its name", async () => {
    const p = await Package.open(await sample().bytes());
    expect(p.has("/XL/Workbook.xml")).toBe(true);
    expect(() => p.root("xl/gone.xml")).toThrow(
      expect.objectContaining({ code: "FileUnreadable" }),
    );
  });

  it("adds a part with its type, and a relationship with a free ID", () => {
    const p = sample();
    p.add("xl/new.xml", "new", "<n/>");
    expect(p.relate("xl/workbook.xml", "worksheet", "xl/new.xml")).toBe("rId5");
    expect(p.contentTypes()).toContain("new");
    expect(p.relationships("xl/workbook.xml").at(-1)).toMatchObject({
      type: "worksheet",
      target: "xl/new.xml",
    });
    expect(p.relate("xl/new.xml", "hyperlink", "https://e.com", true)).toBe(
      "rId1",
    );
    expect(p.relationships("xl/new.xml")[0]?.external).toBe(true);
  });

  it("removes a part with its type and relationship", () => {
    const p = sample();
    p.remove("xl/calcChain.xml", "xl/workbook.xml");
    expect(p.has("xl/calcChain.xml")).toBe(false);
    expect(p.contentTypes()).not.toContain("calc");
    expect(p.relationships("xl/workbook.xml").map((r) => r.id)).toEqual([
      "rId7",
      "x",
      "h",
    ]);
  });
});
