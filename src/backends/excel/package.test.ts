import { describe, expect, it } from "vitest";
import { partNames, partText, row, s, xlsx } from "@@/test/helpers/xlsx-parts";
import { Package } from "./package";

describe("part names are case-insensitive", () => {
  const file = () =>
    xlsx({
      sheets: [
        {
          name: "Tracker",
          body: `<sheetData>${row(1, s("A1", "Company"))}</sheetData>`,
        },
      ],
    });

  it("saves a part asked for in another case over its entry", async () => {
    const bytes = await file();
    const pkg = Package.open(bytes);
    const doc = await pkg.xml("XL/Workbook.xml");
    doc.root.children.push("<!-- edited -->" as never);
    pkg.touch("XL/Workbook.xml");
    const saved = await pkg.save();
    expect(partNames(saved)).toEqual(partNames(bytes));
    expect(await partText(saved, "xl/workbook.xml")).toContain("edited");
  });

  it("removes a part and its content type whatever the case", async () => {
    const pkg = Package.open(await file());
    await pkg.remove("XL/worksheets/SHEET1.xml");
    const saved = await pkg.save();
    expect(partNames(saved)).not.toContain("xl/worksheets/sheet1.xml");
    expect(await partText(saved, "[Content_Types].xml")).not.toContain(
      "sheet1.xml",
    );
  });
});
