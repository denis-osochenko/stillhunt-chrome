import { describe, expect, it } from "vitest";
import {
  jobRows,
  partText,
  rels,
  reversed,
  tracker,
  type Tracker,
} from "@@/test/helpers/tracker-xlsx";
import { MAIN_NS } from "@@/test/helpers/xlsx";
import { moveRows } from "./moves";

const X14 =
  'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" ' +
  'xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"';

async function moved(of: Tracker, inserted = 0) {
  const book = await tracker(of);
  moveRows(book.wb, book.main, reversed(inserted));
  return {
    ...book,
    xml: (path: string) => partText(book.wb, path),
    sheet: () => partText(book.wb, book.main.path),
    other: () => partText(book.wb, book.notes.path),
  };
}

const f = (ref: string, formula: string) =>
  `<c r="${ref}"><f>${formula}</f></c>`;

describe("moveRows: cells", () => {
  it("moves rows with their styles and heights", async () => {
    const rows = jobRows().replace('<row r="2">', '<row r="2" ht="30">');
    const { main, sheet } = await moved({ rows });
    expect(main.values().map((r) => r[0])).toEqual([
      "Company",
      "J5",
      "J4",
      "J3",
      "J2",
    ]);
    expect(sheet()).toContain('<row r="5" ht="30">');
  });

  it("makes the new row the free one and shifts what is below", async () => {
    const rows = jobRows({}, `<row r="7">${f("B7", "COUNTA(A2:A5)")}</row>`);
    const { main, sheet } = await moved({ rows }, 1);
    expect(main.values().map((r) => r?.[0])).toEqual([
      "Company",
      undefined,
      "J5",
      "J4",
      "J3",
      "J2",
    ]);
    expect(sheet()).toContain('<c r="B8"><f>COUNTA(A2:A6)</f>');
  });

  it("puts the new row between the old ones", async () => {
    const { wb, main } = await tracker();
    moveRows(wb, main, {
      sheet: "Tracker",
      lastJob: 5,
      inserted: 1,
      to: (row) => (row < 4 ? row : row + 1),
    });
    expect(main.values().map((r) => r?.[0])).toEqual([
      "Company",
      "J2",
      "J3",
      undefined,
      "J4",
      "J5",
    ]);
  });

  it("rewrites formulas on every tab, shared ones too", async () => {
    const { main, sheet, other } = await moved({
      rows: jobRows({
        2: '<c r="B2"><f t="shared" ref="B2:B5" si="0">A2</f></c>',
        3: '<c r="B3"><f t="shared" si="0"/></c>',
        4: '<c r="B4"><f t="shared" si="0"/></c>',
        5: '<c r="B5"><f t="shared" si="0"/></c>',
      }),
      notes:
        `<row r="1"><c r="A1"><f t="shared" ref="A1:A2" si="3">Tracker!A2</f></c></row>` +
        `<row r="2"><c r="A2"><f t="shared" si="3"/></c></row>` +
        `<row r="3">${f("A3", "SUM(Tracker!$E$2:$E$5)+A1")}</row>`,
    });
    expect(main.formulaCells().size).toBe(4);
    expect(sheet()).toContain('<c r="B5"><f>A5</f>');
    expect(sheet()).toContain('<c r="B2"><f>A2</f>');
    expect(other()).toContain("<f>Tracker!A5</f>");
    expect(other()).toContain("<f>Tracker!A4</f>");
    expect(other()).toContain("<f>SUM(Tracker!$E$2:$E$5)+A1</f>");
  });

  it("moves an array formula of one job", async () => {
    const { sheet } = await moved({
      rows: jobRows({
        2: '<c r="B2"><f t="array" ref="B2">SUM(LEN(A2))</f></c>',
      }),
    });
    expect(sheet()).toContain('<f t="array" ref="B5">SUM(LEN(A5))</f>');
  });

  it("leaves tabs without a change alone", async () => {
    const { wb, main, notes } = await tracker({
      notes: `<row r="1">${f("A1", "B1*2")}</row>`,
    });
    const before = wb.parts.zipEntries().find((e) => e.name === notes.path);
    moveRows(wb, main, reversed());
    expect(wb.parts.zipEntries()).toContain(before);
  });

  it("does nothing for a move that keeps every row", async () => {
    const { wb, main } = await tracker();
    moveRows(wb, main, {
      sheet: "Tracker",
      lastJob: 5,
      inserted: 0,
      to: (row) => row,
    });
    expect(wb.parts.changed).toBe(false);
  });

  it("refuses before changing anything", async () => {
    const { wb, main } = await tracker({
      notes: `<row r="1">${f("A1", "SUM(Tracker!A2:A3)")}</row>`,
    });
    expect(() => moveRows(wb, main, reversed(1))).toThrow(
      "references to only some of the jobs",
    );
    expect(wb.parts.changed).toBe(false);
  });
});

describe("moveRows: the tracker tab's own lists", () => {
  it("moves merges, links, protected ranges and ignored errors", async () => {
    const { sheet } = await moved({
      tail:
        '<protectedRanges><protectedRange name="p" sqref="A2:B3"/></protectedRanges>' +
        '<mergeCells><mergeCell ref="B2:C2"/></mergeCells>' +
        '<hyperlinks><hyperlink ref="A3" location="Tracker!A2"/><hyperlink ref="A2:A5" location="Notes!A1"/></hyperlinks>' +
        '<ignoredErrors><ignoredError sqref="A2" numberStoredAsText="1"/></ignoredErrors>',
    });
    expect(sheet()).toContain('<mergeCell ref="B5:C5"/>');
    expect(sheet()).toContain('<hyperlink ref="A4" location="Tracker!A5"/>');
    expect(sheet()).toContain('<hyperlink ref="A2:A5"');
    expect(sheet()).toContain('<protectedRange name="p" sqref="A4:B5"/>');
    expect(sheet()).toContain('<ignoredError sqref="A5"');
  });

  it("stretches the filter and its sort state over a new row", async () => {
    const { sheet } = await moved(
      {
        tail: '<autoFilter ref="A1:C5"><sortState ref="A2:C5"><sortCondition ref="A2:A5"/></sortState></autoFilter>',
      },
      1,
    );
    expect(sheet()).toContain('<autoFilter ref="A1:C6">');
    expect(sheet()).toContain('<sortState ref="A2:C6">');
    expect(sheet()).toContain('<sortCondition ref="A2:A6"/>');
  });

  it("splits a colour rule and a dropdown on some rows", async () => {
    const { sheet } = await moved({
      tail:
        '<conditionalFormatting sqref="A2:A3"><cfRule type="expression" priority="1"><formula>$C2="x"</formula></cfRule></conditionalFormatting>' +
        '<conditionalFormatting sqref="B2 B4"><cfRule type="expression" priority="2"><formula>$A$2="x"</formula></cfRule></conditionalFormatting>' +
        '<dataValidations count="1"><dataValidation type="list" sqref="C3"><formula1>$A3:$B3</formula1></dataValidation></dataValidations>',
    });
    expect(sheet()).toContain('sqref="A4:A5"');
    expect(sheet()).toContain('<formula>$C4="x"</formula>');
    expect(sheet()).toContain('sqref="B3 B5"');
    expect(sheet()).toContain('<formula>$A$5="x"</formula>');
    expect(sheet()).toContain('sqref="C4"><formula1>$A4:$B4</formula1>');
  });

  it("refuses a split rule that looks two rows up, before changing anything", async () => {
    const { wb, main } = await tracker({
      tail: '<conditionalFormatting sqref="A3:A4"><cfRule><formula>$B1=1</formula></cfRule></conditionalFormatting>',
    });
    expect(() => moveRows(wb, main, reversed())).toThrow(
      "references to only some of the jobs",
    );
    expect(wb.parts.changed).toBe(false);
  });

  it("follows x14 rules, dropdowns and sparklines in extLst", async () => {
    const { sheet } = await moved({
      tail:
        `<extLst ${X14}><ext>` +
        "<x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule><xm:f>$B2&gt;Tracker!$A$2</xm:f></x14:cfRule><xm:sqref>B2</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings>" +
        "<x14:dataValidations><x14:dataValidation><x14:formula1><xm:f>Notes!$A$1:$A$3</xm:f></x14:formula1><xm:sqref>C3</xm:sqref></x14:dataValidation></x14:dataValidations>" +
        "<x14:sparklineGroups><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>Tracker!B2:D2</xm:f><xm:sqref>E2</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups>" +
        "</ext></extLst>",
    });
    expect(sheet()).toContain("<xm:f>$B5&gt;Tracker!$A$5</xm:f>");
    expect(sheet()).toContain("<xm:sqref>B5</xm:sqref>");
    expect(sheet()).toContain("<xm:sqref>C4</xm:sqref>");
    expect(sheet()).toContain("<xm:f>Tracker!B5:D5</xm:f>");
    expect(sheet()).toContain("<xm:sqref>E5</xm:sqref>");
  });
});

describe("moveRows: other parts", () => {
  it("rewrites defined names but not relative rows or print areas", async () => {
    const workbook =
      `<workbook xmlns="${MAIN_NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      '<sheets><sheet name="Tracker" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets>' +
      "<definedNames>" +
      '<definedName name="one">Tracker!$A$2</definedName>' +
      '<definedName name="all">Tracker!$A$2:$A$5</definedName>' +
      '<definedName name="rel">Tracker!$A2</definedName>' +
      '<definedName name="_xlnm.Print_Area" localSheetId="0">Tracker!$A$1:$C$3</definedName>' +
      '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$C$5</definedName>' +
      "</definedNames></workbook>";
    const { xml } = await moved({ extra: { "xl/workbook.xml": workbook } }, 1);
    const out = xml("xl/workbook.xml");
    expect(out).toContain('name="one">Tracker!$A$6<');
    expect(out).toContain('name="all">Tracker!$A$2:$A$6<');
    expect(out).toContain('name="rel">Tracker!$A2<');
    expect(out).toContain(">Tracker!$A$1:$C$3<");
    expect(out).toContain(">Tracker!$A$1:$C$6<");
  });

  it("moves comments, threaded comments and their shapes", async () => {
    const vml =
      '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
      '<v:shape><x:ClientData ObjectType="Note"><x:Anchor>1, 15, 1, 2, 3, 15, 4, 4</x:Anchor><x:Row>1</x:Row><x:Column>0</x:Column></x:ClientData></v:shape></xml>';
    const { xml } = await moved({
      extra: {
        "xl/worksheets/_rels/sheet1.xml.rels": rels(
          ["comments", "../comments1.xml"],
          ["vmlDrawing", "../drawings/vmlDrawing1.vml"],
          ["threadedComment", "../threadedComments/t1.xml"],
        ),
        "xl/comments1.xml": `<comments xmlns="${MAIN_NS}"><commentList><comment ref="A2"/></commentList></comments>`,
        "xl/drawings/vmlDrawing1.vml": vml,
        "xl/threadedComments/t1.xml": `<ThreadedComments><threadedComment ref="A2"/></ThreadedComments>`,
      },
    });
    expect(xml("xl/comments1.xml")).toContain('ref="A5"');
    expect(xml("xl/threadedComments/t1.xml")).toContain('ref="A5"');
    const out = xml("xl/drawings/vmlDrawing1.vml");
    expect(out).toContain("<x:Row>4</x:Row>");
    expect(out).toContain("<x:Anchor>1, 15, 4, 2, 3, 15, 7, 4</x:Anchor>");
  });

  it("grows a table over all jobs", async () => {
    const { xml } = await moved(
      {
        extra: {
          "xl/worksheets/_rels/sheet1.xml.rels": rels([
            "table",
            "../tables/table1.xml",
          ]),
          "xl/tables/table1.xml": `<table xmlns="${MAIN_NS}" ref="A1:B5"><autoFilter ref="A1:B5"/></table>`,
        },
      },
      1,
    );
    expect(xml("xl/tables/table1.xml")).toContain(
      'ref="A1:B6"><autoFilter ref="A1:B6"/>',
    );
  });

  it("rewrites charts of both kinds and pivot sources", async () => {
    const C = 'xmlns:c="urn:c"';
    const { xml } = await moved(
      {
        extra: {
          "xl/worksheets/_rels/sheet2.xml.rels": rels([
            "drawing",
            "../drawings/drawing1.xml",
          ]),
          "xl/drawings/drawing1.xml": "<wsDr/>",
          "xl/drawings/_rels/drawing1.xml.rels": rels(
            ["chart", "../charts/chart1.xml"],
            ["chartEx", "../charts/chartEx1.xml"],
          ),
          "xl/charts/chart1.xml": `<c:chartSpace ${C}><c:f>Tracker!$A$2:$A$5</c:f><c:f>Tracker!$B$2</c:f></c:chartSpace>`,
          "xl/charts/chartEx1.xml": `<cx:chartSpace xmlns:cx="urn:cx"><cx:f>Tracker!$A$2:$A$5</cx:f></cx:chartSpace>`,
          "xl/_rels/workbook.xml.rels": rels(
            ["worksheet", "worksheets/sheet1.xml"],
            ["worksheet", "worksheets/sheet2.xml"],
            ["pivotCacheDefinition", "pivotCache/p1.xml"],
          ),
          "xl/pivotCache/p1.xml": `<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource ref="A1:B5" sheet="Tracker"/></cacheSource></pivotCacheDefinition>`,
        },
      },
      1,
    );
    expect(xml("xl/charts/chart1.xml")).toContain(
      "<c:f>Tracker!$A$2:$A$6</c:f><c:f>Tracker!$B$6</c:f>",
    );
    expect(xml("xl/charts/chartEx1.xml")).toContain("Tracker!$A$2:$A$6");
    expect(xml("xl/pivotCache/p1.xml")).toContain('ref="A1:B6"');
  });
});
