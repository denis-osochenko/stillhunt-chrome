import { describe, expect, it } from "vitest";
import { trackerDisk } from "@@/test/helpers/excel-tracker";
import { buildXlsx, type BookSpec, type SheetSpec } from "@@/test/helpers/xlsx";
import { FakeDisk } from "@@/test/fakes/excel/file-handle";
import { LocalFile } from "./local-file";
import { inspectFile } from "./provider";
import { Zip } from "./zip";

const SHEETML = "application/vnd.openxmlformats-officedocument.spreadsheetml.";

async function inspect(
  main: Partial<SheetSpec> = {},
  book: Partial<BookSpec> = {},
  tabs: SheetSpec[] = [],
): Promise<string> {
  const disk = await trackerDisk(main, book, { tabs });
  const before = disk.bytes;
  const result = await inspectFile(new LocalFile(disk.handle, "read")).then(
    () => "opened",
    (e: { code: string; message: string }) => `${e.code}: ${e.message}`,
  );
  expect(disk.bytes).toBe(before);
  expect(disk.writes).toBe(0);
  return result;
}

const names = (text: string): Partial<BookSpec> => ({
  names: `<definedName name="N">${text}</definedName>`,
});
const table = (attrs: string): [Partial<SheetSpec>, Partial<BookSpec>] => [
  { rels: [["table", "../tables/table1.xml"]] },
  {
    parts: {
      "xl/tables/table1.xml": {
        type: SHEETML + "table+xml",
        xml: `<table id="1" name="Jobs" ${attrs}/>`,
      },
    },
  },
];
const stats = (formula: string, tail = ""): SheetSpec[] => [
  {
    name: "Stats",
    cells: { A1: `<c r="A1"><f>${formula}</f><v>1</v></c>` },
    tail,
  },
];

describe("a file that is opened", () => {
  it.each<[string, Parameters<typeof inspect>]>([
    ["nothing special", []],
    ["a name for one job", [{}, names("Tracker!$A$3")]],
    ["a name for all jobs and more", [{}, names("Tracker!$A$1:$A$500")]],
    ["a name below the jobs", [{}, names("Tracker!$A$9:$A$12")]],
    ["a name for a constant", [{}, names("5")]],
    [
      "cells merged in one row, or below the jobs",
      [
        {
          tail: '<mergeCells><mergeCell ref="H2:J2"/><mergeCell ref="A9:B12"/></mergeCells>',
        },
      ],
    ],
    ["a table over all jobs", table('ref="A1:F4"')],
    [
      "a formula for one cell entered as an array",
      [
        {
          cells: {
            G2: '<c r="G2" cm="1"><f t="array" ref="G2">SUM(D2:E2)</f><v>1</v></c>',
          },
        },
      ],
    ],
    ["formulas over whole columns", [{}, {}, stats("COUNTIF(Tracker!C:C,A2)")]],
    ["a formula on another tab's own rows", [{}, {}, stats("SUM(A2:A3)")]],
    ["a count of all jobs", [{}, {}, stats("COUNTA(Tracker!A2:A4)")]],
    [
      "a print area",
      [
        {},
        {
          names:
            '<definedName name="_xlnm.Print_Area" localSheetId="0">Tracker!$A$1:$B$3</definedName>',
        },
      ],
    ],
    [
      "a form control linked elsewhere",
      [
        {},
        {
          parts: {
            "xl/ctrlProps/ctrlProp1.xml": {
              type: "application/vnd.ms-excel.controlproperties+xml",
              xml: '<formControlPr fmlaLink="Stats!$A$2"/>',
            },
          },
        },
      ],
    ],
  ])("%s", async (_, args) => {
    expect(await inspect(...args)).toBe("opened");
  });
});

describe("a file that is refused, naming why", () => {
  it.each<[string, Parameters<typeof inspect>]>([
    ["named range (N) that covers only some", [{}, names("Tracker!$A$2:$A$3")]],
    [
      "named range (N) with a computed range",
      [{}, names("Tracker!$A$2:INDEX(Tracker!$A:$A,9)")],
    ],
    [
      "a formula that covers only some",
      [{}, {}, stats("COUNTA(Tracker!A3:A4)")],
    ],
    [
      "a formula over several tabs",
      [{}, {}, stats("SUM(Tracker:Settings!A2)")],
    ],
    [
      "a colour rule on another tab that follows",
      [
        {},
        {},
        stats(
          "1",
          '<conditionalFormatting sqref="A1:A9"><cfRule type="expression" priority="1"><formula>Tracker!$A2="x"</formula></cfRule></conditionalFormatting>',
        ),
      ],
    ],
    [
      "cells merged across rows",
      [{ tail: '<mergeCells><mergeCell ref="A2:A3"/></mergeCells>' }],
    ],
    [
      "a formula that fills several rows",
      [
        {
          cells: {
            G2: '<c r="G2"><f t="array" ref="G2:G4">A2:A4</f><v>1</v></c>',
          },
        },
      ],
    ],
    [
      "a what-if data table",
      [
        {
          cells: {
            G2: '<c r="G2"><f t="dataTable" ref="G2:G4" r1="A1"/><v>1</v></c>',
          },
        },
      ],
    ],
    [
      "a what-if scenario",
      [{ tail: '<scenarios><scenario name="s"/></scenarios>' }],
    ],
    ["a table with a totals row", table('ref="A1:F5" totalsRowCount="1"')],
    ["a table that covers only some", table('ref="A1:F3"')],
    ["a table that covers only some", table('ref="A2:F4" headerRowCount="0"')],
    [
      "a pivot table on the tracker tab",
      [{ rels: [["pivotTable", "../pivotTables/pivotTable1.xml"]] }],
    ],
    [
      "mapped to XML",
      [{ rels: [["tableSingleCells", "../tables/tableSingleCells1.xml"]] }],
    ],
    [
      "a form control linked",
      [
        { rels: [["ctrlProp", "../ctrlProps/ctrlProp1.xml"]] },
        {
          parts: {
            "xl/ctrlProps/ctrlProp1.xml": {
              type: "application/vnd.ms-excel.controlproperties+xml",
              xml: '<formControlPr fmlaLink="$H$3"/>',
            },
          },
        },
      ],
    ],
    [
      "tracked changes",
      [{}, { rels: [["revisionHeaders", "revisions/revisionHeaders.xml"]] }],
    ],
    [
      "a digital signature",
      [
        {},
        {
          parts: {
            "_xmlsignatures/origin.sigs": { type: null, xml: "" },
          },
        },
      ],
    ],
  ])("%s", async (what, args) => {
    const result = await inspect(...args);
    expect(result).toMatch(/^FileUnsupported: it contains /);
    expect(result).toContain(what);
    expect(result).toMatch(/, which \S+ can't keep safely$/);
  });
});

describe("a tab that has the name of one of ours", () => {
  it("is refused when it is a chart sheet or the tracker tab itself", async () => {
    const disk = await trackerDisk();
    const zip = Zip.read(disk.bytes);
    const rels = new TextDecoder().decode(
      await zip.bytes("xl/_rels/workbook.xml.rels"),
    );
    await zip.set(
      "xl/_rels/workbook.xml.rels",
      new TextEncoder().encode(
        rels.replace(/(Id="rId2" Type="[^"]*\/)worksheet"/, '$1chartsheet"'),
      ),
    );
    disk.replace(zip.toBytes());
    await expect(
      inspectFile(new LocalFile(disk.handle, "read")),
    ).rejects.toMatchObject({
      code: "FileUnsupported",
      message: expect.stringContaining("a tab named “Statuses”"),
    });
    const alone = new FakeDisk(
      await buildXlsx({ sheets: [{ name: "settings", rows: [["Company"]] }] }),
    );
    await expect(
      inspectFile(new LocalFile(alone.handle, "read")),
    ).rejects.toMatchObject({
      message: expect.stringContaining("a tab named “Settings”"),
    });
  });
});
