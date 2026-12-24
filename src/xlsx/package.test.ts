import { describe, expect, it } from "vitest";
import { buildPackage, zipParts } from "@@/test/fakes/excel/workbook";
import { XlsxError } from "./errors";
import { relsPath, resolveTarget, XlsxPackage } from "./package";

describe("XlsxPackage", () => {
  it("resolves relationship targets and paths", () => {
    expect(resolveTarget("xl/worksheets/sheet1.xml", "../charts/c.xml")).toBe(
      "xl/charts/c.xml",
    );
    expect(resolveTarget("xl/workbook.xml", "/xl/styles.xml")).toBe(
      "xl/styles.xml",
    );
    expect(resolveTarget("", "xl/workbook.xml")).toBe("xl/workbook.xml");
    expect(relsPath("")).toBe("_rels/.rels");
    expect(relsPath("xl/workbook.xml")).toBe("xl/_rels/workbook.xml.rels");
  });

  it("adds and removes parts, relationships and content types", async () => {
    const pkg = await XlsxPackage.open(
      await buildPackage({ sheets: [{ name: "A" }] }),
    );
    pkg.add("xl/new.xml", "<a/>", "application/x-test");
    const id = pkg.addRel("xl/new.xml", "comments", "xl/c.xml");
    expect(pkg.rels("xl/new.xml")).toEqual([
      {
        id,
        type: expect.stringContaining("/comments"),
        target: "xl/c.xml",
        external: false,
      },
    ]);
    expect(pkg.contentType("xl/new.xml")).toBe("application/x-test");
    expect(pkg.contentType("xl/other.xml")).toBe("application/xml");
    pkg.removeRel("xl/new.xml", id);
    expect(pkg.rels("xl/new.xml")).toEqual([]);
    pkg.remove("xl/new.xml");
    pkg.remove("xl/never.xml");
    expect(pkg.has("xl/new.xml")).toBe(false);
    expect(pkg.changed()).toBe(true);
    const again = await XlsxPackage.open(await pkg.save());
    expect(again.contentType("xl/new.xml")).toBe("application/xml");
    expect(() => again.xml("xl/new.xml")).toThrow(XlsxError);
    expect(() => again.text("xl/new.xml")).toThrow(XlsxError);
  });

  it("refuses a text part that is not UTF-8", async () => {
    const bytes = await zipParts({
      "[Content_Types].xml": "<Types/>",
      "a.xml": new Uint8Array([0xff, 0xfe, 0x3c, 0x00]),
    });
    await expect(XlsxPackage.open(bytes)).rejects.toMatchObject({
      kind: "corrupt",
    });
  });
});
