import { describe, expect, it } from "vitest";
import { parseXml, serializeXml } from "./xml";
import { expandSharedFormulas } from "./shared-formulas";

const sheetData = (rows: string): string =>
  `<sheetData xmlns="x">${rows}</sheetData>`;

describe("shared formulas (excel PRD §5)", () => {
  it("writes each copy of a shared formula with its own references", () => {
    const doc = parseXml(
      sheetData(
        '<row r="2"><c r="B2"><f t="shared" ref="B2:B3" si="0">A2*2</f><v>2</v></c></row>' +
          '<row r="3"><c r="B3"><f t="shared" si="0"/><v>4</v></c></row>',
      ),
    );
    expandSharedFormulas(doc.root);
    expect(serializeXml(doc)).toContain('<c r="B3"><f>A3*2</f><v>4</v></c>');
    expect(serializeXml(doc)).toContain('<c r="B2"><f>A2*2</f><v>2</v></c>');
  });

  it("expands only the groups its predicate keeps", () => {
    const doc = parseXml(
      sheetData(
        '<row r="2"><c r="B2"><f t="shared" ref="B2:B3" si="0">Tracker!A2</f></c><c r="C2"><f t="shared" ref="C2:C3" si="1">A2+1</f></c></row>' +
          '<row r="3"><c r="B3"><f t="shared" si="0"/></c><c r="C3"><f t="shared" si="1"/></c></row>',
      ),
    );
    expandSharedFormulas(doc.root, (text) => text.includes("Tracker"));
    const out = serializeXml(doc);
    expect(out).toContain("<f>Tracker!A3</f>");
    expect(out).toContain('<f t="shared" si="1"/>');
  });

  it("refuses a copy whose master is missing", () => {
    const doc = parseXml(
      sheetData('<row r="3"><c r="B3"><f t="shared" si="9"/></c></row>'),
    );
    expect(() => expandSharedFormulas(doc.root)).toThrow(
      "shared formula 9 has no master",
    );
  });
});
