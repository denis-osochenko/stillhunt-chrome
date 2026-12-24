import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { buildPackage } from "@@/test/fakes/excel/workbook";
import { cellRef, columnIndex, columnName, parseRef } from "./cells";
import { openWorkbook } from "./workbook";

const sheetOf = async (bytes: Uint8Array) => {
  const wb = await openWorkbook(bytes);
  return { wb, sheet: wb.worksheet(must(wb.sheets[0])) };
};

describe("cells", () => {
  it("names columns and references", () => {
    expect([0, 25, 26, 701, 702].map(columnName)).toEqual([
      "A",
      "Z",
      "AA",
      "ZZ",
      "AAA",
    ]);
    expect(columnIndex("AAA")).toBe(702);
    expect(cellRef(3, 1)).toBe("B3");
    expect(parseRef("$C$12")).toEqual({ row: 12, col: 2 });
    expect(parseRef("A")).toBeNull();
  });

  it("reads every cell type, and a formula as its cached value", async () => {
    const { sheet } = await sheetOf(
      await buildPackage({
        sheets: [
          {
            name: "A",
            data:
              '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="str"><f>UPPER(A1)</f><v>HI</v></c>' +
              '<c r="C1" t="b"><v>1</v></c><c r="D1" t="e"><v>#REF!</v></c><c r="E1" t="d"><v>2026-01-02</v></c>' +
              '<c r="F1"><f>1+1</f></c><c r="G1"><v>2.5</v></c>' +
              '<c r="H1" t="inlineStr"><is><r><t>ri</t></r><r><t>ch_x000A_</t></r><rPh><t>no</t></rPh></is></c></row>',
          },
        ],
        parts: {
          "xl/sharedStrings.xml":
            '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>hi</t></si></sst>',
        },
        workbookRels: [
          { id: "rIdS", type: "sharedStrings", target: "sharedStrings.xml" },
        ],
      }),
    );
    const row = must(sheet.grid()[0]);
    expect(row.map((c) => c.value)).toEqual([
      "hi",
      "HI",
      true,
      "#REF!",
      "2026-01-02",
      null,
      2.5,
      "rich\n",
    ]);
    expect(row.map((c) => c.formula)).toEqual([
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
    ]);
  });

  it.each([
    "=1+1",
    "_x0041_",
    "a\u0000\u0007\u001F b",
    "line\r\nbreak\ttab",
    "emoji 🎉 and lone \uD800",
    "  spaced  ",
    '<&>"',
  ])("writes %j as text and reads it back exactly", async (value) => {
    const { wb, sheet } = await sheetOf(
      await buildPackage({ sheets: [{ name: "A" }] }),
    );
    sheet.setValue(1, 0, value);
    const bytes = await wb.save();
    const again = await sheetOf(bytes);
    expect(again.sheet.read(1, 0)).toMatchObject({ value, formula: false });
    expect(again.wb.pkg.text(again.sheet.path)).not.toContain("<f>");
  });

  it("keeps the style of a written or emptied cell", async () => {
    const { sheet } = await sheetOf(
      await buildPackage({
        sheets: [
          {
            name: "A",
            data: '<row r="1" spans="1:1"><c r="A1" s="3"><f>1</f><v>1</v></c></row>',
          },
        ],
      }),
    );
    sheet.setValue(1, 0, 7);
    expect(sheet.read(1, 0)).toEqual({ value: 7, formula: false, style: 3 });
    sheet.setValue(1, 0, "");
    expect(sheet.read(1, 0)).toEqual({
      value: null,
      formula: false,
      style: 3,
    });
    sheet.setValue(1, 2, "");
    expect(sheet.read(1, 2)).toBeUndefined();
    sheet.setValue(1, 2, "new");
    sheet.setValue(1, 1, "between");
    expect(must(sheet.grid()[0]).map((c) => c.value)).toEqual([
      null,
      "between",
      "new",
    ]);
  });
});
