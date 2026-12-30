import { describe, expect, it, vi } from "vitest";
import { Sheet } from "./sheet";
import { parseXml } from "./xml";

function sheet(data: string, before = "", after = "") {
  const root = parseXml(
    `<worksheet xmlns="m">${before}<sheetData>${data}</sheetData>${after}</worksheet>`,
  ).root;
  const changed = vi.fn();
  return { root, changed, sheet: new Sheet("S", "s.xml", root, changed) };
}

describe("Sheet", () => {
  it("numbers rows and cells that leave out their position", () => {
    const s = sheet(
      '<row><c><v>1</v></c><c r="D1"/><c/></row><row r="5"><c/></row><row/>',
    ).sheet;
    expect(s.rowNumbers()).toEqual([1, 5, 6]);
    expect([...s.cells(1).keys()]).toEqual([0, 3, 4]);
  });

  it("creates cells in order, with the format of their row or column", () => {
    const { sheet: s, root } = sheet(
      '<row r="3" spans="1:2"><c r="B3"/></row><row r="9" s="7" customFormat="1"/>',
      '<cols><col min="3" max="4" width="9" style="5"/></cols>',
    );
    s.ensureCell(3, 2);
    s.ensureCell(3, 0);
    s.ensureCell(2, 0);
    s.ensureCell(9, 1);
    expect(root.first("sheetData")?.toString()).toBe(
      '<sheetData><row r="2"><c r="A2"/></row><row r="3"><c r="A3"/><c r="B3"/><c r="C3" s="5"/></row><row r="9" s="7" customFormat="1"><c r="B9" s="7"/></row></sheetData>',
    );
    expect(s.style(20, 3)).toBe(5);
    expect(s.style(9, 8)).toBe(7);
  });

  it("writes shared formulas out for each cell", () => {
    const { sheet: s, root } = sheet(
      '<row r="2"><c r="B2"><f t="shared" ref="B2:B3" si="0">A2*2</f></c></row><row r="3"><c r="B3"><f t="shared" si="0"/></c><c r="C3"><f>B3</f></c></row>',
    );
    const all = s.formulas();
    expect(all.map((f) => f.text)).toEqual(["A2*2", "A3*2", "B3"]);
    const second = all[1];
    if (second !== undefined) s.setFormula(second, "A9*2");
    expect(root.toString()).toContain('<c r="B3"><f>A9*2</f></c>');
  });

  it("moves rows with everything on them and updates the used range", () => {
    const {
      sheet: s,
      root,
      changed,
    } = sheet(
      '<row r="1"><c r="A1"/></row><row r="2" ht="30"><c r="A2"/></row><row r="3"><c r="C3"/></row>',
      '<dimension ref="A1:C3"/>',
    );
    s.moveRows((r) => (r === 2 ? 5 : r === 3 ? 2 : r));
    s.updateDimension();
    expect(changed).toHaveBeenCalled();
    expect(root.toString()).toContain(
      '<sheetData><row r="1"><c r="A1"/></row><row r="2"><c r="C2"/></row><row r="5" ht="30"><c r="A5"/></row></sheetData>',
    );
    expect(root.first("dimension")?.get("ref")).toBe("A1:C5");
  });

  it("puts new parts where the schema wants them", () => {
    const { sheet: s, root } = sheet("", "", "<pageMargins/><extLst/>");
    s.insert(root.make("autoFilter"));
    s.insert(root.make("tableParts"));
    expect(root.elements().map((e) => e.local)).toEqual([
      "sheetData",
      "autoFilter",
      "pageMargins",
      "tableParts",
      "extLst",
    ]);
  });
});
