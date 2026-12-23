import { describe, expect, it } from "vitest";
import { UnsafeRows, rowMapOf } from "./refs";
import { parseXml, serializeXml } from "./xml";
import { refuseRulesOn, remapSheetStructure, shiftVml } from "./sheet-refs";

// Old rows 2 and 3 swap places: new row 2 is old row 3, new row 3 is old row 2.
const SWAP = rowMapOf([0, 2, 1], 3);

describe("sheet-refs: structures that refer to rows (excel PRD §5)", () => {
  it("moves merges, links, filters and the user's own format ranges with their rows", () => {
    const doc = parseXml(
      '<worksheet xmlns="x"><mergeCells count="1"><mergeCell ref="A2:B2"/></mergeCells>' +
        '<conditionalFormatting sqref="F2:F3"><cfRule type="cellIs" dxfId="0" priority="1" operator="equal"><formula>"x"</formula></cfRule></conditionalFormatting>' +
        '<hyperlinks><hyperlink ref="A3" location="Journal!A1"/></hyperlinks><autoFilter ref="A1:H3"/></worksheet>',
    );
    remapSheetStructure(doc.root, SWAP, "Tracker");
    const out = serializeXml(doc);
    expect(out).toContain('<mergeCell ref="A3:B3"/>');
    expect(out).toContain('<hyperlink ref="A2" location="Journal!A1"/>');
    expect(out).toContain('<autoFilter ref="A1:H3"/>');
    expect(out).toContain('sqref="F2:F3"');
  });

  it("refuses a user's rule that refers to the tracker's rows", () => {
    const doc = parseXml(
      '<worksheet xmlns="x"><conditionalFormatting sqref="F2:F9"><cfRule type="expression" dxfId="0" priority="1"><formula>Tracker!$C3="x"</formula></cfRule></conditionalFormatting></worksheet>',
    );
    expect(() => refuseRulesOn(doc.root, "Tracker")).toThrow(UnsafeRows);
    expect(() => remapSheetStructure(doc.root, SWAP, "Tracker")).toThrow(
      "a rule that refers to rows that move",
    );
  });

  it("keeps a user's formula rules that refer only to the top row of their range, with their range", () => {
    // $F2 and SEARCH(..., F2) over A2:F100: row 2 is the top row of the range, so each row evaluates its own data.
    const xml =
      '<worksheet xmlns="x">' +
      '<conditionalFormatting sqref="A2:F100"><cfRule type="expression" dxfId="0" priority="1"><formula>$F2="urgent"</formula></cfRule></conditionalFormatting>' +
      '<conditionalFormatting sqref="A2:F100"><cfRule type="expression" dxfId="0" priority="2"><formula>NOT(ISERROR(SEARCH("x",F2)))</formula></cfRule></conditionalFormatting>' +
      "</worksheet>";
    const doc = parseXml(xml);
    remapSheetStructure(doc.root, SWAP, "Tracker");
    expect(serializeXml(doc)).toBe(xml);
  });

  it("moves a rule on one job's row with the job, and its formula with that row", () => {
    // Globex (row 3) is sorted to row 2: its rule moves to row 2, and $C3 becomes $C2 so it still reads its own row.
    const doc = parseXml(
      '<worksheet xmlns="x"><conditionalFormatting sqref="A3:I3"><cfRule type="expression" dxfId="0" priority="1"><formula>$C3="Offer"</formula></cfRule></conditionalFormatting></worksheet>',
    );
    remapSheetStructure(doc.root, SWAP, "Tracker");
    const out = serializeXml(doc);
    expect(out).toContain('<conditionalFormatting sqref="A2:I2">');
    expect(out).toContain('<formula>$C2="Offer"</formula>');
  });

  it("keeps a whole-table rule over the table, and grows it over an inserted job", () => {
    const insert = rowMapOf([0, null, 1], 2);
    const doc = parseXml(
      '<worksheet xmlns="x"><conditionalFormatting sqref="A2:I100"><cfRule type="expression" dxfId="0" priority="1"><formula>$C2="Offer"</formula></cfRule></conditionalFormatting></worksheet>',
    );
    remapSheetStructure(doc.root, insert, "Tracker");
    const out = serializeXml(doc);
    expect(out).toContain('<conditionalFormatting sqref="A2:I101">');
    expect(out).toContain('<formula>$C2="Offer"</formula>');
  });

  it("keeps a rule over the last job covering it after an insert above", () => {
    const insert = rowMapOf([0, null, 1, 2], 3);
    const doc = parseXml(
      '<worksheet xmlns="x"><conditionalFormatting sqref="A2:I3"><cfRule type="expression" dxfId="0" priority="1"><formula>$C2="Offer"</formula></cfRule></conditionalFormatting></worksheet>',
    );
    remapSheetStructure(doc.root, insert, "Tracker");
    const out = serializeXml(doc);
    expect(out).toContain('<conditionalFormatting sqref="A3:I4">');
    expect(out).toContain('<formula>$C3="Offer"</formula>');
  });

  it("refuses a user's formula rule whose row reference is absolute or names another row", () => {
    for (const formula of ['$F1="urgent"', '$F$2="urgent"', "SUM(F2:F3)>0"]) {
      const doc = parseXml(
        `<worksheet xmlns="x"><conditionalFormatting sqref="A2:F100"><cfRule type="expression" dxfId="0" priority="1"><formula>${formula.replace(/"/g, "&quot;")}</formula></cfRule></conditionalFormatting></worksheet>`,
      );
      expect(
        () => remapSheetStructure(doc.root, SWAP, "Tracker"),
        formula,
      ).toThrow(UnsafeRows);
    }
  });

  it("moves the range of a rule in the extension list with its row, as a classic range", () => {
    const xml =
      '<worksheet xmlns="x" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><extLst>' +
      '<ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">' +
      '<x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="dataBar" id="{1}"><x14:dataBar minLength="0" maxLength="100"/></x14:cfRule>' +
      "<xm:sqref>F3</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst></worksheet>";
    const doc = parseXml(xml);
    remapSheetStructure(doc.root, SWAP, "Tracker");
    expect(serializeXml(doc)).toBe(
      xml.replace("<xm:sqref>F3</xm:sqref>", "<xm:sqref>F2</xm:sqref>"),
    );
  });

  it("refuses an extension-list rule whose formula refers to another row", () => {
    const doc = parseXml(
      '<worksheet xmlns="x" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><extLst>' +
        '<ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">' +
        '<x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="expression" id="{2}"><xm:f>$C3="x"</xm:f></x14:cfRule>' +
        "<xm:sqref>F2:F9</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst></worksheet>",
    );
    expect(() => remapSheetStructure(doc.root, SWAP, "Tracker")).toThrow(
      "a rule that refers to rows that move",
    );
  });

  it("shifts a legacy drawing's note and its whole anchor by the note's own move", () => {
    // The note's cell (row 2) moves to row 3: its box moves down with it, and stays below its top.
    const vml =
      '<x:ClientData ObjectType="Note"><x:Anchor>2, 15, 1, 10, 4, 15, 4, 4</x:Anchor><x:Row>1</x:Row></x:ClientData>';
    expect(shiftVml(vml, SWAP)).toBe(
      '<x:ClientData ObjectType="Note"><x:Anchor>2, 15, 2, 10, 4, 15, 5, 4</x:Anchor><x:Row>2</x:Row></x:ClientData>',
    );
  });

  it("moves a format's range once, however many of the user's rules share its block", () => {
    // F3 moves to F2 once; a second shift of the same range would take it to F3 again.
    const doc = parseXml(
      '<worksheet xmlns="x"><conditionalFormatting sqref="F3">' +
        '<cfRule type="cellIs" dxfId="0" priority="1" operator="equal"><formula>"a"</formula></cfRule>' +
        '<cfRule type="cellIs" dxfId="0" priority="2" operator="equal"><formula>"b"</formula></cfRule>' +
        "</conditionalFormatting></worksheet>",
    );
    remapSheetStructure(doc.root, SWAP, "Tracker");
    expect(serializeXml(doc)).toContain('<conditionalFormatting sqref="F2">');
  });

  it("never leaves a note box with its bottom above its top", () => {
    const vml =
      '<v:shape><x:ClientData ObjectType="Note"><x:Anchor>2, 15, 1, 10, 3, 15, 2, 4</x:Anchor><x:Row>1</x:Row></x:ClientData></v:shape>';
    expect(shiftVml(vml, SWAP)).toContain(
      "<x:Anchor>2, 15, 2, 10, 3, 15, 3, 4</x:Anchor>",
    );
  });
});
