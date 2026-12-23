import { describe, expect, it } from "vitest";
import { TrackerError } from "@/errors";
import { xlsxBytes } from "@@/test/helpers/xlsx";
import { openPackage } from "./package";
import {
  addSheet,
  contentTypeOf,
  definedNames,
  partOfType,
  sheetsOf,
  workbookPart,
  workbookPrOf,
} from "./sheets";
import { REL_STYLES } from "./package";
import { attr } from "./xml";

const WB = "xl/workbook.xml";

function pkgOf(extraWorkbook = ""): ReturnType<typeof openPackage> {
  return openPackage(
    xlsxBytes(
      [
        { name: "Tracker", rows: [["Company"]] },
        { name: "Journal", rows: [["Status"]] },
      ],
      {},
      { workbookExtra: extraWorkbook },
    ),
  );
}

describe("sheets: the workbook's tabs (excel PRD §8)", () => {
  it("finds the workbook part and the tabs in order", () => {
    const pkg = pkgOf();
    expect(workbookPart(pkg)).toBe(WB);
    expect(sheetsOf(pkg, WB).map((s) => [s.name, s.part, s.sheetId])).toEqual([
      ["Tracker", "xl/worksheets/sheet1.xml", 1],
      ["Journal", "xl/worksheets/sheet2.xml", 2],
    ]);
  });

  it("finds the styles part through its relationship", () => {
    expect(partOfType(pkgOf(), WB, REL_STYLES)).toBe("xl/styles.xml");
    expect(partOfType(pkgOf(), WB, "urn:none")).toBeUndefined();
  });

  it("adds a tab with a new part, id and relationship, and keeps adding after the first", () => {
    const pkg = pkgOf();
    const first = addSheet(pkg, WB, "Statuses");
    pkg.putXml(first.entry.part, first.doc);
    const second = addSheet(pkg, WB, "Settings");
    pkg.putXml(second.entry.part, second.doc);
    expect(first.entry).toMatchObject({
      name: "Statuses",
      part: "xl/worksheets/sheet3.xml",
      sheetId: 3,
    });
    expect(second.entry).toMatchObject({
      name: "Settings",
      part: "xl/worksheets/sheet4.xml",
      sheetId: 4,
    });
    expect(first.entry.rId).not.toBe(second.entry.rId);
    const reopened = openPackage(pkg.build() as Uint8Array);
    expect(sheetsOf(reopened, WB).map((s) => s.name)).toEqual([
      "Tracker",
      "Journal",
      "Statuses",
      "Settings",
    ]);
    expect(contentTypeOf(reopened, "xl/worksheets/sheet3.xml")).toContain(
      "worksheet+xml",
    );
  });

  it("reads the defined names and the date system", () => {
    const pkg = pkgOf(
      '<workbookPr date1904="1"/><definedNames><definedName name="Pick">Tracker!$A$1</definedName></definedNames>',
    );
    expect(definedNames(pkg, WB)).toEqual([
      { name: "Pick", text: "Tracker!$A$1" },
    ]);
    const pr = workbookPrOf(pkg, WB);
    expect(pr === undefined ? undefined : attr(pr, "date1904")).toBe("1");
    expect(definedNames(pkgOf(), WB)).toEqual([]);
  });

  it("refuses a workbook with no tabs as FileNotExcel", () => {
    const pkg = openPackage(xlsxBytes([{ name: "Tracker", rows: [] }]));
    const wb = pkg.xml(WB);
    if (wb === undefined) throw new Error("no workbook");
    wb.root.children = [];
    expect(() => sheetsOf(pkg, WB)).toThrow(TrackerError);
  });
});
