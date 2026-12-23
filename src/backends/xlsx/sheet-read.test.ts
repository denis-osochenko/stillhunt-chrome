import { describe, expect, it } from "vitest";
import { parseXml } from "./xml";
import { readSheet, sheetDataOf } from "./sheet-read";

const worksheet = (rows: string): ReturnType<typeof parseXml> =>
  parseXml(`<worksheet xmlns="x"><sheetData>${rows}</sheetData></worksheet>`);

describe("sheet-read: a worksheet as a grid (excel PRD §8)", () => {
  it("places cells by column, fills gaps, and drops trailing blanks", () => {
    const doc = worksheet(
      '<row r="1"><c r="A1" t="inlineStr"><is><t>Company</t></is></c><c r="C1" t="inlineStr"><is><t>Status</t></is></c></row>' +
        '<row r="3"><c r="B3"><v>5</v></c><c r="D3" t="inlineStr"><is><t></t></is></c></row>',
    );
    const grid = readSheet(doc, []);
    expect(grid.rows).toEqual([["Company", "", "Status"], [], ["", 5]]);
    expect(grid.formulas.size).toBe(0);
  });

  it("records formula cells as row:column with the header at row 0", () => {
    const doc = worksheet(
      '<row r="2"><c r="G2"><f>C2&amp;"!"</f><v>Offer!</v></c></row>',
    );
    const grid = readSheet(doc, []);
    expect(grid.formulas).toEqual(new Set(["1:6"]));
    expect(grid.rows[1]?.[6]).toBe("Offer!");
  });

  it("reads a worksheet without rows as empty, and finds its sheetData", () => {
    const empty = parseXml('<worksheet xmlns="x"/>');
    expect(readSheet(empty, [])).toEqual({
      rows: [],
      formulas: new Set(),
      numbers: new Map(),
    });
    expect(sheetDataOf(empty.root)).toBeUndefined();
    expect(sheetDataOf(worksheet("").root)).toBeDefined();
  });
});
