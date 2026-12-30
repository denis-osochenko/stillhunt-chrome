import { describe, expect, it } from "vitest";
import { makeBook, type BookSpec } from "@@/test/fakes/excel/make-book";
import { makeZip } from "@@/test/fakes/excel/zip";
import { checkXlsx, unzip } from "@@/test/helpers/check-xlsx";
import { cellXml } from "./cells";
import { Package } from "./package";
import { Workbook } from "./workbook";

const NOW = new Date(2026, 11, 22);
const SHEET = "xl/worksheets/sheet1.xml";
const CHAIN = {
  path: "xl/calcChain.xml",
  type: "application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml",
  kind: "calcChain",
  data: `<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="B1" i="1"/></calcChain>`,
};
const open = async (spec: BookSpec | Uint8Array): Promise<Workbook> =>
  new Workbook(
    await Package.open(spec instanceof Uint8Array ? spec : makeBook(spec)),
  );
const FORMULA: BookSpec = {
  sheets: [{ name: "One", rows: [["a", { f: "A1", v: "a" }]] }],
  parts: [CHAIN],
};

describe("Workbook", () => {
  it("lists the tabs with their parts", async () => {
    const wb = await open({
      sheets: [{ name: "Jobs & more" }, { name: "Two" }],
      absolute: true,
      date1904: true,
    });
    expect(wb.tabs).toEqual([
      { title: "Jobs & more", path: SHEET },
      { title: "Two", path: "xl/worksheets/sheet2.xml" },
    ]);
    expect(wb.date1904).toBe(true);
    expect((await open(FORMULA)).date1904).toBe(false);
  });

  it("adds a tab with a free sheetId, with and without a prefix", async () => {
    for (const prefix of [false, true]) {
      const wb = await open({ sheets: [{ name: "One" }], prefix });
      const x = prefix ? "x:" : "";
      const ns = wb.sheet(SHEET).text.match(/xmlns(?::x)?="[^"]+"/)?.[0] ?? "";
      const sheet = wb.addSheet(
        `A "quoted" & odd name`,
        `<${x}worksheet ${ns}><${x}sheetData/></${x}worksheet>`,
      );
      sheet.setCell(1, 1, cellXml(x, "A1", 0, "hi"));
      wb.commit();
      expect(wb.tabs[1]?.title).toBe(`A "quoted" & odd name`);
      expect(checkXlsx(await wb.pkg.bytes(NOW))).toEqual([]);
    }
  });

  it("gives a new tab a sheetId above every one in use, gaps and all", async () => {
    // As after tabs were deleted: the only tab left has the id a count would give next.
    const parts = [...unzip(makeBook(FORMULA))].map(([name, data]) => ({
      name,
      data: data.toString("utf8").replace(`sheetId="1"`, `sheetId="2"`),
    }));
    const wb = await open(makeZip(parts));
    wb.addSheet("Two", wb.sheet(SHEET).text);
    const sheets = wb.root.child("sheets")?.all("sheet") ?? [];
    expect(sheets.map((s) => s.attr("sheetId"))).toEqual(["2", "3"]);
  });

  it("never adds a tab with a name that is taken, whatever its case", async () => {
    const wb = await open({
      sheets: [{ name: "One" }, { name: "Plot", kind: "chartsheet" }],
    });
    for (const name of ["ONE", "plot"])
      expect(() => wb.addSheet(name, "<worksheet/>")).toThrow("taken");
    expect(wb.pkg.changed).toBe(false);
  });

  it("marks formulas for calculation, only when something was written", async () => {
    const wb = await open(FORMULA);
    wb.commit();
    expect(wb.pkg.changed).toBe(false);
    wb.sheet(SHEET).setCell(1, 1, cellXml("", "A1", 0, "b"));
    wb.commit();
    expect(wb.root.child("calcPr")?.attr("fullCalcOnLoad")).toBe("1");
    expect(wb.root.child("calcPr")?.attr("calcId")).toBe("191029");
    // The formula cell is where it was: the chain still holds.
    expect(wb.pkg.has(CHAIN.path)).toBe(true);
  });

  it("drops the calculation chain once a formula cell goes", async () => {
    const wb = await open(FORMULA);
    wb.sheet(SHEET).setCell(1, 2, cellXml("", "B1", 0, "b"));
    wb.commit();
    expect(wb.pkg.has(CHAIN.path)).toBe(false);
    expect(wb.root.child("calcPr")?.attr("fullCalcOnLoad")).toBeUndefined();
    expect(checkXlsx(await wb.pkg.bytes(NOW))).toEqual([]);
  });

  it("puts calcPr behind the tabs, whatever another program wrote before them", async () => {
    const parts = [...unzip(makeBook(FORMULA))].map(([name, data]) => ({
      name,
      data: data
        .toString("utf8")
        .replace(/<calcPr[^>]*>/, "")
        .replace("<sheets>", '<x:own xmlns:x="urn:x"/><sheets>'),
    }));
    const wb = await open(makeZip(parts));
    wb.sheet(SHEET).setCell(2, 1, cellXml("", "A2", 0, 1));
    wb.commit();
    const names = wb.root.children.map((c) => c.name);
    expect(names.indexOf("calcPr")).toBeGreaterThan(names.indexOf("sheets"));
  });

  it("makes calcPr and the styles part when the file has none", async () => {
    const parts = [...unzip(makeBook(FORMULA))]
      .filter(([name]) => name !== "xl/styles.xml")
      .map(([name, data]) => ({
        name,
        data: data
          .toString("utf8")
          .replace(/<calcPr[^>]*>/, "<extLst/>")
          .replace(/<Override PartName="\/xl\/styles.xml"[^>]*>/, "")
          .replace(/<Relationship [^>]*styles.xml"[^>]*>/, ""),
      }));
    const wb = await open(makeZip(parts));
    const style = wb.styles.withNumberFormat(0, "yyyy-mm-dd");
    expect(style).toBe(1);
    wb.sheet(SHEET).setCell(2, 1, cellXml("", "A2", style, 46000));
    wb.commit();
    expect(wb.root.children.map((c) => c.name)).toContain("calcPr");
    expect(checkXlsx(await wb.pkg.bytes(NOW))).toEqual([]);
  });

  it("refuses a workbook whose tab has no part", async () => {
    const parts = [...unzip(makeBook(FORMULA))].map(([name, data]) => ({
      name,
      data: data
        .toString("utf8")
        .replace(`Target="worksheets/sheet1.xml"`, `Target="gone.xml"`),
    }));
    await expect(open(makeZip(parts))).rejects.toThrow(/^unreadable/);
  });
});
