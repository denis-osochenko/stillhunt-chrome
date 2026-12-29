import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  jobRows,
  LAST_JOB,
  partText,
  rels,
  tracker,
  type Tracker,
} from "@@/test/helpers/tracker-xlsx";
import { MAIN_NS } from "@@/test/helpers/xlsx";
import { checkKept } from "./checks";
import { moveRows, stretchFilter } from "./moves";
import { Workbook } from "./workbook";
import { serializeXml, setAttr } from "./xml";

async function refusal(of: Tracker): Promise<string> {
  const { wb, main } = await tracker(of);
  try {
    checkKept(wb, main, LAST_JOB);
  } catch (error) {
    return (error as { problem: { what: string } }).problem.what;
  }
  expect(wb.parts.changed).toBe(false);
  return "kept";
}

const inNotes = (formula: string): Tracker => ({
  notes: `<row r="1"><c r="A1"><f>${formula}</f></c></row>`,
});
const inJob = (cell: string): Tracker => ({ rows: jobRows({ 2: cell }) });
const some = "references to only some of the jobs";

const workbook = (inner: string) => ({
  extra: {
    "xl/workbook.xml":
      `<workbook xmlns="${MAIN_NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `${inner.startsWith("<workbookPr") ? inner : ""}<sheets><sheet name="Tracker" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets>` +
      `${inner.startsWith("<workbookPr") ? "" : inner}</workbook>`,
  },
});

const sheetPart = (kind: string, path: string, xml: string): Tracker => ({
  extra: {
    "xl/worksheets/_rels/sheet1.xml.rels": rels([kind, `../${path}`]),
    [`xl/${path}`]: xml,
  },
});

const cases: [string, string, Tracker][] = [
  ["a formula over some jobs", some, inNotes("SUM(Tracker!A2:A3)")],
  [
    "a shared formula",
    some,
    {
      notes:
        '<row r="1"><c r="A1"><f t="shared" ref="A1:A2" si="0">SUM(Tracker!A1:A5)</f></c></row>' +
        '<row r="4"><c r="A4"><f t="shared" si="0"/></c></row>',
    },
  ],
  [
    "a name",
    some,
    workbook(
      '<definedNames><definedName name="n">Tracker!$A$2:$A$3</definedName></definedNames>',
    ),
  ],
  [
    "a chart",
    some,
    {
      extra: {
        "xl/worksheets/_rels/sheet2.xml.rels": rels([
          "chart",
          "../charts/c.xml",
        ]),
        "xl/charts/c.xml": "<chartSpace><f>Tracker!$A$2:$A$3</f></chartSpace>",
      },
    },
  ],
  [
    "a link over some jobs",
    some,
    {
      tail: '<hyperlinks><hyperlink ref="A2:A3" location="Notes!A1"/></hyperlinks>',
    },
  ],
  [
    "a control's linked cell",
    some,
    sheetPart(
      "ctrlProp",
      "ctrlProps/p.xml",
      '<formControlPr fmlaLink="$B$2"/>',
    ),
  ],
  [
    "a dropdown of another tab over some jobs",
    some,
    {
      notesTail:
        '<dataValidations><dataValidation sqref="A1"><formula1>Tracker!$A$2:$A$3</formula1></dataValidation></dataValidations>',
    },
  ],
  [
    "merged rows",
    "merged cells across job rows",
    { tail: '<mergeCells><mergeCell ref="B2:B3"/></mergeCells>' },
  ],
  [
    "a merge from the header",
    "merged cells across job rows",
    { tail: '<mergeCells><mergeCell ref="B1:B2"/></mergeCells>' },
  ],
  [
    "an array over rows",
    "an array formula over several rows",
    inJob('<c r="B2"><f t="array" ref="B2:B3">A2:A3</f></c>'),
  ],
  [
    "a data table",
    "a data table",
    inJob('<c r="B2"><f t="dataTable" ref="B2:B3" r1="C1"/></c>'),
  ],
  [
    "a pivot table",
    "a pivot table on the tracker tab",
    sheetPart("pivotTable", "pivotTables/p.xml", "<pivotTableDefinition/>"),
  ],
  [
    "a partial table",
    "a table that covers only some of the jobs",
    sheetPart("table", "tables/t.xml", '<table ref="A1:B3"/>'),
  ],
  [
    "a table with totals among the jobs",
    "a table that covers only some of the jobs",
    sheetPart(
      "table",
      "tables/t.xml",
      '<table ref="A1:B5" totalsRowCount="1"/>',
    ),
  ],
  [
    "a signature",
    "a digital signature",
    { extra: { "_xmlsignatures/origin.sigs": "" } },
  ],
  [
    "1904 dates",
    "dates counted from 1904",
    workbook('<workbookPr date1904="1"/>'),
  ],
  [
    "a reference over tabs",
    "a formula across several tabs",
    inNotes("SUM(Tracker:Notes!A2)"),
  ],
];

describe("checkKept", () => {
  it.each(cases)("refuses %s", async (_, what, of) => {
    expect(await refusal(of)).toBe(what);
  });

  it.each<[string, Tracker]>([
    [
      "references to one job, all jobs and columns",
      inNotes("Tracker!A3+SUM(Tracker!A2:A5)+SUM(Tracker!A:A)"),
    ],
    ["a range inside another tab", inNotes("SUM(A2:A3)")],
    [
      "a rule on some rows",
      {
        tail: '<conditionalFormatting sqref="A2:A3"><cfRule><formula>$B2=1</formula></cfRule></conditionalFormatting>',
      },
    ],
    [
      "a merge within a job and below them",
      {
        tail: '<mergeCells><mergeCell ref="B2:C2"/><mergeCell ref="B8:B9"/></mergeCells>',
      },
    ],
  ])("keeps %s", async (_, of) => {
    expect(await refusal(of)).toBe("kept");
  });

  it("does not mind another tab's drawing that is not XML", async () => {
    expect(
      await refusal({
        extra: {
          "xl/worksheets/_rels/sheet2.xml.rels": rels([
            "vmlDrawing",
            "../drawings/v.vml",
          ]),
          "xl/drawings/v.vml": "<xml><br></xml>",
        },
      }),
    ).toBe("kept");
  });

  it("is quick for 2,000 jobs with formulas", async () => {
    let rows = "";
    for (let r = 2; r <= 2001; r++)
      rows += `<row r="${r}"><c r="A${r}"><v>1</v></c><c r="B${r}"><f>A${r}*2</f></c><c r="C${r}"><f t="shared" ${r === 2 ? 'ref="C2:C2001" ' : ""}si="0"${r === 2 ? ">SUM($A$2:A2001)</f>" : "/>"}</c><c r="D${r}"><f>SUM(A${r}:B${r})</f></c></row>`;
    // A range that stays over all jobs in every cell of the column.
    rows = rows.replace("SUM($A$2:A2001)", "SUM($A$2:$A$2001)");
    const { wb, main } = await tracker({ rows });
    main.peek();
    const start = performance.now();
    checkKept(wb, main, 2001);
    expect(performance.now() - start).toBeLessThan(100);
  });
});

describe("a file written by exceljs", () => {
  const load = async () => {
    const wb = await Workbook.open(
      new Uint8Array(readFileSync("test/fixtures/excel/rich.xlsx")),
    );
    const [main, notes] = wb.sheets;
    if (!main || !notes) throw new Error("No sheets.");
    return { wb, main, notes };
  };
  const content = (book: Awaited<ReturnType<typeof load>>) =>
    book.wb.sheets.map((sheet) => ({
      values: sheet.values(),
      formulas: [...sheet.formulaCells()].sort(),
      parts: book.wb.parts.zipEntries().length,
    }));

  it("is kept", async () => {
    const { wb, main } = await load();
    checkKept(wb, main, 6);
    expect(wb.parts.changed).toBe(false);
  });

  it("is the same after moving there and back", async () => {
    const book = await load();
    const before = content(book);
    const move = {
      sheet: "Tracker",
      lastJob: 6,
      inserted: 0,
      to: (row: number) => (row >= 2 && row <= 6 ? 8 - row : row),
    };
    moveRows(book.wb, book.main, move);
    expect(book.main.values()[1]?.[0]).toBe("Echo");
    expect(book.notes.values()[0]?.[1]).toBe("Acme");
    moveRows(book.wb, book.main, move);
    const again = await Workbook.open(await book.wb.save());
    const [main, notes] = again.sheets;
    if (!main || !notes) throw new Error("No sheets.");
    expect(content({ wb: again, main, notes })).toEqual(before);
  });

  it("changes nothing but the filter when that is stretched", async () => {
    const { wb, main } = await load();
    setAttr(main.section("autoFilter"), "ref", "A1:H2");
    const texts = () =>
      wb.parts
        .names()
        .filter((name) => /\.(xml|vml|rels)$/.test(name))
        .map((name) => serializeXml(wb.parts.xml(name)));
    const before = texts();
    expect(stretchFilter(wb, main, 6)).toBe(true);
    expect(texts()).toEqual(
      before.map((xml) => xml.replace('ref="A1:H2"', 'ref="A1:H6"')),
    );
    expect(stretchFilter(wb, main, 6)).toBe(false);
  });

  it("keeps the formulas, comments, links and names on their jobs", async () => {
    const { wb, main, notes } = await load();
    const move = {
      sheet: "Tracker",
      lastJob: 6,
      inserted: 1,
      to: (row: number) => (row >= 2 && row <= 6 ? 9 - row : row),
    };
    moveRows(wb, main, move);
    const out = (path: string) => partText(wb, path);
    expect(main.values().map((r) => r?.[0])).toEqual([
      "Company",
      undefined,
      "Echo",
      "Dune",
      "Core",
      "Bolt",
      "Acme",
    ]);
    expect(out(main.path)).toContain('<c r="E7" t="str"><f>A7&amp;');
    expect(out(main.path)).toContain('sqref="A2:E7"');
    expect(out(main.path)).toContain('<hyperlink ref="A5"');
    expect(out("xl/comments1.xml")).toContain('ref="A6"');
    expect(out("xl/comments1.xml")).toContain('ref="B4"');
    expect(out("xl/drawings/vmlDrawing1.vml")).toContain("<x:Row>5</x:Row>");
    expect(out("xl/workbook.xml")).toContain(">Tracker!$B$6<");
    expect(out("xl/workbook.xml")).toContain(">Tracker!$A$2:$A$7<");
    expect(out(notes.path)).toContain("<f>Tracker!A7</f>");
    expect(out(notes.path)).toContain("<f>Tracker!B4</f>");
    expect(out(notes.path)).toContain("<f>COUNTA(Tracker!A2:A7)</f>");
  });
});
