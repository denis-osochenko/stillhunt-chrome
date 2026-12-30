import { describe, expect, it } from "vitest";
import { cellXml } from "./cells";
import { Worksheet } from "./worksheet";

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"`;
const sheet = (rows: string, before = "", after = ""): Worksheet =>
  new Worksheet(
    `<worksheet ${NS}>${before}<sheetData>${rows}</sheetData>${after}</worksheet>`,
  );
const inner = (w: Worksheet): string =>
  /<sheetData>([\s\S]*)<\/sheetData>/.exec(w.text)?.[1] ?? "";
const refs = (w: Worksheet): string[] =>
  [...w.text.matchAll(/ r="([^"]+)"/g)].map((m) => m[1] as string);

describe("Worksheet", () => {
  it("gives back its very text when nothing changed", () => {
    const text = `<worksheet ${NS}>\n <sheetData>\n  <row r="1"><c r="A1"/></row>\n </sheetData></worksheet>`;
    const w = new Worksheet(text);
    expect(w.text).toBe(text);
    w.editFrame([]);
    w.moveRows((r) => r);
    expect([w.changed, w.text]).toEqual([false, text]);
  });

  it("a cell edit replaces that one cell and keeps its row's attributes", () => {
    const w = sheet(
      `<row r="1" ht="30" customHeight="1"><c r="A1" s="1"><v>1</v></c><c r="C1"><v>3</v></c></row><row r="3"><c r="A3"><v>9</v></c></row>`,
    );
    w.setCell(1, 1, cellXml("", "A1", 1, 5));
    w.setCell(1, 2, cellXml("", "B1", 0, 2));
    expect(inner(w)).toBe(
      `<row r="1" ht="30" customHeight="1"><c r="A1" s="1"><v>5</v></c><c r="B1"><v>2</v></c><c r="C1"><v>3</v></c></row><row r="3"><c r="A3"><v>9</v></c></row>`,
    );
    w.setCell(2, 1, cellXml("", "A2", 0, 7));
    expect(refs(w)).toEqual(["1", "A1", "B1", "C1", "2", "A2", "3", "A3"]);
  });

  it("drops the spans hint of a changed row and widens the dimension", () => {
    const w = sheet(
      `<row r="1" spans="1:1"><c r="A1"/></row>`,
      `<dimension ref="A1"/>`,
    );
    w.setCell(4, 3, cellXml("", "C4", 0, 1));
    w.setCell(1, 2, cellXml("", "B1", 0, 1));
    expect(w.text).toContain(`<dimension ref="A1:C4"/>`);
    expect(w.text).not.toContain("spans");
  });

  it("reads rows and cells without r by their position and writes r when they change", () => {
    const w = sheet(
      `<row><c><v>1</v></c><c><v>2</v></c></row><row><c><v>3</v></c></row><row r="5"/>`,
    );
    expect(w.cell(2, 1)?.child("v")?.text).toBe("3");
    w.moveRows((r) => (r === 1 ? 2 : r === 2 ? 1 : r));
    expect(inner(w)).toBe(
      `<row r="1"><c r="A1"><v>3</v></c></row><row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>2</v></c></row><row r="5"/>`,
    );
  });

  it("moved rows take their height along, with a prefix too", () => {
    const w = new Worksheet(
      `<x:worksheet xmlns:x="a"><x:sheetData><x:row r="2" ht="40"><x:c r="A2" s="3"/></x:row><x:row r="3" hidden="1"/></x:sheetData></x:worksheet>`,
    );
    w.moveRows((r) => (r === 2 ? 3 : 2));
    expect(w.text).toContain(
      `<x:row r="2" hidden="1"></x:row><x:row r="3" ht="40"><x:c r="A3" s="3"/></x:row>`,
    );
    w.setCell(4, 1, cellXml("x:", "A4", 0, 1));
    expect(w.text).toContain(
      `<x:row r="4"><x:c r="A4"><x:v>1</x:v></x:c></x:row>`,
    );
  });

  it("fills an empty sheetData", () => {
    const w = new Worksheet(`<worksheet ${NS}><sheetData/></worksheet>`);
    w.setCell(1, 1, cellXml("", "A1", 0, 1));
    expect(inner(w)).toBe(`<row r="1"><c r="A1"><v>1</v></c></row>`);
  });

  it("knows when a formula cell went or moved", () => {
    const rows = `<row r="2"><c r="A2"><f>1</f></c><c r="B2"/></row><row r="3"><c r="A3"/></row>`;
    const plain = sheet(rows);
    plain.setCell(3, 1, cellXml("", "A3", 0, "x"));
    expect([plain.hasFormulas, plain.formulasChanged]).toEqual([true, false]);
    const replaced = sheet(rows);
    replaced.setCell(2, 1, cellXml("", "A2", 0, "x"));
    expect([replaced.hasFormulas, replaced.formulasChanged]).toEqual([
      false,
      true,
    ]);
    const moved = sheet(rows);
    moved.moveRows((r) => 5 - r);
    expect(moved.formulasChanged).toBe(true);
  });

  it("knows when a formula cell went with its row and nothing else moved", () => {
    const w = sheet(`<row r="1"/><row r="2"><c r="A2"><f>1</f></c></row>`);
    w.moveRows((r) => (r === 2 ? null : r));
    expect(w.formulasChanged).toBe(true);
  });

  it("puts blocks at their place in the schema order", () => {
    const w = sheet("", "", `<mergeCells/><pageMargins/><extLst/>`);
    w.insertBlock("dataValidations", "<dataValidations/>");
    w.insertBlock("conditionalFormatting", `<conditionalFormatting n="1"/>`);
    w.insertBlock("conditionalFormatting", `<conditionalFormatting n="2"/>`);
    w.insertBlock("sheetViews", "<sheetViews/>");
    expect(w.frame.children.map((c) => c.name + (c.attr("n") ?? ""))).toEqual([
      "sheetViews",
      "sheetData",
      "mergeCells",
      "conditionalFormatting1",
      "conditionalFormatting2",
      "dataValidations",
      "pageMargins",
      "extLst",
    ]);
    const bare = sheet("");
    bare.insertBlock("autoFilter", "<autoFilter/>");
    expect(bare.frame.children.map((c) => c.name)).toEqual([
      "sheetData",
      "autoFilter",
    ]);
    w.remove(w.frame.all("conditionalFormatting"));
    expect(w.text).not.toContain("conditionalFormatting");
  });

  it("gives the style a missing cell would have", () => {
    const w = sheet(
      `<row r="2" s="7" customFormat="1"><c r="A2" s="2"/><c r="B2"/></row><row r="3" s="9" customFormat="false"/>`,
      `<cols><col min="3" max="5" style="4"/></cols>`,
    );
    expect(
      [
        [2, 1],
        [2, 2],
        [2, 3],
        [3, 3],
        [9, 5],
        [9, 6],
      ].map(([r, c]) => w.styleAt(r as number, c as number)),
    ).toEqual([2, 0, 7, 4, 4, 0]);
  });

  it.each([
    ["no sheetData", `<worksheet ${NS}/>`],
    [
      "rows out of order",
      `<worksheet ${NS}><sheetData><row r="2"/><row r="1"/></sheetData></worksheet>`,
    ],
    [
      "a cell that is none",
      `<worksheet ${NS}><sheetData><row r="1"><c r="?"/></row></sheetData></worksheet>`,
    ],
  ])("refuses %s", (_, text) => {
    expect(() => new Worksheet(text)).toThrow(/^unreadable/);
  });
});
