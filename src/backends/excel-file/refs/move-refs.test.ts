import { describe, expect, it } from "vitest";
import { partsOf, workbookParts, zipOf } from "@@/test/helpers/xlsx";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { Workbook } from "../book/workbook";
import { RowMap } from "./row-map";
import { checkRows, moveRows } from "./move-refs";

type Parts = Record<string, string>;

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

/** Two job rows from the header: insert one row at row 2, then old row 3 goes to row 2 and old row 2 to row 4. */
const MAP = new RowMap(4, true, [2, 0, 1, 3]);

/** Wraps sheet data in a worksheet with its namespaces, as Excel writes it. */
function sheet(rows: string, after = ""): string {
  return (
    DECL +
    `<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetData>${rows}</sheetData>${after}</worksheet>`
  );
}

/** Tracker tab: a header and three job rows; C is a formula column. */
const TRACKER_ROWS =
  '<row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c><c r="B1" t="inlineStr"><is><t>Qty</t></is></c><c r="C1" t="inlineStr"><is><t>Total</t></is></c></row>' +
  '<row r="2"><c r="A2" t="inlineStr"><is><t>Ann</t></is></c><c r="B2"><v>2</v></c><c r="C2"><f>B2*2</f><v>4</v></c></row>' +
  '<row r="3"><c r="A3" t="inlineStr"><is><t>Bob</t></is></c><c r="B3"><v>3</v></c><c r="C3"><f>B3*2</f><v>6</v></c></row>' +
  '<row r="4"><c r="A4" t="inlineStr"><is><t>Cy</t></is></c><c r="B4"><v>4</v></c><c r="C4"><f>B4*2</f><v>8</v></c></row>';

/** The workbook of the tests: Tracker (sheet1) and Other (sheet2), plus extra parts and content types. */
function fixture(
  over: Parts = {},
  types: [name: string, contentType: string][] = [],
): Parts {
  const parts: Parts = {
    ...workbookParts({
      sheets: [
        { title: "Tracker", rows: [] },
        { title: "Other", rows: [["x"]] },
      ],
    }),
    "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS),
    "xl/worksheets/sheet2.xml": sheet(
      '<row r="1"><c r="A1"><v>1</v></c></row>',
    ),
    ...over,
  };
  let ct = parts["[Content_Types].xml"] ?? "";
  for (const [name, type] of types) {
    ct = ct.replace(
      "</Types>",
      `<Override PartName="/${name}" ContentType="${type}"/></Types>`,
    );
  }
  parts["[Content_Types].xml"] = ct;
  return parts;
}

async function open(parts: Parts): Promise<Workbook> {
  return Workbook.open(await zipOf(parts));
}

/** Moves the rows, saves, and returns the saved parts as text. */
async function moved(parts: Parts, map = MAP): Promise<Parts> {
  const book = await open(parts);
  moveRows(book, map);
  return partsOf(await book.save());
}

/** The refusal text of a workbook that cannot be moved, or null when it can. */
async function refusal(parts: Parts): Promise<string | null> {
  const book = await open(parts);
  try {
    checkRows(book);
    return null;
  } catch (e) {
    if (e instanceof TrackerError) return e.message;
    throw e;
  }
}

const UNSUPPORTED = (what: string) =>
  `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`;

/** The Tracker tab rows after the move: Bob to row 2, the new row 3, Ann to row 4, Cy to row 5. */
const TRACKER_MOVED =
  '<row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c><c r="B1" t="inlineStr"><is><t>Qty</t></is></c><c r="C1" t="inlineStr"><is><t>Total</t></is></c></row>' +
  '<row r="2"><c r="A2" t="inlineStr"><is><t>Bob</t></is></c><c r="B2"><v>3</v></c><c r="C2"><f>B2*2</f><v>6</v></c></row>' +
  '<row r="4"><c r="A4" t="inlineStr"><is><t>Ann</t></is></c><c r="B4"><v>2</v></c><c r="C4"><f>B4*2</f><v>4</v></c></row>' +
  '<row r="5"><c r="A5" t="inlineStr"><is><t>Cy</t></is></c><c r="B5"><v>4</v></c><c r="C5"><f>B5*2</f><v>8</v></c></row>';

describe("moveRows: a formula in a job row", () => {
  it("moves the cell with its row and rewrites its own reference", async () => {
    const out = await moved(fixture());
    expect(out["xl/worksheets/sheet1.xml"]).toBe(sheet(TRACKER_MOVED));
  });

  it("writes nothing for an identity map", async () => {
    const book = await open(fixture());
    moveRows(book, new RowMap(4));
    expect(book.changed).toBe(false);
  });

  it("checkRows leaves the book unchanged", async () => {
    const book = await open(fixture());
    checkRows(book);
    expect(book.changed).toBe(false);
  });
});

describe("moveRows: a shared formula group", () => {
  it("writes every member out with its own row after a sort", async () => {
    const rows = TRACKER_ROWS.replace(
      '<c r="C2"><f>B2*2</f>',
      '<c r="C2"><f t="shared" ref="C2:C4" si="0">B2*2</f>',
    )
      .replace('<c r="C3"><f>B3*2</f>', '<c r="C3"><f t="shared" si="0"/>')
      .replace('<c r="C4"><f>B4*2</f>', '<c r="C4"><f t="shared" si="0"/>');
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(rows) }),
    );
    const xml = out["xl/worksheets/sheet1.xml"] ?? "";
    expect(xml).toContain('<c r="C4"><f>B4*2</f><v>4</v></c>');
    expect(xml).toContain('<c r="C2"><f>B2*2</f><v>6</v></c>');
    expect(xml).toContain('<c r="C5"><f>B5*2</f><v>8</v></c>');
    expect(xml).not.toContain('t="shared"');
  });
});

describe("moveRows: shared groups with odd members", () => {
  it("writes out a master that has no other members", async () => {
    const rows = TRACKER_ROWS.replace(
      '<c r="C2"><f>B2*2</f>',
      '<c r="C2"><f t="shared" ref="C2" si="3">B2*2</f>',
    );
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(rows) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<c r="C4"><f>B4*2</f><v>4</v></c>',
    );
  });

  it("keeps the own text of a member", async () => {
    const rows = TRACKER_ROWS.replace(
      '<c r="C2"><f>B2*2</f>',
      '<c r="C2"><f t="shared" ref="C2:C3" si="0">B2*2</f>',
    ).replace(
      '<c r="C3"><f>B3*2</f>',
      '<c r="C3"><f t="shared" si="0">B3+1</f>',
    );
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(rows) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<c r="C2"><f>B2+1</f><v>6</v></c>',
    );
  });
});

describe("moveRows: formulas of other tabs", () => {
  it("moves a single-cell reference to the main tab", async () => {
    const other = sheet(
      '<row r="1"><c r="A1"><f>Tracker!B3*2</f><v>6</v></c></row>',
    );
    const out = await moved(fixture({ "xl/worksheets/sheet2.xml": other }));
    expect(out["xl/worksheets/sheet2.xml"]).toBe(
      sheet('<row r="1"><c r="A1"><f>Tracker!B2*2</f><v>6</v></c></row>'),
    );
  });

  it("widens an absolute range that covers every job row", async () => {
    const other = sheet(
      '<row r="1"><c r="A1"><f>SUM(Tracker!$B$2:$B$4)</f><v>9</v></c></row>',
    );
    const out = await moved(fixture({ "xl/worksheets/sheet2.xml": other }));
    expect(out["xl/worksheets/sheet2.xml"]).toContain(
      "<f>SUM(Tracker!$B$2:$B$5)</f>",
    );
  });

  it("refuses a range over some of the job rows, with the cell it sits in", async () => {
    const other = sheet(
      '<row r="1"><c r="A1"><f>SUM(Tracker!$B$3:$B$4)</f></c></row>',
    );
    expect(await refusal(fixture({ "xl/worksheets/sheet2.xml": other }))).toBe(
      UNSUPPORTED("a formula in Other!A1 that uses only some of the job rows"),
    );
  });

  it("refuses a formula that works over several tabs", async () => {
    const other = sheet(
      '<row r="1"><c r="A1"><f>SUM(Tracker!B2:Other!B2)</f></c></row>',
    );
    expect(await refusal(fixture({ "xl/worksheets/sheet2.xml": other }))).toBe(
      UNSUPPORTED("a formula that works over several tabs"),
    );
  });
});

describe("moveRows: areas of the main tab", () => {
  it("moves a colour rule on rows 3:4 with its rows when they separate", async () => {
    const after =
      '<conditionalFormatting sqref="C3:C4"><cfRule type="expression" dxfId="0" priority="1"><formula>$B3&gt;2</formula></cfRule></conditionalFormatting>';
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<conditionalFormatting sqref="C2 C5"><cfRule type="expression" dxfId="0" priority="1"><formula>$B2&gt;2</formula></cfRule></conditionalFormatting>',
    );
  });

  it("widens a validation over every job row", async () => {
    const after =
      '<dataValidations count="1"><dataValidation type="list" sqref="A2:A4"><formula1>$A$2:$A$4</formula1></dataValidation></dataValidations>';
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<dataValidation type="list" sqref="A2:A5"><formula1>$A$2:$A$5</formula1>',
    );
  });

  it("moves a hyperlink ref and keeps its location", async () => {
    const after =
      '<hyperlinks><hyperlink ref="A3" location="Other!A1" display="x"/></hyperlinks>';
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<hyperlinks><hyperlink ref="A2" location="Other!A1" display="x"/></hyperlinks>',
    );
  });

  it("refuses a merge of a job row with the header, whether or not rows move", async () => {
    const after = '<mergeCells count="1"><mergeCell ref="A1:A2"/></mergeCells>';
    expect(
      await refusal(
        fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
      ),
    ).toBe(UNSUPPORTED("merged cells across job rows"));
  });

  it("refuses a merge over more than one job row", async () => {
    const after = '<mergeCells count="1"><mergeCell ref="A2:A3"/></mergeCells>';
    expect(
      await refusal(
        fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
      ),
    ).toBe(UNSUPPORTED("merged cells across job rows"));
  });

  it("moves a merge over one job row with its row", async () => {
    const after = '<mergeCells count="1"><mergeCell ref="A3:B3"/></mergeCells>';
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<mergeCells count="1"><mergeCell ref="A2:B2"/></mergeCells>',
    );
  });

  it("widens a filter that ends above the last job row to cover all rows", async () => {
    const after = '<autoFilter ref="A1:C3"/>';
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<autoFilter ref="A1:C5"/>',
    );
  });

  it("moves a one-row array formula with its row", async () => {
    const rows = TRACKER_ROWS.replace(
      '<c r="C3"><f>B3*2</f>',
      '<c r="C3"><f t="array" ref="C3">B3*2</f>',
    );
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(rows) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<c r="C2"><f t="array" ref="C2">B2*2</f><v>6</v></c>',
    );
  });

  it("refuses an array formula over more than one job row", async () => {
    const rows = TRACKER_ROWS.replace(
      '<c r="C3"><f>B3*2</f>',
      '<c r="C3"><f t="array" ref="C2:C3">B3*2</f>',
    );
    expect(
      await refusal(fixture({ "xl/worksheets/sheet1.xml": sheet(rows) })),
    ).toBe(UNSUPPORTED("an array formula across job rows"));
  });

  it("refuses a what-if data table in the main tab", async () => {
    const rows = TRACKER_ROWS.replace(
      '<c r="C3"><f>B3*2</f>',
      '<c r="C3"><f t="dataTable" ref="C3:C4" dt2D="0" dtr="0" r1="B2"/>',
    );
    expect(
      await refusal(fixture({ "xl/worksheets/sheet1.xml": sheet(rows) })),
    ).toBe(UNSUPPORTED("a what-if data table"));
  });
});

describe("moveRows: table parts of the main tab", () => {
  const TABLE_RELS =
    DECL +
    `<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="${REL}/table" Target="../tables/table1.xml"/></Relationships>`;
  function withTable(table: string, tail = ""): Parts {
    return fixture(
      {
        "xl/worksheets/sheet1.xml": sheet(
          TRACKER_ROWS,
          `${tail}<tableParts count="1"><tablePart r:id="rId1"/></tableParts>`,
        ),
        "xl/worksheets/_rels/sheet1.xml.rels": TABLE_RELS,
        "xl/tables/table1.xml": DECL + table,
      },
      [
        [
          "xl/tables/table1.xml",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml",
        ],
      ],
    );
  }

  it("moves the sort condition of a table's filter with the table's rows", async () => {
    const out = await moved(
      withTable(
        `<table xmlns="${MAIN}" id="1" name="T" displayName="T" ref="A1:C4" totalsRowCount="0"><autoFilter ref="A1:C4"><sortState ref="A2:C4"><sortCondition ref="B2:B4"/></sortState></autoFilter></table>`,
      ),
    );
    expect(out["xl/tables/table1.xml"]).toContain(
      '<sortCondition ref="B2:B5"/>',
    );
  });

  it("widens a table over every job row, with its filter", async () => {
    const out = await moved(
      withTable(
        `<table xmlns="${MAIN}" id="1" name="T" displayName="T" ref="A1:C4" totalsRowCount="0"><autoFilter ref="A1:C4"/></table>`,
      ),
    );
    expect(out["xl/tables/table1.xml"]).toBe(
      DECL +
        `<table xmlns="${MAIN}" id="1" name="T" displayName="T" ref="A1:C5" totalsRowCount="0"><autoFilter ref="A1:C5"/></table>`,
    );
  });

  it("refuses a table over some of the job rows", async () => {
    expect(
      await refusal(
        withTable(
          `<table xmlns="${MAIN}" id="1" name="T" displayName="T" ref="B3:C4" totalsRowCount="0"/>`,
        ),
      ),
    ).toBe(UNSUPPORTED("a table that covers only some of the job rows"));
  });

  it("refuses a table with a totals row", async () => {
    expect(
      await refusal(
        withTable(
          `<table xmlns="${MAIN}" id="1" name="T" displayName="T" ref="A1:C4" totalsRowCount="1"/>`,
        ),
      ),
    ).toBe(UNSUPPORTED("a table with a totals row"));
  });
});

describe("moveRows: notes of the main tab", () => {
  const NOTE_RELS =
    DECL +
    `<Relationships xmlns="${RELS_NS}">` +
    `<Relationship Id="rId1" Type="${REL}/comments" Target="../comments1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.microsoft.com/office/2017/10/relationships/threadedComment" Target="../threadedComments/threadedComment1.xml"/>` +
    `<Relationship Id="rId3" Type="${REL}/vmlDrawing" Target="../drawings/vmlDrawing1.vml"/>` +
    "</Relationships>";
  const VML =
    '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
    '<v:shape id="_x0000_s1025"><x:ClientData ObjectType="Note">' +
    "<x:Anchor>1, 15, 2, 10, 3, 15, 4, 4</x:Anchor><x:Row>2</x:Row><x:Column>1</x:Column>" +
    "</x:ClientData></v:shape></xml>";

  function withNotes(): Parts {
    return fixture({
      "xl/worksheets/sheet1.xml": sheet(
        TRACKER_ROWS,
        '<legacyDrawing r:id="rId3"/>',
      ),
      "xl/worksheets/_rels/sheet1.xml.rels": NOTE_RELS,
      "xl/comments1.xml":
        DECL +
        `<comments xmlns="${MAIN}"><commentList><comment ref="B3" authorId="0"><text><t>n</t></text></comment></commentList></comments>`,
      "xl/threadedComments/threadedComment1.xml":
        DECL +
        '<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><threadedComment ref="B3" dT="2026-12-25T00:00:00.00"><text>n</text></threadedComment></ThreadedComments>',
      "xl/drawings/vmlDrawing1.vml": VML,
    });
  }

  it("moves a comment, a threaded comment and the note's shape with its row", async () => {
    const out = await moved(withNotes());
    expect(out["xl/comments1.xml"]).toContain(
      '<comment ref="B2" authorId="0">',
    );
    expect(out["xl/threadedComments/threadedComment1.xml"]).toContain(
      '<threadedComment ref="B2" dT="2026-12-25T00:00:00.00">',
    );
    expect(out["xl/drawings/vmlDrawing1.vml"]).toContain(
      "<x:Anchor>1, 15, 1, 10, 3, 15, 3, 4</x:Anchor><x:Row>1</x:Row>",
    );
  });

  it("refuses a drawing it can't read when the tab has notes", async () => {
    const parts = withNotes();
    parts["xl/drawings/vmlDrawing1.vml"] = "<xml><broken>";
    expect(await refusal(parts)).toBe(UNSUPPORTED("a drawing it can't read"));
  });
});

describe("moveRows: names, charts, pivots and controls", () => {
  const CHART_CT =
    "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
  const PIVOT_CT =
    "application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml";

  function withWorkbook(defined: string): Parts {
    const base = workbookParts({
      sheets: [
        { title: "Tracker", rows: [] },
        { title: "Other", rows: [["x"]] },
      ],
    });
    return fixture({
      "xl/workbook.xml": String(base["xl/workbook.xml"]).replace(
        "</sheets>",
        `</sheets><definedNames>${defined}</definedNames>`,
      ),
    });
  }

  it("filters the filter name to every job row and widens a plain name", async () => {
    const parts = withWorkbook(
      '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$C$3</definedName>' +
        '<definedName name="Mine">Tracker!$B$2:$B$4</definedName>',
    );
    const out = await moved(parts);
    expect(out["xl/workbook.xml"]).toContain(
      '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$C$5</definedName>',
    );
    expect(out["xl/workbook.xml"]).toContain(
      '<definedName name="Mine">Tracker!$B$2:$B$5</definedName>',
    );
  });

  it("keeps a print area that covers only some job rows", async () => {
    const parts = withWorkbook(
      '<definedName name="_xlnm.Print_Area" localSheetId="0">Tracker!$A$3:$A$4</definedName>',
    );
    const out = await moved(parts);
    expect(out["xl/workbook.xml"]).toContain(
      '<definedName name="_xlnm.Print_Area" localSheetId="0">Tracker!$A$3:$A$4</definedName>',
    );
  });

  it("refuses a named range over some job rows, by its name", async () => {
    const parts = withWorkbook(
      '<definedName name="Mine">Tracker!$A$3:$A$4</definedName>',
    );
    expect(await refusal(parts)).toBe(
      UNSUPPORTED(
        "the named range “Mine”, which covers only some of the job rows",
      ).replace("it contains ", "it contains "),
    );
  });

  it("refuses a relative named range", async () => {
    const parts = withWorkbook(
      '<definedName name="Mine">Tracker!B2:B4</definedName>',
    );
    expect(await refusal(parts)).toBe(
      UNSUPPORTED(
        "a name, colour rule or dropdown with a relative reference to the job rows",
      ),
    );
  });

  it("moves the cells a chart uses and refuses a partial one", async () => {
    const chart = (ref: string) =>
      DECL +
      `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:f>${ref}</c:f></c:chartSpace>`;
    const out = await moved(
      fixture({ "xl/charts/chart1.xml": chart("Tracker!$G$2:$G$4") }, [
        ["xl/charts/chart1.xml", CHART_CT],
      ]),
    );
    expect(out["xl/charts/chart1.xml"]).toContain(
      "<c:f>Tracker!$G$2:$G$5</c:f>",
    );
    expect(
      await refusal(
        fixture({ "xl/charts/chart1.xml": chart("Tracker!$G$3:$G$4") }, [
          ["xl/charts/chart1.xml", CHART_CT],
        ]),
      ),
    ).toBe(UNSUPPORTED("a chart that uses only some of the job rows"));
  });

  it("widens a pivot source on the main tab and refuses a partial one", async () => {
    const pivot = (ref: string) =>
      DECL +
      `<pivotCacheDefinition xmlns="${MAIN}"><cacheSource type="worksheet"><worksheetSource ref="${ref}" sheet="Tracker"/></cacheSource></pivotCacheDefinition>`;
    const out = await moved(
      fixture({ "xl/pivotCache/pivotCacheDefinition1.xml": pivot("A1:C4") }, [
        ["xl/pivotCache/pivotCacheDefinition1.xml", PIVOT_CT],
      ]),
    );
    expect(out["xl/pivotCache/pivotCacheDefinition1.xml"]).toContain(
      'ref="A1:C5"',
    );
    expect(
      await refusal(
        fixture({ "xl/pivotCache/pivotCacheDefinition1.xml": pivot("A3:C4") }, [
          ["xl/pivotCache/pivotCacheDefinition1.xml", PIVOT_CT],
        ]),
      ),
    ).toBe(UNSUPPORTED("a pivot table that uses only some of the job rows"));
  });

  /** The relationships of a tab's part: one pivot table, at the given target. */
  const pivotRels = (target: string) =>
    DECL +
    `<Relationships xmlns="${RELS_NS}"><Relationship Id="rId9" Type="${REL}/pivotTable" Target="${target}"/></Relationships>`;

  it("refuses a pivot table placed on the tracker tab, wherever it sits", async () => {
    const parts = fixture({
      "xl/worksheets/_rels/sheet1.xml.rels": pivotRels(
        "../pivotTables/pivotTable1.xml",
      ),
      "xl/pivotTables/pivotTable1.xml":
        DECL +
        `<pivotTableDefinition xmlns="${MAIN}"><location ref="K2:L5" firstHeaderRow="1" firstDataRow="1" firstDataCol="1"/></pivotTableDefinition>`,
    });
    expect(await refusal(parts)).toBe(
      UNSUPPORTED("a pivot table in the tracker tab"),
    );
  });

  it("keeps a pivot on another tab that reads the tracker tab, and widens its source", async () => {
    const pivot =
      DECL +
      `<pivotCacheDefinition xmlns="${MAIN}"><cacheSource type="worksheet"><worksheetSource ref="A1:C4" sheet="Tracker"/></cacheSource></pivotCacheDefinition>`;
    const parts = fixture(
      {
        "xl/worksheets/_rels/sheet2.xml.rels": pivotRels(
          "../pivotTables/pivotTable1.xml",
        ),
        "xl/pivotCache/pivotCacheDefinition1.xml": pivot,
      },
      [["xl/pivotCache/pivotCacheDefinition1.xml", PIVOT_CT]],
    );
    expect(await refusal(parts)).toBeNull();
    const out = await moved(parts);
    expect(out["xl/pivotCache/pivotCacheDefinition1.xml"]).toContain(
      'ref="A1:C5"',
    );
  });

  it("moves the cell a form control is linked to", async () => {
    const ctrl =
      DECL +
      '<formControlPr xmlns="urn:x" fmlaLink="$B$3" fmlaRange="$A$2:$A$4"/>';
    const parts = fixture({
      "xl/worksheets/sheet1.xml": sheet(
        TRACKER_ROWS,
        '<legacyDrawing r:id="rId1"/>',
      ),
      "xl/worksheets/_rels/sheet1.xml.rels":
        DECL +
        `<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="${REL}/ctrlProp" Target="../ctrlProps/ctrlProp1.xml"/></Relationships>`,
      "xl/ctrlProps/ctrlProp1.xml": ctrl,
    });
    const out = await moved(parts);
    expect(out["xl/ctrlProps/ctrlProp1.xml"]).toContain(
      'fmlaLink="$B$2" fmlaRange="$A$2:$A$5"',
    );
  });
});

describe("moveRows: the rest of the table", () => {
  it("drops the calculation chain with its relationship", async () => {
    const rels = String(
      workbookParts({ sheets: [{ title: "Tracker", rows: [] }] })[
        "xl/_rels/workbook.xml.rels"
      ],
    );
    const parts = fixture({
      "xl/_rels/workbook.xml.rels": rels.replace(
        "</Relationships>",
        `<Relationship Id="rId9" Type="${REL}/calcChain" Target="calcChain.xml"/></Relationships>`,
      ),
      "xl/calcChain.xml":
        DECL + `<calcChain xmlns="${MAIN}"><c r="C2" i="1"/></calcChain>`,
    });
    const out = await moved(parts);
    expect(out["xl/calcChain.xml"]).toBeUndefined();
    expect(out["xl/_rels/workbook.xml.rels"]).not.toContain("calcChain");
  });

  it("refuses a dropdown on another tab with a relative reference to the job rows", async () => {
    const other = sheet(
      `<row r="1"><c r="A1"><v>1</v></c></row>`,
      '<dataValidations count="1"><dataValidation type="list" sqref="A1"><formula1>Tracker!B2</formula1></dataValidation></dataValidations>',
    );
    expect(await refusal(fixture({ "xl/worksheets/sheet2.xml": other }))).toBe(
      UNSUPPORTED(
        "a name, colour rule or dropdown with a relative reference to the job rows",
      ),
    );
  });

  it("moves an extension sparkline's data range and its location", async () => {
    const after =
      '<extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">' +
      "<x14:sparklineGroups><x14:sparklineGroup><x14:sparklines><x14:sparkline>" +
      "<xm:f>Tracker!B2:B4</xm:f><xm:sqref>D2:D4</xm:sqref>" +
      "</x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>";
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      "<xm:f>Tracker!B2:B5</xm:f><xm:sqref>D2:D5</xm:sqref>",
    );
  });

  it("widens the ignored-error and protected areas over every job row", async () => {
    const after =
      '<ignoredErrors><ignoredError sqref="C2:C4" formula="1"/></ignoredErrors>';
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<ignoredError sqref="C2:C5" formula="1"/>',
    );
  });

  it("moves a filter's sort state and its conditions to the header and the last job row", async () => {
    const after =
      '<autoFilter ref="A1:C4"><sortState ref="A2:C4"><sortCondition ref="B2:B4"/></sortState></autoFilter>';
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<autoFilter ref="A1:C5"><sortState ref="A2:C5"><sortCondition ref="B2:B5"/></sortState></autoFilter>',
    );
  });
});

describe("moveRows: a colour rule that covers only some job rows", () => {
  it("refuses it by its kind", async () => {
    const other = sheet(
      '<row r="1"><c r="A1"><v>1</v></c></row>',
      '<conditionalFormatting sqref="A1"><cfRule type="expression" dxfId="0" priority="1"><formula>Tracker!$B$3:$B$4&gt;1</formula></cfRule></conditionalFormatting>',
    );
    expect(await refusal(fixture({ "xl/worksheets/sheet2.xml": other }))).toBe(
      UNSUPPORTED(
        "a colour rule or dropdown that uses only some of the job rows",
      ),
    );
  });
});

describe("moveRows: colour scales, data bars and icon sets", () => {
  it("maps a formula cfvo value and keeps plain numbers and min/max", async () => {
    const after =
      '<conditionalFormatting sqref="C2:C4"><cfRule type="colorScale" priority="1"><colorScale>' +
      '<cfvo type="min"/><cfvo type="formula" val="$B$3"/><cfvo type="num" val="50"/><cfvo type="max"/>' +
      '<color rgb="FFFF0000"/><color rgb="FF00FF00"/><color rgb="FF0000FF"/><color rgb="FF000000"/>' +
      "</colorScale></cfRule></conditionalFormatting>";
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
    );
    const xml = out["xl/worksheets/sheet1.xml"] ?? "";
    expect(xml).toContain('<cfvo type="formula" val="$B$2"/>');
    expect(xml).toContain('<cfvo type="num" val="50"/>');
    expect(xml).toContain('<cfvo type="min"/>');
  });
});

describe("moveRows: charts found by content type", () => {
  const CHART_CT =
    "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";

  it("maps the sqref of a filtered series, in a chart part under any folder", async () => {
    const chart =
      DECL +
      '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:c15="http://schemas.microsoft.com/office/drawing/2012/chart">' +
      "<c:ser><c:val><c:numRef><c:f>Tracker!$G$2:$G$4</c:f>" +
      "<c:extLst><c:ext><c15:filteredSeriesTitle/><c15:formulaRef><c15:sqref>Tracker!$G$2:$G$4</c15:sqref></c15:formulaRef></c:ext></c:extLst>" +
      "</c:numRef></c:val></c:ser></c:chartSpace>";
    const out = await moved(
      fixture({ "xl/drawings/extra.xml": chart }, [
        ["xl/drawings/extra.xml", CHART_CT],
      ]),
    );
    expect(out["xl/drawings/extra.xml"]).toContain(
      "<c15:sqref>Tracker!$G$2:$G$5</c15:sqref>",
    );
    expect(out["xl/drawings/extra.xml"]).toContain(
      "<c:f>Tracker!$G$2:$G$5</c:f>",
    );
  });
});

describe("moveRows: VML anchors", () => {
  it("keeps the top row at zero when a note moves above the first row", async () => {
    const vml =
      '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
      '<v:shape><x:ClientData ObjectType="Note"><x:Anchor>1, 15, 0, 10, 3, 15, 4, 4</x:Anchor>' +
      "<x:Row>2</x:Row><x:Column>1</x:Column></x:ClientData></v:shape></xml>";
    const rels =
      DECL +
      `<Relationships xmlns="${RELS_NS}"><Relationship Id="rId3" Type="${REL}/vmlDrawing" Target="../drawings/vmlDrawing1.vml"/></Relationships>`;
    const out = await moved(
      fixture({
        "xl/worksheets/sheet1.xml": sheet(
          TRACKER_ROWS,
          '<legacyDrawing r:id="rId3"/>',
        ),
        "xl/worksheets/_rels/sheet1.xml.rels": rels,
        "xl/drawings/vmlDrawing1.vml": vml,
      }),
    );
    expect(out["xl/drawings/vmlDrawing1.vml"]).toContain(
      "<x:Anchor>1, 15, 0, 10, 3, 15, 4, 4</x:Anchor><x:Row>1</x:Row>",
    );
  });
});

describe("moveRows: hand-typed hyperlink locations", () => {
  it("leaves a location the tokeniser cannot read as it is", async () => {
    // The tab must name the main tab somewhere, or its links are not read at all.
    const other = sheet(
      '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f>Tracker!B2</f><v>2</v></c></row>',
      '<hyperlinks><hyperlink ref="A1" location="O\'Brien!A1"/></hyperlinks>',
    );
    const out = await moved(fixture({ "xl/worksheets/sheet2.xml": other }));
    expect(out["xl/worksheets/sheet2.xml"]).toContain('location="O\'Brien!A1"');
  });

  it("still refuses a location that covers only some job rows", async () => {
    const other = sheet(
      '<row r="1"><c r="A1"><v>1</v></c></row>',
      '<hyperlinks><hyperlink ref="A1" location="Tracker!$A$3:$A$4"/></hyperlinks>',
    );
    expect(await refusal(fixture({ "xl/worksheets/sheet2.xml": other }))).toBe(
      UNSUPPORTED("a formula in Other!A1 that uses only some of the job rows"),
    );
  });
});

describe("moveRows: sparkline date axis and cell watches", () => {
  it("maps the date axis formula of a sparkline group", async () => {
    const after =
      '<extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">' +
      "<x14:sparklineGroups><x14:sparklineGroup><xm:f>Tracker!$A$2:$A$4</xm:f><x14:sparklines><x14:sparkline>" +
      "<xm:f>Tracker!B2:B4</xm:f><xm:sqref>D2</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>";
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      "<xm:f>Tracker!$A$2:$A$5</xm:f>",
    );
  });

  it("moves a scenario input cell and a cell watch with their row", async () => {
    const after =
      '<scenarios current="0" show="0"><scenario name="s" count="1"><inputCells r="B3" val="5"/></scenario></scenarios>' +
      '<cellWatches count="1"><cellWatch r="B3"/></cellWatches>';
    const out = await moved(
      fixture({ "xl/worksheets/sheet1.xml": sheet(TRACKER_ROWS, after) }),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<inputCells r="B2" val="5"/>',
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain('<cellWatch r="B2"/>');
  });
});
