import { describe, expect, it } from "vitest";
import { TrackerError } from "@/errors";
import { xlsxBytes } from "@@/test/helpers/xlsx";
import { readZip } from "./zip";
import { attr, parseXml, setAttr } from "./xml";
import { openPackage, parseRels, relsPathOf, resolvePart } from "./package";

const bytes = (): Uint8Array =>
  xlsxBytes([{ name: "Tracker", rows: [["Company"]] }]);

describe("package: part paths (excel PRD §8)", () => {
  it("finds a part's relationship file", () => {
    expect(relsPathOf("xl/workbook.xml")).toBe("xl/_rels/workbook.xml.rels");
    expect(relsPathOf("workbook.xml")).toBe("_rels/workbook.xml.rels");
  });

  it("resolves relative and root-based targets", () => {
    expect(resolvePart("xl/workbook.xml", "worksheets/sheet1.xml")).toBe(
      "xl/worksheets/sheet1.xml",
    );
    expect(resolvePart("xl/workbook.xml", "../docProps/app.xml")).toBe(
      "docProps/app.xml",
    );
    expect(resolvePart("xl/workbook.xml", "/xl/styles.xml")).toBe(
      "xl/styles.xml",
    );
  });

  it("reads the relationships of a rels part", () => {
    const rels = parseRels(
      parseXml(
        '<Relationships xmlns="x"><Relationship Id="rId1" Type="t" Target="a.xml"/></Relationships>',
      ),
    );
    expect(rels).toEqual([{ id: "rId1", type: "t", target: "a.xml" }]);
  });
});

describe("package: open and rebuild (excel PRD §8, M2)", () => {
  it("refuses bytes that are not a zip as FileNotExcel", () => {
    expect(() =>
      openPackage(new TextEncoder().encode("not a zip at all")),
    ).toThrow(TrackerError);
    try {
      openPackage(new TextEncoder().encode("not a zip at all"));
    } catch (e) {
      expect((e as TrackerError).code).toBe("FileNotExcel");
    }
  });

  it("builds nothing when no part changed", () => {
    const pkg = openPackage(bytes());
    pkg.xml("xl/workbook.xml");
    expect(pkg.build()).toBeNull();
  });

  it("rebuilds only the changed part and copies the others byte for byte", () => {
    const original = bytes();
    const pkg = openPackage(original);
    const wb = pkg.xml("xl/workbook.xml");
    if (wb === undefined) throw new Error("no workbook");
    setAttr(wb.root, "changed", "1");
    const out = pkg.build();
    expect(out).not.toBeNull();
    const before = readZip(original);
    const after = readZip(out as Uint8Array);
    expect(
      attr(
        parseXml(new TextDecoder().decode(after.get("xl/workbook.xml")) ?? "")
          .root,
        "changed",
      ),
    ).toBe("1");
    expect(after.get("xl/styles.xml")).toEqual(before.get("xl/styles.xml"));
  });

  it("replaces the bytes of an existing part and adds a new XML part", () => {
    const pkg = openPackage(bytes());
    pkg.put("xl/styles.xml", new TextEncoder().encode("<styleSheet/>"));
    pkg.putXml("xl/extra.xml", parseXml('<extra xmlns="x"/>'));
    expect(pkg.has("xl/extra.xml")).toBe(true);
    expect(pkg.text("xl/styles.xml")).toBe("<styleSheet/>");
    const out = readZip(pkg.build() as Uint8Array);
    expect(out.has("xl/extra.xml")).toBe(true);
    expect(pkg.paths()).toContain("xl/workbook.xml");
  });
});
