import { describe, expect, it } from "vitest";
import { Grid } from "./grid";
import { parseXml, type XmlElement } from "./xml";

const sheet = (xml: string): XmlElement =>
  parseXml(`<worksheet>${xml}</worksheet>`).root;
const source = (e: XmlElement): string => {
  const out: string[] = [];
  e.write(out);
  return out.join("");
};

describe("Grid", () => {
  it("counts rows and cells that do not say where they are", () => {
    const grid = new Grid(
      sheet(
        '<sheetData><row><c><v>1</v></c><c r="D1"/><c/></row><row r="5"/><row><c/></row></sheetData>',
      ),
    );
    expect([...grid.cells()].map(({ row, col }) => [row, col])).toEqual([
      [1, 1],
      [1, 4],
      [1, 5],
      [6, 1],
    ]);
    expect(grid.cell(6, 1)).toBeDefined();
    expect(grid.cell(5, 1)).toBeUndefined();
    expect([...grid.row(1).keys()]).toEqual([1, 4, 5]);
  });

  it("adds rows and cells in their place, with the style of the row or the column", () => {
    const root = sheet(
      '<cols><col min="2" max="3" style="7"/></cols><sheetData><row r="1" spans="1:1"><c r="A1"/><c r="D1"/></row><row r="4" s="9" customFormat="1"/></sheetData>',
    );
    const grid = new Grid(root);
    grid.ensure(1, 2);
    grid.ensure(3, 1);
    grid.ensure(4, 2);
    expect(grid.ensure(1, 2)).toBe(grid.cell(1, 2));
    expect(source(root.first("sheetData") as XmlElement)).toBe(
      '<sheetData><row r="1"><c r="A1"/><c r="B1" s="7"/><c r="D1"/></row><row r="3"><c r="A3"/></row><row r="4" s="9" customFormat="1"><c r="B4" s="9"/></row></sheetData>',
    );
  });

  it("moves whole rows and says how far the cells reach", () => {
    const root = sheet(
      '<dimension ref="A1:Z9"/><sheetData><row r="1"><c r="A1"/></row><row r="2" ht="30"><c r="B2"/></row><row r="3"><c/></row></sheetData>',
    );
    const grid = new Grid(root);
    grid.moveRows((r) => (r === 1 ? 1 : 5 - r));
    expect(source(root)).toBe(
      '<worksheet><dimension ref="A1:B3"/><sheetData><row r="1"><c r="A1"/></row><row r="2"><c r="A2"/></row><row r="3" ht="30"><c r="B3"/></row></sheetData></worksheet>',
    );
    expect(grid.cell(3, 2)).toBeDefined();
  });

  it("keeps the prefix of the file and starts from a tab without cells", () => {
    const root = parseXml("<x:worksheet/>").root;
    new Grid(root).ensure(1, 1);
    expect(source(root)).toBe(
      '<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1"/></x:row></x:sheetData></x:worksheet>',
    );
  });
});
