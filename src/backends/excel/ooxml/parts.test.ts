import { describe, expect, it } from "vitest";
import { makeXlsx, simpleXlsx } from "@@/test/helpers/xlsx";
import { ensureChild, Parts } from "./parts";
import { parseXml, serializeXml } from "./xml";
import { readZip, writeZip } from "./zip";

const load = async (bytes: Uint8Array) => Parts.load(readZip(bytes));
const book = () => simpleXlsx({ sheets: [{ title: "A", rowsXml: "" }] });
const text = async (parts: Parts, name: string) => {
  const zip = await writeZip(parts.zipEntries());
  const entry = readZip(zip).find((e) => e.name === name);
  return entry && new TextDecoder().decode(await entry.read());
};

describe("Parts", () => {
  it("finds targets by kind, from the package and from a part", async () => {
    const parts = await load(await book());
    expect(parts.related("", "officeDocument")).toEqual([
      { id: "rId1", path: "xl/workbook.xml" },
    ]);
    expect(parts.related("xl/workbook.xml", "worksheet")[0]?.path).toBe(
      "xl/worksheets/sheet1.xml",
    );
    expect(parts.related("xl/workbook.xml", "theme")).toEqual([]);
    expect(parts.changed).toBe(false);
  });

  it("resolves absolute, parent, encoded and other-case targets and skips external ones", async () => {
    const rel = (id: string, target: string, mode = "") =>
      `<Relationship Id="${id}" Type="x/k" Target="${target}"${mode}/>`;
    const parts = await load(
      await makeXlsx({
        "[Content_Types].xml": "<Types/>",
        "a/b/c.xml": "<c/>",
        "a/d e.xml": "<d/>",
        "a/b/_rels/c.xml.rels": `<Relationships>${rel("1", "/a/b/c.xml")}${rel("2", "../D%20E.xml")}${rel("3", "http://x", ' TargetMode="External"')}</Relationships>`,
      }),
    );
    expect(parts.related("a/b/c.xml", "k").map((r) => r.path)).toEqual([
      "a/b/c.xml",
      "a/d e.xml",
    ]);
  });

  it("parses a part once and marks it changed only through change()", async () => {
    const parts = await load(await book());
    const doc = parts.xml("xl/workbook.xml");
    expect(parts.changed).toBe(false);
    expect(parts.change("xl/workbook.xml")).toBe(doc);
    expect(parts.changed).toBe(true);
  });

  it("copies what was not changed as its compressed bytes", async () => {
    const bytes = await book();
    const parts = await load(bytes);
    parts.xml("xl/workbook.xml");
    expect(await writeZip(parts.zipEntries())).toEqual(bytes);
  });

  it("adds a part with its content type and relationship, and removes all three", async () => {
    const parts = await load(await book());
    const sheet = "xl/worksheets/sheet1.xml";
    parts.add("xl/extra/one.xml", "application/x+xml", "<one/>");
    const id = parts.relate(sheet, "one", "xl/extra/one.xml");
    expect(parts.related(sheet, "one")).toEqual([
      { id, path: "xl/extra/one.xml" },
    ]);
    expect(await text(parts, "xl/worksheets/_rels/sheet1.xml.rels")).toContain(
      'Target="../extra/one.xml"',
    );
    expect(await text(parts, "[Content_Types].xml")).toContain(
      '<Override PartName="/xl/extra/one.xml" ContentType="application/x+xml"/>',
    );
    parts.remove("xl/extra/one.xml");
    expect(parts.has("xl/extra/one.xml")).toBe(false);
    expect(parts.names()).not.toContain("xl/extra/one.xml");
    expect(await text(parts, "[Content_Types].xml")).not.toContain("one.xml");
    expect(parts.related(sheet, "one")).toEqual([]);
  });

  it("removes a part's own relationships with it", async () => {
    const parts = await load(await book());
    parts.relate("xl/worksheets/sheet1.xml", "k", "xl/workbook.xml");
    parts.remove("xl/worksheets/sheet1.xml");
    expect(parts.names().filter((n) => n.includes("sheet1"))).toEqual([]);
  });

  it("gives a new relationship an id that is free", async () => {
    const parts = await load(await book());
    const id = parts.relate("xl/workbook.xml", "k", "xl/workbook.xml");
    expect(id).toBe("rId2");
  });

  it("reads a UTF-16 part and writes it as UTF-8", async () => {
    const source = '\ufeff<?xml version="1.0" encoding="UTF-16"?><a>é</a>';
    const utf16 = new Uint8Array(
      [...source].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]),
    );
    const types = new TextEncoder().encode("<Types/>");
    const zip = await writeZip([
      { name: "[Content_Types].xml", data: types },
      { name: "a.xml", data: utf16 },
    ]);
    const parts = await load(zip);
    parts.change("a.xml");
    expect(await text(parts, "a.xml")).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><a>é</a>',
    );
  });

  it("calls a missing or broken part unreadable", async () => {
    const parts = await load(
      await makeXlsx({ "[Content_Types].xml": "<Types/>", "a.xml": "<a>" }),
    );
    for (const name of ["a.xml", "b.xml"])
      expect(() => parts.xml(name)).toThrow("isn't a readable Excel file");
  });
});

describe("ensureChild", () => {
  it("creates the element at its place in the order", () => {
    const doc = parseXml("<x:r><x:a/> <x:c/><x:other/></x:r>");
    const order = ["a", "b", "c"];
    ensureChild(doc.root, "b", order);
    expect(ensureChild(doc.root, "c", order).name).toBe("x:c");
    expect(serializeXml(doc)).toBe("<x:r><x:a/><x:b/> <x:c/><x:other/></x:r>");
  });
});
