import { describe, expect, it } from "vitest";
import { MAIN_NS, simpleXlsx, type SimpleXlsx } from "@@/test/helpers/xlsx";
import { Workbook } from "./workbook";
import { attr, child, childrenOf, serializeXml } from "./xml";

async function open(
  rowsXml: string,
  more: Partial<SimpleXlsx> = {},
  tail = "",
) {
  const bytes = await simpleXlsx({
    sheets: [{ title: "Tracker", rowsXml, tail }],
    ...more,
  });
  const book = await Workbook.open(bytes);
  const [sheet] = book.sheets;
  if (!sheet) throw new Error("No sheet.");
  return { book, sheet };
}

/** A workbook whose sheet part is `inner` inside a worksheet element. */
const openSheet = (inner: string, more: Partial<SimpleXlsx> = {}) =>
  open("", {
    ...more,
    extra: {
      "xl/worksheets/sheet1.xml": `<worksheet xmlns="${MAIN_NS}">${inner}</worksheet>`,
    },
  });

const xmlOf = (book: Workbook, path: string) =>
  serializeXml(book.parts.xml(path));
const reopen = async (book: Workbook) =>
  (await Workbook.open(await book.save())).sheets[0];

const styles = `<styleSheet xmlns="${MAIN_NS}"><fills><fill/><fill><patternFill patternType="solid"><fgColor rgb="FF00FF00"/></patternFill></fill></fills><cellXfs><xf/><xf numFmtId="9"/><xf numFmtId="1" fillId="1"/></cellXfs></styleSheet>`;

describe("reading", () => {
  it("reads every cell type", async () => {
    const { sheet } = await open(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>1.5</v></c><c r="C1" t="b"><v>1</v></c><c r="D1" t="e"><v>#N/A</v></c><c r="E1" t="str"><f>A1</f><v>a_x000D_</v></c><c r="F1" t="inlineStr"><is><r><t>in</t></r><r><t>line</t></r></is></c><c r="G1" t="d"><v>1900-01-01</v></c></row><row r="3"><c r="C3"><f>1+1</f></c><c r="D3"/></row>',
      { strings: ["text"] },
    );
    expect(sheet.values()).toEqual([
      ["text", 1.5, true, "#N/A", "a\r", "inline", 2],
    ]);
  });

  it("numbers rows and cells that come without r, and writes a prefixed sheet", async () => {
    const { book, sheet } = await open("", {
      extra: {
        "xl/worksheets/sheet1.xml": `<x:worksheet xmlns:x="${MAIN_NS}"><x:sheetData>\n <x:row><x:c><x:v>1</x:v></x:c><x:c><x:v>2</x:v></x:c></x:row>\n <x:row r="4"><x:c r="B4"><x:v>3</x:v></x:c><x:c><x:v>4</x:v></x:c></x:row><x:row><x:c t="inlineStr"><x:is><x:t>five</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>`,
      },
    });
    expect(sheet.values()).toEqual([[1, 2], [], [], [null, 3, 4], ["five"]]);
    sheet.set(1, 2, "new");
    const xml = xmlOf(book, sheet.path);
    expect(xml).toContain('<x:c r="C1" t="s"><x:v>0</x:v></x:c></x:row>');
    expect(xml).toContain('<x:row r="5"><x:c r="A5" t="inlineStr">');
    expect((await reopen(book))?.values()[0]).toEqual([1, 2, "new"]);
  });

  it("calls rows out of order unreadable", async () => {
    const { sheet } = await open('<row r="2"/><row r="1"/>');
    expect(() => sheet.values()).toThrow("isn't a readable Excel file");
  });

  it("lists the formula cells, those an array formula fills included", async () => {
    const { sheet } = await open(
      '<row r="2"><c r="A2"><f>1</f></c><c r="B2"><f t="array" ref="B2:B3">C1:C2</f></c></row><row r="3"><c r="B3"><v>2</v></c><c r="C3"><f t="shared" si="0"/></c></row>',
    );
    expect([...sheet.formulaCells()].sort()).toEqual([
      "1:0",
      "1:1",
      "2:1",
      "2:2",
    ]);
  });

  it("takes format and fill from the cell, else from its row, then its column", async () => {
    const { sheet } = await openSheet(
      '<cols><col min="2" max="3" style="2"/></cols><sheetData><row r="1"><c r="A1" s="1"/><c r="B1"/></row><row r="2" s="1" customFormat="1"/></sheetData>',
      { stylesXml: styles },
    );
    expect(sheet.formatOf(1, 0)).toBe("0%");
    // A cell that exists without a style has the default one, as Excel shows it.
    expect(sheet.formatOf(1, 1)).toBe("General");
    expect(sheet.formatOf(2, 1)).toBe("0%");
    expect(sheet.formatOf(3, 1)).toBe("0");
    expect(sheet.fillOf(3, 2)).toBe("#00FF00");
    expect(sheet.fillOf(3, 3)).toBeNull();
    sheet.set(2, 2, 1);
    sheet.set(3, 2, 1);
    expect(sheet.formatOf(2, 2)).toBe("0%");
    expect(sheet.fillOf(3, 2)).toBe("#00FF00");
  });
});

describe("writing", () => {
  const TEXT = "a & <b> \"c\" 'd' 😀\nnew\r\nline _x0041_ \u000B end ";

  it("gives text back as it was, from a new shared string table", async () => {
    const { book, sheet } = await open("");
    sheet.set(1, 0, TEXT);
    sheet.set(2, 0, "  lead");
    sheet.set(3, 0, TEXT);
    const out = await Workbook.open(await book.save());
    expect(out.sheets[0]?.values()).toEqual([[TEXT], ["  lead"], [TEXT]]);
    const sst = xmlOf(out, "xl/sharedStrings.xml");
    expect(sst).toContain('count="3" uniqueCount="2"');
    expect(xmlOf(out, "[Content_Types].xml")).toContain("sharedStrings+xml");
  });

  it("keeps count and uniqueCount right and does not share formatted text", async () => {
    const { book, sheet } = await open(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>',
      {
        extra: {
          "xl/sharedStrings.xml": `<sst xmlns="${MAIN_NS}" count="2" uniqueCount="2"><si><t>one</t></si><si><r><t>two</t></r></si></sst>`,
        },
      },
    );
    sheet.set(1, 0, 7);
    sheet.set(1, 2, "two");
    sheet.set(1, 3, "two");
    expect(xmlOf(book, "xl/sharedStrings.xml")).toContain(
      'count="3" uniqueCount="3"',
    );
    expect(sheet.values()).toEqual([[7, "two", "two", "two"]]);
  });

  it("refuses a text Excel cannot hold and changes nothing", async () => {
    const { book, sheet } = await open("");
    expect(() => sheet.set(1, 0, "x".repeat(32768))).toThrow("32,767");
    expect(book.parts.changed).toBe(false);
  });

  it("writes numbers and booleans, and clears to the style only", async () => {
    const { book, sheet } = await open(
      '<row r="1" spans="1:2"><c r="A1" s="1" t="str" cm="1"><f>B1</f><v>x</v></c></row>',
      { stylesXml: styles },
    );
    sheet.set(1, 0, null);
    sheet.set(1, 1, false);
    sheet.set(1, 2, -2.5);
    sheet.set(5, 5, null);
    sheet.set(6, 6, "");
    expect(xmlOf(book, sheet.path)).toContain(
      '<row r="1"><c r="A1" s="1"/><c r="B1" t="b"><v>0</v></c><c r="C1"><v>-2.5</v></c></row></sheetData>',
    );
    expect(() => sheet.set(1, 0, NaN)).toThrow(RangeError);
  });

  it("sets a number format with a value and styles a cell", async () => {
    const { book, sheet } = await open("");
    sheet.set(2, 1, 46000, { numberFormat: "yyyy-mm-dd" });
    sheet.setStyle(1, 0, { fill: "#112233" });
    const out = await reopen(book);
    expect(out?.formatOf(2, 1)).toBe("yyyy-mm-dd");
    expect(out?.fillOf(1, 0)).toBe("#112233");
  });

  it("does not mark the sheet for a style it has already", async () => {
    const { book, sheet } = await open("", { stylesXml: styles });
    sheet.setStyle(1, 0, {});
    expect(sheet.rowElements().size).toBe(0);
    expect(book.parts.changed).toBe(false);
    expect(xmlOf(book, sheet.path)).toContain("<sheetData/>");
  });

  it("writes out the followers of a shared formula whose first cell goes", async () => {
    const { sheet, book } = await open(
      '<row r="1"><c r="A1"><f t="shared" ref="A1:B2" si="0">C1+$D$1</f></c><c r="B1"><f t="shared" si="0"/></c></row><row r="2"><c r="A2"><f t="shared" si="0"/></c></row>',
    );
    sheet.set(1, 0, 1);
    const xml = xmlOf(book, sheet.path);
    expect(xml).toContain('<c r="B1"><f>D1+$D$1</f></c>');
    expect(xml).toContain('<c r="A2"><f>C2+$D$1</f></c>');
  });

  it("grows the dimension, keeps rows and cells in order and leaves extLst last", async () => {
    const { book, sheet } = await openSheet(
      '<dimension ref="B2"/><sheetData><row r="2"><c r="B2"><v>1</v></c><extLst/></row></sheetData>',
    );
    sheet.set(4, 3, 4);
    sheet.set(1, 0, 1);
    sheet.set(2, 0, 2);
    sheet.set(2, 2, 3);
    const xml = xmlOf(book, sheet.path);
    expect(xml).toContain('<dimension ref="A1:D4"/>');
    expect(xml).toContain(
      '<row r="1"><c r="A1"><v>1</v></c></row><row r="2"><c r="A2"><v>2</v></c><c r="B2"><v>1</v></c><c r="C2"><v>3</v></c><extLst/></row><row r="4">',
    );
  });

  it("creates sections at their place in the schema order", async () => {
    const { sheet } = await open("", {}, "<pageMargins/><tableParts/>");
    for (const name of [
      "dataValidations",
      "autoFilter",
      "extLst",
      "cols",
      "conditionalFormatting",
      "drawing",
    ])
      sheet.section(name);
    expect(childrenOf(sheet.peek()).map((e) => e.name)).toEqual([
      "cols",
      "sheetData",
      "autoFilter",
      "conditionalFormatting",
      "dataValidations",
      "pageMargins",
      "drawing",
      "tableParts",
      "extLst",
    ]);
    expect(sheet.section("cols")).toBe(child(sheet.peek(), "cols"));
  });

  it("marks the part changed through root() but not through peek()", async () => {
    const { book, sheet } = await open("");
    sheet.peek();
    expect(book.parts.changed).toBe(false);
    sheet.root();
    expect(book.parts.changed).toBe(true);
  });
});

describe("insertRow", () => {
  it("makes room and styles the new row as another", async () => {
    const { book, sheet } = await openSheet(
      '<dimension ref="A1:B3"/><sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="2" spans="1:2" ht="30" customHeight="1"><c r="A2" s="1"><v>2</v></c><c r="B2"/></row><row r="3"><c r="A3"><v>3</v></c></row></sheetData>',
    );
    sheet.insertRow(2, 2);
    expect(sheet.values()).toEqual([[1], [], [2], [3]]);
    const rows = sheet.rowElements();
    expect([...rows.keys()]).toEqual([1, 2, 3, 4]);
    const fresh = rows.get(2);
    expect(fresh && attr(fresh, "ht")).toBe("30");
    const xml = xmlOf(book, sheet.path);
    expect(xml).toContain(
      '<row r="2" ht="30" customHeight="1"><c r="A2" s="1"/></row><row r="3" ht="30" customHeight="1"><c r="A3" s="1"><v>2</v></c><c r="B3"/></row>',
    );
    expect(xml).toContain('<dimension ref="A1:B4"/>');
  });

  it("appends after the last row and drops what is pushed off the grid", async () => {
    const { sheet } = await open('<row r="1048576"><c r="A1048576"/></row>');
    sheet.insertRow(2, 9);
    expect([...sheet.rowElements().keys()]).toEqual([2]);
  });
});
