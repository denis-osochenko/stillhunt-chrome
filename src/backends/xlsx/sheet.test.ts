import { describe, expect, it } from "vitest";
import { rawBook, type RawSheet } from "@@/test/helpers/workbook";
import { Workbook } from "./workbook";
import { XmlError } from "./xml";

const open = async (sheet: Omit<RawSheet, "name">) => {
  const book = await Workbook.open(
    rawBook({ sheets: [{ name: "A", ...sheet }] }),
  );
  const [tab] = book.tabs();
  if (!tab) throw new Error("no tab");
  return { book, sheet: book.sheet(tab) };
};
const xml = (book: Workbook) =>
  book.pkg.text("/xl/worksheets/sheet1.xml") ?? "";

describe("sheet reading", () => {
  it("reads every kind of cell", async () => {
    const { sheet } = await open({
      data: '<row r="1"><c r="A1"><v>2.5</v></c><c r="B1" t="b"><v>1</v></c><c r="C1" t="str"><f>"x"</f><v>x</v></c><c r="D1" t="e"><v>#REF!</v></c><c r="E1" t="d"><v>2025-12-20</v></c><c r="F1" t="inlineStr"><is><t>in</t></is></c><c r="G1" s="0"/></row>',
    });
    expect(sheet.table()).toEqual([[2.5, true, "x", "#REF!", 46011, "in"]]);
    expect(sheet.hasFormula(1, 3)).toBe(true);
    expect(sheet.hasFormula(1, 1)).toBe(false);
  });

  it("fills in row and cell numbers a file leaves out", async () => {
    const { sheet } = await open({
      data: "<row><c><v>1</v></c><c><v>2</v></c></row><row r='4'><c r='C4'><v>3</v></c><c><v>4</v></c></row>",
    });
    expect(sheet.filledRows()).toEqual([1, 4]);
    expect(sheet.table()[3]).toEqual([null, null, 3, 4]);
  });

  it("takes the style of the row or column for a missing cell", async () => {
    const { sheet } = await open({
      before: '<cols><col min="2" max="3" style="5"/></cols>',
      data: '<row r="1"><c r="B1" s="1"/></row><row r="2" s="7" customFormat="1"/>',
    });
    expect(sheet.style(1, 2)).toBe(1);
    expect(sheet.style(1, 3)).toBe(5);
    expect(sheet.style(2, 3)).toBe(7);
    expect(sheet.style(1, 9)).toBe(0);
  });

  it("reads shared formulas as each cell shows them", async () => {
    const { book, sheet } = await open({
      data: '<row r="1"><c r="A1"><f t="shared" si="0" ref="A1:A3">B1+$C$1</f><v>0</v></c></row><row r="2"><c r="A2"><f t="shared" si="0"/><v>0</v></c></row><row r="3"><c r="A3"><f t="shared" si="0"/><v>0</v></c></row>',
    });
    expect(sheet.formulas().map((f) => f.text)).toEqual([
      "B1+$C$1",
      "B2+$C$1",
      "B3+$C$1",
    ]);
    sheet.unshareFormulas();
    expect(xml(book)).not.toContain("shared");
    expect(xml(book)).toContain("<f>B3+$C$1</f>");
  });
});

describe("sheet damaged and very long", () => {
  it.each([
    ["off the sheet", '<row r="1048577"/>'],
    ["not a number", '<row r="x"/>'],
    ["there twice", '<row r="2"/><row r="2"/>'],
  ])("refuses a row that is %s", async (_, data) => {
    await expect(open({ data })).rejects.toThrow(XmlError);
  });

  it("reads a tab with more filled rows than a call takes arguments", async () => {
    const data = "<row><c><v>1</v></c></row>".repeat(130_000);
    const { sheet } = await open({ data });
    expect(sheet.table()).toHaveLength(130_000);
  }, 20_000);
});

describe("sheet writing", () => {
  it.each(["1", "true"])(
    "keeps a height the user set (%s) and drops one Excel worked out",
    async (yes) => {
      const { book, sheet } = await open({
        data: `<row r="1" ht="40" customHeight="${yes}"/><row r="2" ht="40"/>`,
      });
      sheet.set(1, 1, "x");
      sheet.set(2, 1, "x");
      expect(xml(book)).toContain(`<row r="1" ht="40" customHeight="${yes}">`);
      expect(xml(book)).toContain('<row r="2">');
    },
  );

  it("puts new rows and cells in order and widens the used range", async () => {
    const { book, sheet } = await open({
      before: '<dimension ref="B2"/>',
      data: '<row r="2" spans="2:2"><c r="B2" s="0"><v>1</v></c></row><row r="5"/>',
    });
    sheet.set(2, 4, "later");
    sheet.set(2, 1, true);
    sheet.set(3, 3, 7);
    const text = xml(book);
    expect(text).toContain('<dimension ref="A2:D3"/>');
    expect([...text.matchAll(/ r="([A-Z]*\d+)"/g)].map((m) => m[1])).toEqual([
      "2",
      "A2",
      "B2",
      "D2",
      "3",
      "C3",
      "5",
    ]);
    expect(text).not.toContain("spans");
  });

  it("empties a cell but keeps its format, and makes no cell for nothing", async () => {
    const { book, sheet } = await open({
      data: '<row r="1"><c r="A1" s="3" t="inlineStr"><is><t>x</t></is></c></row>',
    });
    sheet.set(1, 1, "");
    sheet.set(9, 9, null);
    expect(xml(book)).toContain('<c r="A1" s="3"/>');
    expect(sheet.hasCell(9, 9)).toBe(false);
  });

  it("renumbers rows with their cells and drops an empty one", async () => {
    const { book, sheet } = await open({
      rows: [["H"], ["one", 1], ["two", 2]],
    });
    sheet.renumber((r) => (r === 1 ? 1 : r === 2 ? 3 : 2));
    expect(sheet.table()).toEqual([["H"], ["two", 2], ["one", 1]]);
    sheet.dropRow(2);
    expect(sheet.filledRows()).toEqual([1, 3]);
    const again = await Workbook.open(await book.save());
    const [tab] = again.tabs();
    expect(tab && again.sheet(tab).value(3, 1)).toBe("one");
  });
});
