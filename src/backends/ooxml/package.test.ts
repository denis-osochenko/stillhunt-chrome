import { describe, expect, it } from "vitest";
import {
  buildXlsx,
  fixtureXlsx,
  miniXlsx,
  packageProblems,
  readParts,
  sheetXml,
  workbookParts,
} from "@@/test/helpers/workbook";
import { OoxmlPackage } from "./package";
import { readZip } from "./zip";

const WS = "application/x-test+xml";
const small = () => miniXlsx({ sheets: { A: sheetXml([["x"]]) } });

describe("package", () => {
  it("saves without a change as equal parts with equal compressed bytes", async () => {
    const bytes = fixtureXlsx("tracker");
    const out = await (await OoxmlPackage.open(bytes)).toBytes();
    const before = new Map(readZip(bytes).map((e) => [e.name, e.data]));
    for (const e of readZip(out)) expect(e.data).toEqual(before.get(e.name));
    expect(readParts(out)).toEqual(readParts(bytes));
  });

  it("adds and removes a part with its relationship and content type", async () => {
    const pkg = await OoxmlPackage.open(small());
    const book = pkg.officeDocument();
    pkg.add("xl/extra/e.xml", "<e/>", WS);
    const id = pkg.addRelationship(book, "extra", "xl/extra/e.xml");
    expect(pkg.contentType("xl/extra/e.xml")).toBe(WS);
    expect(pkg.relationships(book)).toContainEqual({
      id,
      type: "extra",
      target: "xl/extra/e.xml",
      external: false,
    });
    const added = await pkg.toBytes();
    expect(packageProblems(added)).toEqual([]);

    const again = await OoxmlPackage.open(added);
    again.remove("xl/extra/e.xml");
    expect(again.has("xl/extra/e.xml")).toBe(false);
    const removed = await again.toBytes();
    expect(packageProblems(removed)).toEqual([]);
    expect(Object.keys(readParts(removed))).not.toContain("xl/extra/e.xml");
  });

  it("creates the relationships of a part that had none", async () => {
    const pkg = await OoxmlPackage.open(small());
    const id = pkg.addRelationship(
      "xl/worksheets/sheet1.xml",
      "hyperlink",
      "https://x.test/?a&b",
      true,
    );
    expect(pkg.relationships("xl/worksheets/sheet1.xml")).toEqual([
      { id, type: "hyperlink", target: "https://x.test/?a&b", external: true },
    ]);
    expect(packageProblems(await pkg.toBytes())).toEqual([]);
  });

  it("keeps a copy's changes to itself", async () => {
    const pkg = await OoxmlPackage.open(small());
    const copy = pkg.copy();
    copy.set("xl/workbook.xml", "<workbook/>");
    expect([pkg.changed, copy.changed]).toEqual([false, true]);
    expect(pkg.text("xl/workbook.xml")).toContain("<sheets>");
  });

  it("decodes UTF-16 and says UTF-8 when it writes", async () => {
    const xml = '<?xml version="1.0" encoding="UTF-16"?><a>é</a>';
    const utf16 = new Uint8Array(Buffer.from("\uFEFF" + xml, "utf16le"));
    const parts = workbookParts({ sheets: { A: sheetXml([]) } });
    const pkg = await OoxmlPackage.open(
      buildXlsx({ ...parts, "xl/a.xml": utf16 }),
    );
    expect(pkg.text("xl/a.xml")).toBe(xml.replace("UTF-16", "UTF-8"));
  });

  it("refuses a DOCTYPE and a package without its main part", async () => {
    const parts = workbookParts({ sheets: { A: sheetXml([]) } });
    const pkg = await OoxmlPackage.open(
      buildXlsx({ ...parts, "xl/a.xml": "<!DOCTYPE a><a/>" }),
    );
    expect(() => pkg.text("xl/a.xml")).toThrow(/readable/);
    await expect(
      OoxmlPackage.open(buildXlsx({ "a.xml": "<a/>" })),
    ).rejects.toMatchObject({ code: "FileProblem" });
    const lost = await OoxmlPackage.open(
      buildXlsx({ "[Content_Types].xml": "<Types/>" }),
    );
    expect(() => lost.officeDocument()).toThrow(/readable/);
  });
});
