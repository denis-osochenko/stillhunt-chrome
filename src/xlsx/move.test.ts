import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import {
  buildPackage,
  fixture,
  MAIN_NS,
  type PackageSpec,
} from "@@/test/fakes/excel/workbook";
import { checkCompatible } from "./compat";
import { moveRows } from "./move";
import { newRow, type RowMap } from "./row-map";
import { openWorkbook, type Workbook } from "./workbook";

const SML = "application/vnd.openxmlformats-officedocument";

/** Jobs a, b, c in rows 2..4 and a total in row 6, with something of every kind attached. */
const RICH: PackageSpec = {
  sheets: [
    {
      name: "Tracker",
      data:
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Company</t></is></c></row>' +
        '<row r="2" ht="40" customHeight="1"><c r="A2" s="0" t="inlineStr"><is><t>a</t></is></c><c r="B2"><v>1</v></c><c r="C2"><f t="shared" ref="C2:C4" si="0">B2*2</f><v>2</v></c></row>' +
        '<row r="3"><c r="A3" t="inlineStr"><is><t>b</t></is></c><c r="B3"><v>2</v></c><c r="C3"><f t="shared" si="0"/><v>4</v></c><c r="F3"><f t="array" ref="F3:G3">B3:C3</f></c></row>' +
        '<row r="4"><c r="A4" t="inlineStr"><is><t>c</t></is></c><c r="B4"><v>3</v></c><c r="C4"><f t="shared" si="0"/><v>6</v></c></row>' +
        '<row r="6"><c r="B6"><f>SUM(B2:B4)</f><v>6</v></c></row>',
      after:
        '<autoFilter ref="A1:C4"><sortState ref="A2:C4"><sortCondition ref="B2:B4"/></sortState></autoFilter>' +
        '<mergeCells><mergeCell ref="D3:E3"/><mergeCell ref="A7:B8"/></mergeCells>' +
        '<conditionalFormatting sqref="A2:A4"><cfRule type="expression" priority="1"><formula>$B2&gt;$B$3</formula></cfRule></conditionalFormatting>' +
        '<conditionalFormatting sqref="B3"><cfRule type="colorScale" priority="2"><colorScale><cfvo type="formula" val="$B3"/></colorScale></cfRule></conditionalFormatting>' +
        '<dataValidations><dataValidation type="whole" sqref="B3:B4 D2:D1048576"><formula1>C3</formula1></dataValidation></dataValidations>' +
        '<hyperlinks><hyperlink ref="A3" location="Tracker!B4"/><hyperlink ref="E2:E3" location="Stats!A1"/></hyperlinks>' +
        '<ignoredErrors><ignoredError sqref="C3" formula="1"/></ignoredErrors>' +
        '<extLst><ext><x14:sparklineGroups xmlns:x14="urn:x14" xmlns:xm="urn:xm"><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>Tracker!B3:C3</xm:f><xm:sqref>H3</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext>' +
        '<ext><x14:conditionalFormattings xmlns:x14="urn:x14" xmlns:xm="urn:xm"><x14:conditionalFormatting><x14:cfRule type="expression"><xm:f>$B3&gt;0</xm:f></x14:cfRule><xm:sqref>C3</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>',
      rels: [
        { id: "rId1", type: "comments", target: "../comments1.xml" },
        { id: "rId2", type: "vmlDrawing", target: "../drawings/v.vml" },
        { id: "rId3", type: "drawing", target: "../drawings/drawing1.xml" },
      ],
    },
    {
      name: "Stats",
      rows: [
        [
          { f: "Tracker!A3" },
          { f: "SUM(Tracker!B2:B4)" },
          { f: "COUNTA(Tracker!A:A)" },
        ],
      ],
      after:
        '<conditionalFormatting sqref="A1"><cfRule type="expression" priority="1"><formula>Tracker!$B$4&gt;0</formula></cfRule></conditionalFormatting>' +
        '<hyperlinks><hyperlink ref="A1" location="\'Tracker\'!A4"/></hyperlinks>',
    },
  ],
  definedNames:
    '<definedName name="Second">Tracker!$A$3</definedName><definedName name="Jobs">Tracker!$A$2:$A$4</definedName>' +
    '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$C$4</definedName>',
  parts: {
    "xl/comments1.xml": `<comments xmlns="${MAIN_NS}"><commentList><comment ref="A3"><text><t>n</t></text></comment></commentList></comments>`,
    "xl/drawings/v.vml":
      '<xml xmlns:x="urn:x"><br><x:ClientData ObjectType="Note"><x:Anchor>1, 15, 2, 10, 3, 15, 5, 4</x:Anchor><x:Row>2</x:Row><x:Column>0</x:Column></x:ClientData></xml>',
    "xl/drawings/drawing1.xml":
      '<xdr:wsDr xmlns:xdr="urn:xdr">' +
      "<xdr:twoCellAnchor><xdr:from><xdr:col>5</xdr:col><xdr:row>2</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>6</xdr:col><xdr:row>3</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to></xdr:twoCellAnchor>" +
      "<xdr:twoCellAnchor><xdr:from><xdr:col>5</xdr:col><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>6</xdr:col><xdr:row>9</xdr:row><xdr:rowOff>5</xdr:rowOff></xdr:to></xdr:twoCellAnchor>" +
      '<xdr:oneCellAnchor><xdr:from><xdr:col>5</xdr:col><xdr:row>2</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:sp textlink="$A$3"/></xdr:oneCellAnchor>' +
      "</xdr:wsDr>",
    "xl/charts/chart1.xml":
      '<c:chartSpace xmlns:c="urn:c"><c:f>Tracker!$A$2:$A$4</c:f><c:f>Tracker!$B$3</c:f></c:chartSpace>',
    "xl/pivot/cache.xml": `<pivotCacheDefinition xmlns="${MAIN_NS}"><cacheSource type="worksheet"><worksheetSource ref="A1:C4" sheet="Tracker"/></cacheSource></pivotCacheDefinition>`,
  },
  types: {
    "xl/comments1.xml": `${SML}.spreadsheetml.comments+xml`,
    "xl/charts/chart1.xml": `${SML}.drawingml.chart+xml`,
    "xl/pivot/cache.xml": `${SML}.spreadsheetml.pivotCacheDefinition+xml`,
  },
};

const company = (wb: Workbook, row: number): unknown =>
  wb.worksheet(must(wb.sheets[0])).read(row, 0)?.value;

/** Insert a row at the top and reverse the four: c b a new, in rows 2..5. */
const MAP: RowMap = { inserted: true, order: [3, 2, 1, 0], jobEnd: 4 };

async function moved(spec = RICH, map = MAP) {
  const wb = await openWorkbook(await buildPackage(spec));
  expect(await checkCompatible(wb, "Tracker", map.jobEnd)).toBeNull();
  moveRows(wb, "Tracker", map);
  const bytes = await wb.save();
  const after = await openWorkbook(bytes);
  const text = (part: string) => after.pkg.text(part);
  return { wb: after, text, main: text("xl/worksheets/sheet1.xml") };
}

describe("moveRows", () => {
  it("moves the rows with their formulas, and the total follows its jobs", async () => {
    const { wb, main } = await moved();
    expect([2, 3, 4, 5].map((r) => company(wb, r))).toEqual([
      "c",
      "b",
      "a",
      null,
    ]);
    expect(newRow(MAP)).toBe(5);
    // Each row's own formula still reads its own row; the total covers all jobs.
    expect(main).toContain('<c r="C2"><f>B2*2</f>');
    expect(main).toContain('<c r="C4"><f>B4*2</f>');
    expect(main).toContain('<c r="B7"><f>SUM(B2:B5)</f>');
    expect(main).toContain('<f t="array" ref="F3:G3">B3:C3</f>');
    expect(main).toContain('<row r="4" ht="40" customHeight="1">');
  });

  it("gives the new row the looks of the old top row", async () => {
    const { main } = await moved();
    expect(main).toContain(
      '<row ht="40" customHeight="1" r="5"><c r="A5" s="0"/></row>',
    );
  });

  it("moves everything on the tab that belongs to a row", async () => {
    const { main, text } = await moved();
    expect(main).toContain(
      '<autoFilter ref="A1:C5"><sortState ref="A2:C5"><sortCondition ref="B2:B5"/>',
    );
    expect(main).toContain('<mergeCell ref="D3:E3"/><mergeCell ref="A8:B9"/>');
    expect(main).toContain(
      'sqref="A2:A5"><cfRule type="expression" priority="1"><formula>$B2&gt;$B$3</formula>',
    );
    expect(main).toContain('sqref="B3"><cfRule');
    expect(main).toContain('val="$B3"');
    expect(main).toContain('sqref="B2:B3 D2:D1048576"><formula1>C2</formula1>');
    expect(main).toContain('<hyperlink ref="A3" location="Tracker!B2"/>');
    // Rows 2 and 3 end up in rows 4 and 3: one run.
    expect(main).toContain('<hyperlink ref="E3:E4" location="Stats!A1"/>');
    expect(main).toContain('sqref="C3" formula="1"');
    expect(main).toContain("<xm:f>Tracker!B3:C3</xm:f><xm:sqref>H3</xm:sqref>");
    expect(main).toContain(
      "<xm:f>$B3&gt;0</xm:f></x14:cfRule><xm:sqref>C3</xm:sqref>",
    );
    expect(text("xl/comments1.xml")).toContain('ref="A3"');
  });

  it("follows a single row wherever it goes", async () => {
    // Keep a first, b last: b goes from row 3 to row 5.
    const { main, text, wb } = await moved(RICH, {
      inserted: true,
      order: [1, 0, 3, 2],
      jobEnd: 4,
    });
    expect(company(wb, 5)).toBe("b");
    expect(main).toContain('<hyperlink ref="A5" location="Tracker!B4"/>');
    expect(main).toContain('<mergeCell ref="D5:E5"/>');
    expect(main).toContain("<xm:sqref>H5</xm:sqref>");
    expect(text("xl/comments1.xml")).toContain('ref="A5"');
    expect(text("xl/drawings/v.vml")).toContain("<x:Row>4</x:Row>");
    expect(text("xl/drawings/v.vml")).toContain("1, 15, 4, 10, 3, 15, 7, 4");
    const drawing = text("xl/drawings/drawing1.xml");
    expect(drawing).toContain(
      "<xdr:row>4</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>6</xdr:col><xdr:row>5</xdr:row>",
    );
    // An object over several rows stays where it is.
    expect(drawing).toContain(
      "<xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>6</xdr:col><xdr:row>9</xdr:row>",
    );
    expect(drawing).toContain('textlink="$A$5"');
    expect(text("xl/charts/chart1.xml")).toContain("<c:f>Tracker!$B$5</c:f>");
  });

  it("keeps other tabs, names, charts and pivot sources on the same jobs", async () => {
    const { text, wb } = await moved();
    const stats = text("xl/worksheets/sheet2.xml");
    expect(stats).toContain("<f>Tracker!A3</f>");
    expect(stats).toContain("<f>SUM(Tracker!B2:B5)</f>");
    expect(stats).toContain("<f>COUNTA(Tracker!A:A)</f>");
    expect(stats).toContain("<formula>Tracker!$B$2&gt;0</formula>");
    expect(stats).toContain("location=\"'Tracker'!A2\"");
    expect(wb.definedNames().map((d) => d.value)).toEqual([
      "Tracker!$A$3",
      "Tracker!$A$2:$A$5",
      "Tracker!$A$1:$C$5",
    ]);
    expect(text("xl/charts/chart1.xml")).toContain(
      "<c:f>Tracker!$A$2:$A$5</c:f>",
    );
    expect(text("xl/pivot/cache.xml")).toContain('ref="A1:C5"');
    expect(text("xl/workbook.xml")).toContain('fullCalcOnLoad="1"');
    expect(await checkCompatible(wb, "Tracker", 5)).toBeNull();
  });

  it("changes nothing when no row moves", async () => {
    const wb = await openWorkbook(await buildPackage(RICH));
    moveRows(wb, "Tracker", { inserted: false, order: null, jobEnd: 4 });
    expect(wb.changed()).toBe(false);
  });

  it.each(["excel-windows", "excel-mac", "google-sheets"])(
    "%s stays compatible through random moves, each single reference on its job",
    async (name) => {
      let bytes = await fixture(name);
      let jobEnd = 6;
      let seed = 11;
      const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
      for (let round = 0; round < 6; round++) {
        const wb = await openWorkbook(bytes);
        const inserted = round % 2 === 0;
        const count = jobEnd - 1 + (inserted ? 1 : 0);
        const order = Array.from({ length: count }, (_, i) => i);
        for (let i = count - 1; i > 0; i--) {
          const j = random(i + 1);
          [order[i], order[j]] = [must(order[j]), must(order[i])];
        }
        moveRows(wb, "Tracker", { inserted, order, jobEnd });
        if (inserted)
          wb.worksheet(must(wb.sheets[0])).setValue(
            newRow({ inserted, order, jobEnd }),
            0,
            `New ${round}`,
          );
        jobEnd += inserted ? 1 : 0;
        bytes = await wb.save();
        const again = await openWorkbook(bytes);
        expect(await checkCompatible(again, "Tracker", jobEnd)).toBeNull();
      }
      const wb = await openWorkbook(bytes);
      if (name === "excel-windows") {
        // Stats!B3 was Tracker!A3, the row of Globex.
        const stats = wb.pkg.text("xl/worksheets/sheet5.xml");
        const ref = must(/<f>Tracker!A(\d+)<\/f>/.exec(stats)?.[1]);
        expect(company(wb, Number(ref))).toBe("Globex");
        expect(stats).toContain('COUNTIF(Tracker!$D$2:$D$9,"Applied")');
      }
      if (name === "excel-mac") {
        expect(wb.pkg.text("xl/charts/chart1.xml")).toContain(
          "<c:f>Tracker!$A$2:$A$9</c:f>",
        );
        expect(wb.pkg.text("xl/tables/table1.xml")).toContain('ref="A1:J9"');
        expect(wb.definedNames()[0]?.value).toBe("Tracker!$J$2:$J$9");
      }
    },
  );
});

describe("moveRows and rules on another tab", () => {
  const rule = (sqref: string, formula: string) =>
    `<conditionalFormatting sqref="${sqref}"><cfRule type="expression" priority="1"><formula>${formula}</formula></cfRule></conditionalFormatting>`;

  it("keeps an accepted relative reference on its job or its area", async () => {
    const stats =
      // One row of cells, so the relative row is one row for all of them.
      rule("A2:C2", "Tracker!$A2") +
      // Every cell reads below the jobs, and all shift alike.
      rule("A1:A3", "Tracker!$B6") +
      // Every cell reads all the job rows.
      rule("B1:B3", "COUNTA(Tracker!$A$2:$A500)");
    const { text } = await moved({
      sheets: [
        must(RICH.sheets[0]),
        { name: "Stats", rows: [["x"]], after: stats },
      ],
      parts: RICH.parts ?? {},
      types: RICH.types ?? {},
    });
    const after = text("xl/worksheets/sheet2.xml");
    // Job a was in row 2 and, after the insert and the reversal, is in row 4.
    expect(after).toContain("<formula>Tracker!$A4</formula>");
    expect(after).toContain("<formula>Tracker!$B7</formula>");
    expect(after).toContain("<formula>COUNTA(Tracker!$A$2:$A501)</formula>");
  });
});

describe("moveRows and what it leaves behind", () => {
  const spec = (after: string): PackageSpec => ({
    sheets: [{ name: "Tracker", data: must(RICH.sheets[0]).data ?? "", after }],
  });

  it.each([
    // A column's link takes the new row; the rows below stay one run.
    ["A1:A1048576", ["A1:A1048576"]],
    // A link over the jobs alone does not.
    ["A2:A4", ["A2:A4"]],
    ["A3:A9", ["A2:A3", "A6:A10"]],
  ])("keeps a link over %s small", async (ref, after) => {
    const { main } = await moved(
      spec(`<hyperlinks><hyperlink ref="${ref}" location="A1"/></hyperlinks>`),
    );
    expect(
      [...main.matchAll(/<hyperlink ref="([^"]+)"/g)].map((m) => m[1]),
    ).toEqual(after);
  });

  it.each([
    "COUNTIF($A2:$A$4,$A2)>1",
    "COUNTIF($A$4:$A9,$A2)>1",
    "COUNTIF($A2:$A$1000,$A2)>1",
    "COUNTIF($A$2:$A2,$A2)>1",
    "SUM($B$2:$B$4)>$B2",
    "$B$3>$B2",
  ])("accepts its own result again and again: %s", async (formula) => {
    let wb = await openWorkbook(
      await buildPackage(
        spec(
          `<conditionalFormatting sqref="A2:A4"><cfRule type="expression" priority="1"><formula>${formula.replace(">", "&gt;")}</formula></cfRule></conditionalFormatting>`,
        ),
      ),
    );
    for (let jobEnd = 4; jobEnd < 8; jobEnd++) {
      expect(await checkCompatible(wb, "Tracker", jobEnd)).toBeNull();
      const order = Array.from({ length: jobEnd }, (_, i) => jobEnd - 1 - i);
      moveRows(wb, "Tracker", { inserted: true, order, jobEnd });
      wb = await openWorkbook(await wb.save());
    }
  });
});

describe("moveRows on a tracker with no jobs", () => {
  it("does not give the first job the link written under the header", async () => {
    const { main } = await moved(
      {
        sheets: [
          {
            name: "Tracker",
            data: '<row r="1"><c r="A1" t="inlineStr"><is><t>Company</t></is></c></row>',
            after:
              '<hyperlinks><hyperlink ref="A2" location="A1"/></hyperlinks>',
          },
        ],
      },
      { inserted: true, order: null, jobEnd: 1 },
    );
    expect(main).toContain('<hyperlinks><hyperlink ref="A3" location="A1"/>');
  });
});
