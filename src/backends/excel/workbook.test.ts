import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { makeXlsx, partNames, partText } from "@@/test/helpers/xlsx";
import { Workbook } from "./workbook";

async function empty(workbookPr = "") {
  const bytes = await makeXlsx({
    tabs: [{ name: "T", rows: [] }],
    workbookPr,
    xfs: ['<xf numFmtId="14" fontId="0" fillId="0" borderId="0"/>'],
  });
  const wb = await Workbook.open(bytes);
  return { wb, sheet: must(wb.sheet("T")) };
}

describe("Workbook values", () => {
  it("reads every kind of cell", async () => {
    const { wb, sheet } = await empty();
    const read = (type: string | null, body: string, s = 0) => {
      const c = sheet.root.make("c", { s });
      if (type !== null) c.set("t", type);
      c.add(c.make("v")).setText(body);
      return wb.value(c);
    };
    expect(read(null, "1.5")).toBe(1.5);
    expect(read("n", "")).toBe("");
    expect(read("b", "1")).toBe(true);
    expect(read("e", "#N/A")).toBe("#N/A");
    expect(read("str", "text")).toBe("text");
    expect(read("d", "2026-12-16T12:00:00")).toBe(46372.5);
    expect(read("d", "odd")).toBe("odd");
    expect(read("s", "0")).toBe(""); // no shared strings in the file
    expect(wb.pkg.dirty).toBe(false);
  });

  it("counts days from 1904 when the file does", async () => {
    const { wb, sheet } = await empty('<workbookPr date1904="1"/>');
    wb.write(sheet, 2, 0, 46372);
    const c = must(sheet.cell(2, 0));
    expect(c.first("v")?.text()).toBe(String(46372 - 1462));
    expect(wb.value(c)).toBe(46372);
  });

  it("writes text, dates and blanks, keeping the format", async () => {
    const { wb, sheet } = await empty();
    wb.write(sheet, 1, 0, "a & b");
    wb.write(sheet, 1, 1, "a & b");
    wb.write(sheet, 1, 2, 46372);
    wb.write(sheet, 5, 5, "");
    expect(sheet.cell(5, 5)).toBeUndefined();
    sheet.setStyle(1, 0, 1);
    wb.write(sheet, 1, 0, "");
    expect(sheet.cell(1, 0)?.toString()).toBe('<c r="A1" s="1"/>');
    const again = await Workbook.open(await wb.save());
    expect(again.table(must(again.sheet("t")))).toEqual([["", "a & b", 46372]]);
  });

  it("adds tabs with free names and numbers", async () => {
    const { wb } = await empty();
    wb.addSheet("New one");
    expect(() => wb.addSheet("new ONE")).toThrow(/chart tab/);
    const bytes = await wb.save();
    expect(partNames(bytes)).toContain("xl/worksheets/sheet2.xml");
    expect(await partText(bytes, "xl/workbook.xml")).toContain(
      '<sheet name="New one" sheetId="2" r:id="rId3"/>',
    );
    expect((await Workbook.open(bytes)).sheetNames).toEqual(["T", "New one"]);
  });

  it("refuses the strict flavour of the format", async () => {
    const bytes = await makeXlsx({ tabs: [{ name: "T" }] });
    const wb = await Workbook.open(bytes);
    wb.root.set("xmlns", "http://purl.oclc.org/ooxml/spreadsheetml/main");
    wb.touch();
    await expect(Workbook.open(await wb.save())).rejects.toMatchObject({
      problem: "unreadable",
    });
  });
});
