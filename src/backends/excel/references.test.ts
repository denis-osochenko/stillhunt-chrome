import { describe, expect, it } from "vitest";
import { JOBS, refTo, setup } from "@@/test/helpers/excel-tracker";
import { readXlsx } from "@@/test/helpers/xlsx";

const CHART =
  "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
const DRAWING = "application/vnd.openxmlformats-officedocument.drawing+xml";
const SHEETML = "application/vnd.openxmlformats-officedocument.spreadsheetml.";

const f = (ref: string, formula: string, value = "1", attrs = ""): string =>
  `<c r="${ref}"><f${attrs}>${formula}</f><v>${value}</v></c>`;

/** Rejected -> Offer: Initech goes from row 4 to row 2; Globex and Acme move down. */
const moveInitech = async (
  ...args: Parameters<typeof setup>
): Promise<Awaited<ReturnType<typeof readXlsx>>> => {
  const { disk, backend } = await setup(...args);
  await backend.load();
  const res = await backend.setStatus(refTo("Initech", "Analyst"), "Offer", [
    "Rejected",
  ]);
  expect(res.ref.rowNumber).toBe(2);
  return readXlsx(disk.bytes);
};

describe("references to rows that move", () => {
  it("formulas on the tracker tab follow their row and the jobs they name", async () => {
    const { part } = await moveInitech({
      cells: {
        F1: '<c r="F1" t="str"><f>"n: "&amp;B2</f><v>x</v></c>',
        G2: f("G2", "D2+$E$4"),
        G3: f("G3", "SUM(D3:E3)+D2"),
        G4: f("G4", "COUNTA(A$2:A$4)+D4"),
      },
    });
    const xml = await part("xl/worksheets/sheet1.xml");
    expect(xml).toContain('<c r="G2"><f>COUNTA(A$2:A$4)+D2</f>');
    expect(xml).toContain('<c r="G3"><f>D3+$E$2</f>');
    expect(xml).toContain('<c r="G4"><f>SUM(D4:E4)+D3</f>');
    expect(xml).toContain('<f>"n: "&amp;B3</f>');
  });

  it("writes shared formulas out so each goes with its row", async () => {
    const { part } = await moveInitech({
      cells: {
        G2: f("G2", "D2*2", "1", ' t="shared" ref="G2:G4" si="0"'),
        G3: '<c r="G3"><f t="shared" si="0"/><v>3</v></c>',
        G4: '<c r="G4"><f t="shared" si="0"/><v>4</v></c>',
      },
    });
    const xml = await part("xl/worksheets/sheet1.xml");
    expect(xml).toContain('<c r="G2"><f>D2*2</f><v>4</v></c>');
    expect(xml).toContain('<c r="G3"><f>D3*2</f><v>1</v></c>');
    expect(xml).toContain('<c r="G4"><f>D4*2</f><v>3</v></c>');
    expect(xml).not.toContain("shared");
  });

  it("formulas on other tabs, named ranges and charts keep naming the same jobs", async () => {
    const { part } = await moveInitech(
      { rels: [["drawing", "../drawings/drawing1.xml"]] },
      {
        names:
          '<definedName name="Best">Tracker!$A$4</definedName><definedName name="All">Tracker!$A$2:$A$4</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">Tracker!$A$1:$F$3</definedName>',
        parts: {
          "xl/drawings/drawing1.xml": {
            type: DRAWING,
            xml: '<xdr:wsDr xmlns:xdr="d"><xdr:sp textlink="Tracker!$B$2"/><xdr:sp textlink=""/></xdr:wsDr>',
          },
          "xl/charts/chart1.xml": {
            type: CHART,
            xml: '<c:chartSpace xmlns:c="c"><c:ser><c:tx><c:strRef><c:f>Tracker!$A$2</c:f></c:strRef></c:tx><c:val><c:numRef><c:f>Tracker!$D$2:$D$4</c:f></c:numRef></c:val></c:ser></c:chartSpace>',
          },
          "xl/pivotCache/pivotCacheDefinition1.xml": {
            type: SHEETML + "pivotCacheDefinition+xml",
            xml: '<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource ref="A1:F4" sheet="Tracker"/></cacheSource></pivotCacheDefinition>',
          },
        },
      },
      {
        tabs: [
          {
            name: "Stats",
            cells: {
              A1: f("A1", "Tracker!A4"),
              A2: f("A2", "COUNTA('Tracker'!A2:A100)+A1"),
              B1: f("B1", "tracker!D2", "1", ' t="shared" ref="B1:B2" si="3"'),
              B2: '<c r="B2"><f t="shared" si="3"/><v>5</v></c>',
              C1: f("C1", "SUM(A1:A2)"),
            },
            tail: '<dataValidations count="1"><dataValidation type="list" sqref="D1"><formula1>Tracker!$A$2:$A$4</formula1></dataValidation></dataValidations><hyperlinks><hyperlink ref="D2" location="Tracker!A2"/></hyperlinks>',
          },
        ],
      },
    );
    const stats = await part("xl/worksheets/sheet5.xml");
    expect(stats).toContain("<f>Tracker!A2</f>");
    expect(stats).toContain("<f>COUNTA('Tracker'!A2:A100)+A1</f>");
    expect(stats).toContain('<c r="B1"><f>tracker!D3</f>');
    expect(stats).toContain('<c r="B2"><f>tracker!D4</f>');
    expect(stats).toContain("<f>SUM(A1:A2)</f>");
    expect(stats).toContain("<formula1>Tracker!$A$2:$A$4</formula1>");
    expect(stats).toContain('location="Tracker!A3"');
    const book = await part("xl/workbook.xml");
    expect(book).toContain('name="Best">Tracker!$A$2<');
    expect(book).toContain('name="All">Tracker!$A$2:$A$4<');
    expect(book).toContain("Tracker!$A$1:$F$3");
    const chart = await part("xl/charts/chart1.xml");
    expect(chart).toContain("<c:f>Tracker!$A$3</c:f>");
    expect(chart).toContain("<c:f>Tracker!$D$2:$D$4</c:f>");
    expect(await part("xl/drawings/drawing1.xml")).toContain(
      'textlink="Tracker!$B$3"',
    );
    expect(await part("xl/pivotCache/pivotCacheDefinition1.xml")).toContain(
      'ref="A1:F4"',
    );
  });

  it("ranges over all jobs take in a new one", async () => {
    const { disk, backend } = await setup(
      {
        tail: '<autoFilter ref="A1:F4"/>',
        rels: [["table", "../tables/table1.xml"]],
      },
      {
        names:
          '<definedName name="All">Tracker!$A$2:$A$4</definedName><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$F$4</definedName>',
        parts: {
          "xl/tables/table1.xml": {
            type: SHEETML + "table+xml",
            xml: '<table id="1" name="Jobs" ref="A1:F4"><autoFilter ref="A1:F4"/><tableColumns count="1"><tableColumn id="1" name="Company"><calculatedColumnFormula>B2&amp;Tracker!$A$2</calculatedColumnFormula></tableColumn></tableColumns></table>',
          },
          "xl/pivotCache/pivotCacheDefinition1.xml": {
            type: SHEETML + "pivotCacheDefinition+xml",
            xml: '<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource ref="A1:F4" sheet="Tracker"/></cacheSource></pivotCacheDefinition>',
          },
        },
      },
    );
    await backend.load();
    const ref = await backend.insertRow({
      company: "Hooli",
      title: "Dev",
      status: "Saved",
    });
    expect(ref.rowNumber).toBe(2);
    const { part, tables } = await readXlsx(disk.bytes);
    expect(tables.main.map((r) => r[0])).toEqual([
      "Company",
      "Hooli",
      "Globex",
      "Acme",
      "Initech",
    ]);
    const book = await part("xl/workbook.xml");
    expect(book).toContain('name="All">Tracker!$A$2:$A$5<');
    expect(book).toContain(">'Tracker'!$A$1:$F$5<");
    expect(await part("xl/worksheets/sheet1.xml")).toContain(
      '<autoFilter ref="A1:F5"/>',
    );
    const table = await part("xl/tables/table1.xml");
    expect(table).toContain('ref="A1:F5"><autoFilter ref="A1:F5"/>');
    expect(table).toContain("B2&amp;Tracker!$A$3");
    expect(await part("xl/pivotCache/pivotCacheDefinition1.xml")).toContain(
      'ref="A1:F5"',
    );
  });

  it("comments, links, formats and dropdowns go with their row", async () => {
    const { part } = await moveInitech(
      {
        rowAttrs: { 4: 'ht="40" customHeight="1" spans="1:6"' },
        tail: [
          '<mergeCells count="1"><mergeCell ref="H4:I4"/></mergeCells>',
          '<conditionalFormatting sqref="F4"><cfRule type="expression" dxfId="0" priority="7"><formula>$F4="i"</formula></cfRule></conditionalFormatting>',
          '<conditionalFormatting sqref="E2:E4"><cfRule type="colorScale" priority="8"><colorScale><cfvo type="formula" val="$E$2"/></colorScale></cfRule></conditionalFormatting>',
          '<dataValidations count="1"><dataValidation type="whole" sqref="F3:F4"><formula1>LEN($A3)</formula1></dataValidation></dataValidations>',
          '<hyperlinks><hyperlink ref="A4" r:id="rId9"/><hyperlink ref="B3:B4" location="#Tracker!A4"/></hyperlinks>',
          '<ignoredErrors><ignoredError sqref="A4" numberStoredAsText="1"/></ignoredErrors>',
          '<extLst><ext><x14:conditionalFormattings xmlns:x14="x" xmlns:xm="m"><x14:conditionalFormatting><x14:cfRule type="expression"><xm:f>Settings!$A$1=$A4</xm:f></x14:cfRule><xm:sqref>A4</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings><x14:sparklineGroups xmlns:x14="x" xmlns:xm="m"><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>Tracker!D4:E4</xm:f><xm:sqref>G4</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>',
        ].join(""),
        rels: [
          ["comments", "../comments1.xml"],
          ["threadedComment", "../threadedComments/threadedComment1.xml"],
          ["vmlDrawing", "../drawings/vmlDrawing1.vml"],
          ["hyperlink", "https://example.com/i"],
        ],
      },
      {
        dxfs: "<dxf><font><b/></font></dxf>",
        parts: {
          "xl/comments1.xml": {
            type: SHEETML + "comments+xml",
            xml: '<comments><authors/><commentList><comment ref="B4"><text><t>call back</t></text></comment></commentList></comments>',
          },
          "xl/threadedComments/threadedComment1.xml": {
            type: "application/vnd.ms-excel.threadedcomments+xml",
            xml: '<ThreadedComments><threadedComment ref="B4" id="1"/></ThreadedComments>',
          },
          "xl/drawings/vmlDrawing1.vml": {
            type: null,
            xml: '<xml><v:shape><br><x:ClientData ObjectType="Note"><x:Anchor>2, 15, 3, 2, 4, 15, 7, 4</x:Anchor><x:Row>3</x:Row><x:Column>1</x:Column></x:ClientData></v:shape></xml>',
          },
        },
      },
    );
    const xml = await part("xl/worksheets/sheet1.xml");
    expect(xml).toMatch(/<row r="2" ht="40" customHeight="1"[^>]*><c r="A2"/);
    expect(xml).toContain('<mergeCell ref="H2:I2"/>');
    expect(xml).toMatch(/sqref="F2"><cfRule[^>]*><formula>\$F2="i"</);
    expect(xml).toContain('val="$E$3"');
    expect(xml).toContain('sqref="F2 F4"><formula1>LEN($A2)</formula1>');
    expect(xml).toContain('<hyperlink ref="A2" r:id="rId9"/>');
    expect(xml).toContain('<hyperlink ref="B4" location="#Tracker!A2"/>');
    expect(xml).toContain('<hyperlink ref="B2" location="#Tracker!A2"/>');
    expect(xml).toContain('<ignoredError sqref="A2"');
    expect(xml).toContain(
      "<xm:f>Settings!$A$1=$A2</xm:f></x14:cfRule><xm:sqref>A2</xm:sqref>",
    );
    expect(xml).toContain("<xm:f>Tracker!D2:E2</xm:f><xm:sqref>G2</xm:sqref>");
    expect(await part("xl/comments1.xml")).toContain('<comment ref="B2">');
    expect(await part("xl/threadedComments/threadedComment1.xml")).toContain(
      'ref="B2"',
    );
    expect(await part("xl/drawings/vmlDrawing1.vml")).toContain(
      "<x:Anchor>2, 15, 1, 2, 4, 15, 5, 4</x:Anchor><x:Row>1</x:Row>",
    );
  });

  it("refuses a move that would tear a range apart, and leaves the file as it was", async () => {
    const { disk, backend } = await setup(
      {},
      { names: '<definedName name="Top">Tracker!$A$3:$A$4</definedName>' },
    );
    await backend.load();
    const before = disk.bytes;
    await expect(
      backend.setStatus(refTo("Initech", "Analyst"), "Offer", ["Rejected"]),
    ).rejects.toMatchObject({
      code: "FileUnsupported",
      message: expect.stringContaining("named range (Top)"),
    });
    expect(disk.bytes).toBe(before);
  });

  it("keeps the order of jobs that hold formulas with saved results", async () => {
    const rows = JOBS.map((r) => [...r]);
    const { backend, disk } = await setup({
      rows,
      cells: { F4: '<c r="F4" t="str"><f>A4&amp;"!"</f><v>Initech!</v></c>' },
    });
    const { rows: read } = await backend.load();
    expect(read[2]).toMatchObject({ notes: "Initech!", formulas: ["Notes"] });
    await backend.setStatus(refTo("Initech", "Analyst"), "Offer", ["Rejected"]);
    const after = await backend.load();
    expect(after.rows[0]).toMatchObject({
      company: "Initech",
      notes: "Initech!",
      formulas: ["Notes"],
    });
    expect(
      await (await readXlsx(disk.bytes)).part("xl/workbook.xml"),
    ).toContain('fullCalcOnLoad="1"');
  });
});
