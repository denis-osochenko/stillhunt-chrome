import { unknownContent } from "@/errors";
import { describe, expect, it } from "vitest";
import { richXlsx, type Rich } from "@@/test/helpers/rich-workbook";
import { sheetXml, type TestCell } from "@@/test/helpers/workbook";
import { unsupported } from "./compatibility";
import { openWorkbook } from "./workbook";

const JOBS: TestCell[][] = [["Company"], ["a"], ["b"], ["c"]];
const found = async (rich: Partial<Rich>) =>
  unsupported(
    await openWorkbook(richXlsx({ rows: JOBS, ...rich })),
    "Tracker",
    4,
  );
const onOther = (f: string) => ({ others: { Sums: sheetXml([[{ f }]]) } });
const part = (name: string, xml = "<x/>") => ({
  extra: { [name]: xml },
  types: { [name]: "application/xml" },
});

describe("compatibility", () => {
  it.each<[string, Partial<Rich>, string]>([
    [
      "a formula over some jobs",
      onOther("SUM(Tracker!A2:A3)"),
      "a formula that uses only some of the job rows (Sums!A1)",
    ],
    [
      "a rule formula over some jobs",
      {
        after:
          '<conditionalFormatting sqref="B2:B4"><cfRule type="expression" priority="1"><formula>SUM($A$2:$A$3)</formula></cfRule></conditionalFormatting>',
      },
      "a formula that uses only some of the job rows (Tracker!B2)",
    ],
    [
      "a named range",
      {
        names: '<definedName name="Few">Tracker!$A$2:$A$3</definedName>',
      },
      "the named range “Few”, which covers only some of the job rows",
    ],
    [
      "a chart",
      { chart: ["Tracker!$A$3:$A$4"] },
      "a chart that uses only some of the job rows",
    ],
    [
      "a pivot table",
      { pivot: "A1:A3" },
      "a pivot table that uses only some of the job rows",
    ],
    [
      "a table",
      { table: { ref: "A1:A3" } },
      "a table that uses only some of the job rows",
    ],
    [
      "tall merged cells",
      { after: '<mergeCells><mergeCell ref="B2:B3"/></mergeCells>' },
      "merged cells across several job rows",
    ],
    [
      "a tall array formula",
      {
        rows: '<row r="1"/><row r="2"><c r="A2"><v>1</v></c><c r="B2"><f t="array" ref="B2:B3">1</f></c></row><row r="4"><c r="A4"><v>1</v></c></row>',
      },
      "an array formula across several job rows",
    ],
    [
      "a data table",
      {
        rows: '<row r="4"><c r="A4"><f t="dataTable" ref="A4" r1="A1"/></c></row>',
      },
      "a what-if data table",
    ],
    [
      "a total row",
      { table: { ref: "A1:A4", totals: true } },
      "a table with a total row",
    ],
    [
      "scenarios",
      { after: "<scenarios><scenario/></scenarios>" },
      "saved scenarios",
    ],
    [
      "controls",
      { after: "<controls><control/></controls>" },
      "form controls or embedded objects",
    ],
    ["macros", part("xl/vbaProject.bin"), "macros"],
    ["a signature", part("_xmlsignatures/sig1.xml"), "a digital signature"],
    ["change tracking", part("xl/revisions/log.xml"), "change tracking"],
    [
      "a formula across tabs",
      {
        others: {
          A: sheetXml([]),
          B: sheetXml([[{ f: "SUM(Tracker:B!A2)" }]]),
        },
      },
      "a formula across several tabs (B!A1)",
    ],
    ["an unknown element", { after: "<novelty/>" }, unknownContent("novelty")],
    [
      "an unknown extension",
      {
        after: '<extLst><ext><x15:webExtensions xmlns:x15="x"/></ext></extLst>',
      },
      unknownContent("x15:webExtensions"),
    ],
    [
      "an unknown part that names the tab",
      {
        ...part("xl/odd.xml", "<odd>Tracker!A2</odd>"),
        extra: {
          "xl/odd.xml": "<odd>Tracker!A2</odd>",
          "_rels/.rels":
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="x/novel" Target="xl/odd.xml"/></Relationships>',
        },
      },
      unknownContent("xl/odd.xml"),
    ],
  ])("refuses %s", async (_, rich, words) => {
    expect(await found(rich)).toBe(words);
  });

  it("reports the first in the order of the list", async () => {
    expect(
      await found({
        after: "<scenarios/>",
        ...onOther("Tracker!A2:A3"),
      }),
    ).toMatch(/^a formula/);
  });

  it("opens a workbook with everything that can be kept (M8)", async () => {
    expect(
      await found({
        rows: [
          ["Company", "Mine", "Sum"],
          ["a", "x", { f: "LEN(A2)" }],
          ["b", 2, { f: "B3*2" }],
          ["c", null, { f: "COUNTA($A$2:$A$4)" }],
        ],
        after:
          '<sheetProtection/><autoFilter ref="A1:C4"/><mergeCells><mergeCell ref="D2:E2"/></mergeCells><conditionalFormatting sqref="B2:B3"><cfRule type="expression" priority="1"><formula>B2&gt;1</formula></cfRule></conditionalFormatting><dataValidations><dataValidation type="list" sqref="B2:B100"><formula1>"x,y"</formula1></dataValidation></dataValidations><hyperlinks><hyperlink ref="A2" r:id="rl1"/></hyperlinks><pageMargins left="1" right="1" top="1" bottom="1" header="1" footer="1"/>',
        links: ["https://x.test"],
        comments: ["A2"],
        threaded: ["A2"],
        chart: ["Tracker!$A$2:$A$4"],
        names: '<definedName name="Jobs">Tracker!$A$2:$A$4</definedName>',
        table: { ref: "A1:C4" },
        pivot: "A1:C4",
        ...{
          others: {
            Mine: sheetXml([
              [{ f: "COUNTA(Tracker!A:A)" }, { f: "Tracker!B2" }],
            ]),
          },
        },
      }),
    ).toBeNull();
  });
});
