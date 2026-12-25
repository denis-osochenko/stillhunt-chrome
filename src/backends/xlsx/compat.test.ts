import { describe, expect, it } from "vitest";
import { rawBook, type RawBook, type RawSheet } from "@@/test/helpers/workbook";
import { incompatibility } from "./compat";
import { Workbook } from "./workbook";

const ML = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
const SOME = " that covers only some of the jobs";

/** What the check says about a file with jobs in rows 2 to 4. */
async function check(
  main: Omit<RawSheet, "name"> = {},
  rest: Partial<RawBook> = {},
): Promise<string | null> {
  const { sheets = [], ...other } = rest;
  const rows = main.rows ?? [["Title"], ["a"], ["b"], ["c"], ["note"]];
  const book = await Workbook.open(
    rawBook({ sheets: [{ name: "Jobs", ...main, rows }, ...sheets], ...other }),
  );
  const [tab] = book.tabs();
  if (!tab) throw new Error("no tab");
  const found = incompatibility(book, book.sheet(tab), 4);
  // Checking is reading: it must never lead to a save.
  expect(book.pkg.dirty()).toBe(false);
  return found;
}
const part = (path: string, xml: string, type: string): Partial<RawBook> => ({
  parts: { [path]: [xml, type] },
});
const formulaOn = (text: string): Partial<RawBook> => ({
  sheets: [{ name: "Stats", rows: [["="], [`=${text}`]] }],
});

describe("compat accepts", () => {
  it.each([
    ["Jobs!A3"],
    ["SUM(Jobs!B2:B4)"],
    ["SUM(Jobs!B:B)"],
    ["SUM(Jobs!B1:B500)"],
    ["Jobs!A1:C1"],
    ["Jobs!A5:A9"],
    ["SUM(B2:B3)"],
    ["FILTER(Jobs!A2:C100,Jobs!B2:B100=1)"],
    ["[1]Jobs!A2:A3"],
  ])("a formula %s", async (text) =>
    expect(await check({}, formulaOn(text))).toBeNull(),
  );

  it("one-row merges, arrays elsewhere, rules, filters and tables from the header", async () => {
    expect(
      await check(
        {
          after:
            '<autoFilter ref="A1:C4"/><mergeCells><mergeCell ref="A2:B2"/><mergeCell ref="A5:B6"/></mergeCells><conditionalFormatting sqref="A2:A3"><cfRule type="expression"><formula>COUNTIF($A$2:$A2,A2)&gt;1</formula></cfRule></conditionalFormatting>',
          rels: [["table", "/xl/tables/t.xml"]],
        },
        {
          ...part(
            "xl/tables/t.xml",
            '<table ref="A1:C4"><tableColumns><tableColumn><calculatedColumnFormula>[@A]*2</calculatedColumnFormula></tableColumn></tableColumns></table>',
            `${ML}table+xml`,
          ),
          sheets: [
            {
              name: "S",
              data: '<row r="1"><c r="A1"><f t="array" ref="A1:A3">Jobs!A2:A4</f></c></row>',
            },
          ],
        },
      ),
    ).toBeNull();
  });
});

describe("compat refuses references to some of the jobs", () => {
  it("in a range worked out from one job that is not the first", async () => {
    for (const f of ["OFFSET(Jobs!$B$3,0,0,5,1)", "Jobs!B3:INDEX(Jobs!B:B,9)"])
      expect(await check({}, formulaOn(f))).toBe(
        `a formula (Stats, row 2)${SOME}`,
      );
    for (const f of [
      "OFFSET(Jobs!$B$2,0,0,COUNTA(Jobs!$B:$B)-1,1)",
      "OFFSET(Jobs!$B$1,1,0,5,1)",
      "ROW(Jobs!$B$3)",
    ])
      expect(await check({}, formulaOn(f))).toBeNull();
    // A job that looks beside itself.
    expect(
      await check({ rows: [["T"], ["a"], ["b", "=OFFSET(A3,0,2)"], ["c"]] }),
    ).toBeNull();
  });

  it("in a rule that reads jobs far above its own", async () => {
    const rule = (formula: string) => ({
      after: `<conditionalFormatting sqref="B4"><cfRule type="expression"><formula>${formula}</formula></cfRule></conditionalFormatting>`,
    });
    expect(await check(rule("$A2=$A4"))).toBe(
      "a colour rule that reads the jobs above its own",
    );
    expect(await check(rule("$A3=$A4"))).toBeNull();
    expect(await check(rule("$A$2=$A4"))).toBeNull();
  });

  it("in a pivot table over several areas", async () => {
    expect(
      await check(
        {},
        part(
          "xl/pivotCache/d.xml",
          '<d><rangeSets><rangeSet ref="A1:C3" sheet="Jobs"/></rangeSets></d>',
          `${ML}pivotCacheDefinition+xml`,
        ),
      ),
    ).toBe(`a pivot table${SOME}`);
  });

  it("in a formula, naming its place", async () => {
    expect(await check({}, formulaOn("SUM(Jobs!B2:B3)"))).toBe(
      `a formula (Stats, row 2)${SOME}`,
    );
    expect(await check({ rows: [["T"], ["a", "=SUM(B$2:B3)"]] })).toBe(
      `a formula (Jobs, row 2)${SOME}`,
    );
  });

  it("in a name, chart, pivot table, link, rule and dropdown", async () => {
    expect(
      await check(
        {},
        { names: '<definedName name="Top">Jobs!$A$2:$A$3</definedName>' },
      ),
    ).toBe(`the named range “Top”${SOME}`);
    expect(
      await check(
        {},
        part(
          "xl/charts/c.xml",
          "<c><f>Jobs!$A$3:$A$4</f></c>",
          "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
        ),
      ),
    ).toBe(`a chart${SOME}`);
    expect(
      await check(
        {},
        part(
          "xl/pivotCache/d.xml",
          '<d><worksheetSource ref="A1:C3" sheet="Jobs"/></d>',
          `${ML}pivotCacheDefinition+xml`,
        ),
      ),
    ).toBe(`a pivot table${SOME}`);
    const rule = (formula: string) =>
      `<conditionalFormatting sqref="A2:A9"><cfRule type="expression"><formula>${formula}</formula></cfRule></conditionalFormatting>`;
    expect(await check({ after: rule("SUM($B$2:$B$3)=1") })).toBe(
      `a colour rule${SOME}`,
    );
    expect(await check({ after: rule("SUM($B$3:$B9)=1") })).toBe(
      `a colour rule${SOME}`,
    );
    expect(
      await check({}, { sheets: [{ name: "S", after: rule("Jobs!$A2=1") }] }),
    ).toBe("a colour rule on another tab that reads the jobs row by row");
    expect(
      await check({
        after:
          '<dataValidations><dataValidation sqref="B2"><formula1>$A$3:$A$4</formula1></dataValidation></dataValidations>',
      }),
    ).toBe(`a dropdown${SOME}`);
  });

  it("in a formula over several tabs that include the jobs", async () => {
    const sheets = [{ name: "S", rows: [["=SUM(Jobs:Z!A3)"]] }, { name: "Z" }];
    expect(await check({}, { sheets })).toBe(
      "a formula (S, row 1) that spans several tabs",
    );
    const beside = [{ name: "S", rows: [["=SUM(S:Z!A3)"]] }, { name: "Z" }];
    expect(await check({}, { sheets: beside })).toBeNull();
  });
});

describe("compat refuses things on the main tab", () => {
  it.each([
    [
      '<mergeCells><mergeCell ref="A2:A3"/></mergeCells>',
      "cells merged across jobs",
    ],
    [
      '<mergeCells><mergeCell ref="A4:A5"/></mergeCells>',
      "cells merged across jobs",
    ],
    ["<scenarios/>", "what-if scenarios on the “Jobs” tab"],
    ['<autoFilter ref="A2:C4"/>', "a filter that starts below the header"],
  ])("%s", async (after, words) => expect(await check({ after })).toBe(words));

  it.each([
    ['<f t="array" ref="A2:A3">1</f>', "an array formula across jobs"],
    [
      '<f t="dataTable" ref="A2:A2" r1="B1"/>',
      "a what-if data table on the “Jobs” tab",
    ],
  ])("%s", async (f, words) =>
    expect(await check({ data: `<row r="2"><c r="A2">${f}</c></row>` })).toBe(
      words,
    ),
  );

  it.each([
    ['<table ref="A2:C4"/>', "a table that starts below the header"],
    ['<table ref="A1:C5" totalsRowCount="1"/>', "a table with a total row"],
    ['<table ref="A1:C5" headerRowCount="0"/>', "a table without a header"],
    [
      '<table ref="A1:C4"><calculatedColumnFormula>B3*2</calculatedColumnFormula></table>',
      null,
    ],
  ])("%s", async (xml, words) =>
    expect(
      await check(
        { rels: [["table", "/xl/tables/t.xml"]] },
        part("xl/tables/t.xml", xml, `${ML}table+xml`),
      ),
    ).toBe(words),
  );

  it("a pivot table and a linked form control", async () => {
    expect(
      await check(
        { rels: [["pivotTable", "/xl/pivotTables/p.xml"]] },
        part("xl/pivotTables/p.xml", "<p/>", `${ML}pivotTable+xml`),
      ),
    ).toBe("a pivot table on the “Jobs” tab");
    const control = (link: string) =>
      check(
        { rels: [["ctrlProp", "/xl/ctrlProps/c.xml"]] },
        part(
          "xl/ctrlProps/c.xml",
          `<formControlPr fmlaLink="${link}"/>`,
          "application/vnd.ms-excel.controlproperties+xml",
        ),
      );
    expect(await control("$F$3")).toBe("a form control linked to a job's cell");
    expect(await control("$F$9")).toBeNull();
  });
});

describe("compat refuses kinds of files", () => {
  it.each([
    ["xl/vbaProject.bin", "macros"],
    ["_xmlsignatures/sig1.xml", "a digital signature"],
    ["xl/revisions/revisionLog1.xml", "tracked changes of a shared workbook"],
    ["xl/volatileDependencies.xml", "real-time data"],
  ])("with %s", async (path, words) =>
    expect(await check({}, part(path, "<x/>", "x/y"))).toBe(words),
  );
});
