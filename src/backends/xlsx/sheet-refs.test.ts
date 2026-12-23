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
      '<worksheet xmlns="x"><conditionalFormatting sqref="F2:F9"><cfRule type="expression" dxfId="0" priority="1"><formula>Tracker!$C2="x"</formula></cfRule></conditionalFormatting></worksheet>',
    );
    expect(() => refuseRulesOn(doc.root, "Tracker")).toThrow(UnsafeRows);
    expect(() => remapSheetStructure(doc.root, SWAP, "Tracker")).toThrow(
      "a rule that refers to rows that move",
    );
  });

  it("shifts the rows of a legacy drawing's notes", () => {
    const vml =
      "<x:Row>1</x:Row><x:Anchor>2, 15, 1, 10, 4, 15, 4, 4</x:Anchor>";
    expect(shiftVml(vml, SWAP)).toBe(
      "<x:Row>2</x:Row><x:Anchor>2, 15, 2, 10, 4, 15, 4, 4</x:Anchor>",
    );
  });
});
