import { describe, expect, it } from "vitest";
import {
  buildPackage,
  FIXTURE_NAMES,
  fixture,
  MAIN_NS,
  REL_NS,
  type PackageSpec,
  type SheetSpec,
} from "@@/test/fakes/excel/workbook";
import { checkCompatible } from "./compat";
import { openWorkbook } from "./workbook";

const ROWS = [
  ["Company", "Title", "Status"],
  ["a", "x", "Saved"],
  ["b", "y", "Saved"],
  ["c", "z", "Saved"],
];
const tracker = (extra: Partial<SheetSpec> = {}): SheetSpec => ({
  name: "Tracker",
  rows: ROWS,
  ...extra,
});
const other = (f: string): SheetSpec => ({ name: "Stats", rows: [[{ f }]] });

const check = async (spec: Partial<PackageSpec>, jobEnd = 4) =>
  checkCompatible(
    await openWorkbook(await buildPackage({ sheets: [tracker()], ...spec })),
    "Tracker",
    jobEnd,
  );

const SML = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const table = (attrs: string): Partial<PackageSpec> => ({
  sheets: [
    tracker({ rels: [{ id: "rId1", type: "table", target: "../t.xml" }] }),
  ],
  parts: {
    "xl/t.xml": `<table xmlns="${MAIN_NS}" name="Jobs" displayName="Jobs" ${attrs}/>`,
  },
  types: { "xl/t.xml": `${SML}.table+xml` },
});
const chart = (f: string): Partial<PackageSpec> => ({
  parts: {
    "xl/charts/chart1.xml": `<c:chartSpace xmlns:c="urn:c"><c:f>${f}</c:f></c:chartSpace>`,
  },
  types: {
    "xl/charts/chart1.xml":
      "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
  },
});
const after = (xml: string): Partial<PackageSpec> => ({
  sheets: [tracker({ after: xml })],
});
const withRel = (type: string): Partial<PackageSpec> => ({
  sheets: [tracker({ rels: [{ id: "rId1", type, target: "../p.xml" }] })],
  parts: { "xl/p.xml": "<p/>" },
});

const PARTIAL = "that covers only some of the job rows";

describe("checkCompatible", () => {
  it.each(FIXTURE_NAMES)("accepts the %s fixture", async (name) => {
    const wb = await openWorkbook(await fixture(name));
    expect(await checkCompatible(wb, "Tracker", 6)).toBeNull();
    expect(wb.changed()).toBe(false);
  });

  it("accepts a plain tracker", async () => {
    expect(await check({})).toBeNull();
  });

  it.each<[string, Partial<PackageSpec>, string]>([
    [
      "a signature",
      { parts: { "_xmlsignatures/sig1.xml": "<s/>" } },
      "a digital signature",
    ],
    [
      "a VBA project",
      { parts: { "xl/vbaProject.bin": new Uint8Array(1) } },
      "macros",
    ],
    [
      "a macro-enabled type",
      {
        types: {
          "xl/workbook.xml":
            "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
        },
      },
      "macros",
    ],
    [
      "a dialog sheet",
      {
        workbookRels: [
          { id: "rId9", type: "dialogsheet", target: "dialogsheets/d.xml" },
        ],
        parts: {
          "xl/workbook.xml": `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets><sheet name="Tracker" sheetId="1" r:id="rId1"/><sheet name="D" sheetId="2" r:id="rId9"/></sheets></workbook>`,
          "xl/dialogsheets/d.xml": "<dialogsheet/>",
        },
      },
      "a macro or dialog sheet",
    ],
    [
      "the strict namespace",
      {
        parts: {
          "xl/workbook.xml": `<workbook xmlns="http://purl.oclc.org/ooxml/spreadsheetml/main" xmlns:r="${REL_NS}"><sheets><sheet name="Tracker" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        },
      },
      "the Strict Open XML format",
    ],
    ["custom views", after("<customSheetViews/>"), "custom views"],
    ["scenarios", after("<scenarios/>"), "what-if scenarios"],
    ["consolidation", after("<dataConsolidate/>"), "a data consolidation"],
    ["OLE objects", after("<oleObjects/>"), "embedded objects"],
    [
      "wrapped controls",
      after(
        '<mc:AlternateContent xmlns:mc="urn:mc"><mc:Choice><controls/></mc:Choice></mc:AlternateContent>',
      ),
      "form controls",
    ],
    ["web publishing", after("<webPublishItems/>"), "web publishing settings"],
    ["a query table", withRel("queryTable"), "a data connection"],
    [
      "a pivot table",
      withRel("pivotTable"),
      "a pivot table on the “Tracker” tab",
    ],
    [
      "an unknown element",
      after("<smartTags/>"),
      "a “smartTags” part on the “Tracker” tab",
    ],
    [
      "an extension with a reference",
      after('<extLst><ext><thing ref="A1"/></ext></extLst>'),
      "a “thing” part on the “Tracker” tab",
    ],
    [
      "an unknown part",
      {
        parts: { "xl/odd.xml": "<o>Tracker!A2</o>" },
        types: { "xl/odd.xml": "application/x-odd+xml" },
      },
      "content that refers to the “Tracker” tab",
    ],
    [
      "a partial formula",
      { sheets: [tracker(), other("SUM(Tracker!C2:C3)")] },
      `a formula in Stats!A1 ${PARTIAL}`,
    ],
    [
      "a partial formula on the tab itself",
      { sheets: [tracker({ rows: [...ROWS, [{ f: "COUNTA(A3:A4)" }]] })] },
      `a formula in Tracker!A5 ${PARTIAL}`,
    ],
    [
      "a partial shared formula",
      {
        sheets: [
          tracker({
            data:
              '<row r="2"><c r="D2"><f t="shared" ref="D2:D4" si="0">SUM($C$2:C2)</f></c></row>' +
              '<row r="3"><c r="D3"><f t="shared" si="0"/></c></row>',
          }),
        ],
      },
      `a formula in Tracker!D3 ${PARTIAL}`,
    ],
    [
      "a 3-D span",
      { sheets: [tracker(), other("SUM(Tracker:Stats!A2)")] },
      "a formula in Stats!A1 that spans several tabs including “Tracker”",
    ],
    [
      "a computed range",
      { sheets: [tracker(), other("SUM(Tracker!A2:INDEX(Tracker!A:A,3))")] },
      "a formula in Stats!A1 with a computed range over the “Tracker” tab",
    ],
    ["a partial chart", chart("Tracker!$A$2:$A$3"), `a chart ${PARTIAL}`],
    [
      "a partial name",
      {
        definedNames: '<definedName name="Top">Tracker!$A$2:$A$3</definedName>',
      },
      `the named range Top ${PARTIAL}`,
    ],
    [
      "a partial table",
      table('ref="A1:C3"'),
      "the table Jobs that covers only some of the job rows",
    ],
    [
      "a table below the header",
      table('ref="A2:C9"'),
      "the table Jobs that covers only some of the job rows",
    ],
    [
      "a table with totals",
      table('ref="A1:C5" totalsRowCount="1"'),
      "the table Jobs with a totals row",
    ],
    [
      "a query-backed table",
      table('tableType="queryTable"'),
      "a data connection",
    ],
    [
      "merged job rows",
      after('<mergeCells><mergeCell ref="A2:A3"/></mergeCells>'),
      "cells merged across job rows (A2:A3)",
    ],
    [
      "an array formula over jobs",
      {
        sheets: [
          tracker({
            data: '<row r="2"><c r="D2"><f t="array" ref="D2:D4">C2:C4</f></c></row>',
          }),
        ],
      },
      "an array formula over several job rows",
    ],
    [
      "a data table",
      {
        sheets: [
          tracker(),
          {
            name: "S",
            data: '<row r="1"><c r="A1"><f t="dataTable" ref="A1:A2" r1="B1"/></c></row>',
          },
        ],
      },
      "a data table",
    ],
    [
      "a partial conditional format elsewhere",
      {
        sheets: [
          tracker(),
          {
            name: "Stats",
            after:
              '<conditionalFormatting sqref="A1"><cfRule type="expression"><formula>Tracker!$C$2:$C$3</formula></cfRule></conditionalFormatting>',
          },
        ],
      },
      `a conditional format on the “Stats” tab ${PARTIAL}`,
    ],
    [
      "a partial absolute reference in a rule of the tab",
      after(
        '<dataValidations><dataValidation sqref="C2"><formula1>$A$2:$A$3</formula1></dataValidation></dataValidations>',
      ),
      `a validation rule on the “Tracker” tab ${PARTIAL}`,
    ],
    [
      "a link to some jobs",
      {
        sheets: [
          tracker(),
          {
            name: "S",
            after:
              '<hyperlinks><hyperlink ref="A1" location="Tracker!A2:A3"/></hyperlinks>',
          },
        ],
      },
      `a link on the “S” tab ${PARTIAL}`,
    ],
  ])("refuses %s", async (_, spec, what) => {
    expect(await check(spec)).toBe(what);
  });

  it.each<[string, Partial<PackageSpec>]>([
    [
      "whole columns, single cells and covering ranges",
      {
        sheets: [
          tracker(),
          other("COUNTA(Tracker!A:A)+Tracker!A3+SUM(Tracker!C2:C100)"),
        ],
      },
    ],
    [
      "a partial print area",
      {
        definedNames:
          '<definedName name="_xlnm.Print_Area" localSheetId="0">Tracker!$A$2:$A$3</definedName>',
      },
    ],
    [
      "a partial sheet filter name",
      {
        definedNames:
          '<definedName name="_xlnm._FilterDatabase" localSheetId="0">Tracker!$A$1:$C$3</definedName>',
      },
    ],
    [
      "a partial conditional format area and relative rule references",
      after(
        '<conditionalFormatting sqref="A2:C3"><cfRule type="expression"><formula>COUNTIF($A$2:$A2,A2:B3)+$C$1</formula></cfRule></conditionalFormatting>',
      ),
    ],
    [
      "one-row merges, header merges and one-cell array formulas",
      {
        sheets: [
          tracker({
            data: '<row r="2"><c r="D2"><f t="array" ref="D2">SUM(C2:C4)</f></c></row>',
            after:
              '<mergeCells><mergeCell ref="D2:E2"/><mergeCell ref="D7:D9"/></mergeCells>',
          }),
        ],
      },
    ],
    ["external references", { sheets: [tracker(), other("[1]Tracker!A2:A3")] }],
    [
      "extensions without references",
      after('<extLst><ext><x14:slicerList xmlns:x14="urn:x"/></ext></extLst>'),
    ],
  ])("accepts %s", async (_, spec) => {
    expect(await check(spec)).toBeNull();
  });
});

describe("checkCompatible and rules on another tab", () => {
  const stats = (after: string): Partial<PackageSpec> => ({
    sheets: [tracker(), { name: "Stats", rows: [["a"]], after }],
  });
  const format = (sqref: string, formula: string) =>
    stats(
      `<conditionalFormatting sqref="${sqref}"><cfRule type="expression" priority="1"><formula>${formula}</formula></cfRule></conditionalFormatting>`,
    );

  it.each([
    ["A2:A4", 'Tracker!$A2="b"'],
    ["A1:A3", "Tracker!A1"],
    ["A1 C3", "Tracker!$A2"],
    ["A1:A500", "Tracker!$A4"],
    ["A1:A3", "COUNTIF(Tracker!$A$2:$A2,1)"],
    ["A1:A3", "SUM(Tracker!B2:B500)"],
  ])("refuses relative rows over %s: %s", async (sqref, formula) => {
    expect(await check(format(sqref, formula))).toBe(
      "a conditional format on the “Stats” tab with relative references to the “Tracker” tab",
    );
  });

  it("refuses them in a validation rule too", async () => {
    expect(
      await check(
        stats(
          '<dataValidations><dataValidation type="list" sqref="B1:B9"><formula1>Tracker!A2:A4</formula1></dataValidation></dataValidations>',
        ),
      ),
    ).toBe(
      "a validation rule on the “Stats” tab with relative references to the “Tracker” tab",
    );
  });

  it.each([
    ["A2", 'Tracker!$A2="b"'],
    ["A2:D2", "Tracker!A2"],
    ["A1:A9", "Tracker!A$3"],
    ["A1:D9", "Tracker!$B$4"],
    ["A1:A9", "Tracker!$A6"],
    ["A1:A9", "SUM(Tracker!A:A)"],
    ["A1:A3", "SUM(Tracker!$A$2:$A500)"],
    ["A1:A9", "Stats!A2"],
  ])("accepts over %s: %s", async (sqref, formula) => {
    expect(await check(format(sqref, formula))).toBeNull();
  });
});
