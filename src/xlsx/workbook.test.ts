import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import {
  buildPackage,
  FIXTURE_NAMES,
  fixture,
  zipParts,
} from "@@/test/fakes/excel/workbook";
import { XlsxError } from "./errors";
import { openWorkbook } from "./workbook";
import { readZip } from "./zip";

const entries = (bytes: Uint8Array) =>
  Object.fromEntries(readZip(bytes).map((e) => [e.name, e.compressed]));

describe("openWorkbook", () => {
  it.each(FIXTURE_NAMES)(
    "%s: opened, read and saved with no change keeps every part",
    async (name) => {
      const bytes = await fixture(name);
      const wb = await openWorkbook(bytes);
      for (const sheet of wb.sheets) wb.worksheet(sheet).grid();
      expect(wb.styles.formatCode(0)).toBe("General");
      expect(wb.changed()).toBe(false);
      expect(entries(await wb.save())).toEqual(entries(bytes));
    },
  );

  it("lists sheets, names and the date system", async () => {
    const wb = await openWorkbook(await fixture("excel-windows"));
    expect(wb.sheets.map((s) => [s.name, s.kind])).toEqual(
      ["Tracker", "Statuses", "Categories", "Settings", "Stats"].map((n) => [
        n,
        "worksheet",
      ]),
    );
    expect(wb.definedNames().map((d) => [d.name, d.localSheetId])).toEqual([
      ["_xlnm._FilterDatabase", 0],
      ["Companies", undefined],
      ["_xlnm.Print_Area", 0],
    ]);
    expect(wb.date1904).toBe(false);
    const old = await openWorkbook(
      await buildPackage({
        sheets: [{ name: "A" }],
        workbookPr: '<workbookPr date1904="1"/>',
      }),
    );
    expect(old.date1904).toBe(true);
  });

  it("adds a sheet after the last one and a defined name", async () => {
    const bytes = await buildPackage({ sheets: [{ name: "Tracker" }] });
    const wb = await openWorkbook(bytes);
    const added = wb.addSheet("Settings");
    wb.worksheet(added).setValue(1, 0, "Key");
    wb.setDefinedName("_xlnm._FilterDatabase", 0, "Tracker!$A$1:$B$1", true);
    const again = await openWorkbook(await wb.save());
    expect(again.sheets.map((s) => s.name)).toEqual(["Tracker", "Settings"]);
    expect(again.worksheet(must(again.sheets[1])).read(1, 0)?.value).toBe(
      "Key",
    );
    expect(again.pkg.contentType(added.path)).toContain("worksheet");
    expect(again.definedNames()[0]).toMatchObject({
      value: "Tracker!$A$1:$B$1",
      hidden: true,
    });
  });

  it("asks for recalculation and drops calcChain only when there are formulas", async () => {
    const plain = await openWorkbook(
      await buildPackage({ sheets: [{ name: "A", rows: [["x"]] }] }),
    );
    plain.requestRecalc();
    expect(plain.changed()).toBe(false);
    const wb = await openWorkbook(await fixture("excel-windows"));
    wb.requestRecalc();
    const bytes = await wb.save();
    expect(Object.keys(entries(bytes))).not.toContain("xl/calcChain.xml");
    const after = await openWorkbook(bytes);
    expect(after.pkg.text("xl/workbook.xml")).toContain('fullCalcOnLoad="1"');
    expect(after.pkg.text("[Content_Types].xml")).not.toContain("calcChain");
  });

  it.each([
    ["a document that is no workbook", { "word/document.xml": "<document/>" }],
    ["a zip without content types", { "a.xml": "<a/>" }],
  ])("refuses %s", async (_, parts) => {
    await expect(openWorkbook(await zipParts(parts))).rejects.toThrow(
      XlsxError,
    );
  });
});
