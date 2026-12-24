import { describe, expect, it } from "vitest";
import { richXlsx, type Rich } from "@@/test/helpers/rich-workbook";
import {
  packageProblems,
  readParts,
  sheetXml,
  type TestCell,
} from "@@/test/helpers/workbook";
import { unsupported } from "./compatibility";
import { moveReferences } from "./references";
import type { RowMap } from "./row-map";
import { openWorkbook } from "./workbook";

/** Jobs in rows 2 to 4. */
const sort: RowMap = { last: 4, order: [4, 2, 3] };
const insert: RowMap = { last: 4, order: [2, null, 3, 4] };
const JOBS: TestCell[][] = [["Company"], ["a"], ["b"], ["c"]];

async function moved(rich: Partial<Rich>, map: RowMap) {
  const wb = await openWorkbook(richXlsx({ rows: JOBS, ...rich }));
  expect(unsupported(wb, "Tracker", map.last)).toBeNull();
  const next = wb.copy();
  moveReferences(next, "Tracker", map);
  next.sheet("Tracker").applyRowMap(map);
  const bytes = await next.toBytes();
  expect(packageProblems(bytes)).toEqual([]);
  const parts = readParts(bytes);
  return {
    next,
    main: parts["xl/worksheets/sheet1.xml"] as string,
    other: parts["xl/worksheets/sheet2.xml"] as string,
    parts,
  };
}

const other = (...formulas: string[]) => ({
  Other: sheetXml([formulas.map((f) => ({ f }))]),
});
const formulas = (xml: string): string[] =>
  [...xml.matchAll(/<(?:xm:)?f>([^<]*)<\//g)].map((m) => m[1] as string);

describe("cell formulas", () => {
  const refs = [
    "Tracker!A2",
    "SUM(Tracker!A2:A4)",
    "SUM(Tracker!A:A)",
    "Tracker!A1",
    "Tracker!A9",
    "Tracker!$A$4:$A$4",
    "COUNTA(tracker!2:4)",
  ];

  it("follow, stay and shift on a sort", async () => {
    const { other: xml } = await moved({ others: other(...refs) }, sort);
    expect(formulas(xml)).toEqual([
      "Tracker!A3",
      "SUM(Tracker!A2:A4)",
      "SUM(Tracker!A:A)",
      "Tracker!A1",
      "Tracker!A9",
      "Tracker!$A$2:$A$2",
      "COUNTA(tracker!2:4)",
    ]);
  });

  it("grow and move down on an insert", async () => {
    const { other: xml } = await moved({ others: other(...refs) }, insert);
    expect(formulas(xml)).toEqual([
      "Tracker!A2",
      "SUM(Tracker!A2:A5)",
      "SUM(Tracker!A:A)",
      "Tracker!A1",
      "Tracker!A10",
      "Tracker!$A$5:$A$5",
      "COUNTA(tracker!2:5)",
    ]);
  });

  it("move with their row on the main tab, shared ones written out", async () => {
    const rows =
      '<row r="1"/><row r="2"><c r="A2"><v>1</v></c><c r="B2"><f t="shared" ref="B2:B4" si="0">A2&amp;$A$1</f></c></row><row r="3"><c r="A3"><v>2</v></c><c r="B3"><f t="shared" si="0"/></c></row><row r="4"><c r="A4"><v>3</v></c><c r="B4"><f t="shared" si="0"/></c></row><row r="5"><c r="B5"><f>SUM(A2:A4)</f></c></row>';
    const { main } = await moved({ rows }, sort);
    expect(formulas(main)).toEqual([
      "A2&amp;$A$1",
      "A3&amp;$A$1",
      "A4&amp;$A$1",
      "SUM(A2:A4)",
    ]);
  });

  it("writes out a shared formula of another tab that looks at the jobs", async () => {
    const xml = sheetXml(
      '<row r="1"><c r="A1"><f t="shared" ref="A1:B1" si="0">Tracker!A2</f></c><c r="B1"><f t="shared" si="0"/></c></row>',
    );
    const result = await moved({ others: { Other: xml } }, sort);
    expect(formulas(result.other)).toEqual(["Tracker!A3", "Tracker!B3"]);
  });
});

describe("rules and lists", () => {
  const cf = (sqref: string, formula: string) =>
    `<conditionalFormatting sqref="${sqref}"><cfRule type="expression" priority="1"><formula>${formula}</formula></cfRule></conditionalFormatting>`;
  const read = (xml: string) => [
    /sqref="([^"]*)"/.exec(xml)?.[1],
    /<formula1?>([^<]*)</.exec(xml)?.[1],
  ];

  it.each([
    ["all jobs, on a sort", cf("A2:B4", "A2=1"), sort, "A2:B4", "A2=1"],
    ["all jobs, on an insert", cf("A2:B4", "A2=1"), insert, "A2:B5", "A2=1"],
    [
      "a whole column",
      cf("A1:A1048576", "$A1=1"),
      insert,
      "A1:A1048576",
      "$A1=1",
    ],
    ["one job", cf("B4", "A4=1"), sort, "B2", "A2=1"],
    ["some jobs, split", cf("A2:A3", "A2=1"), insert, "A2 A4", "A2=1"],
    ["some jobs, moved", cf("A2:A3", "A2=1"), sort, "A3:A4", "A3=1"],
    ["an absolute cell", cf("C2:C4", "A2=$A$4"), sort, "C2:C4", "A2=$A$2"],
  ] as const)("conditional format over %s", async (_, after, map, sqref, f) => {
    expect(read((await moved({ after }, map)).main)).toEqual([sqref, f]);
  });

  it("moves validations, ignored errors, protected ranges and merges", async () => {
    const after =
      '<protectedRanges><protectedRange sqref="A2:A4" name="p"/></protectedRanges><mergeCells count="1"><mergeCell ref="B4:C4"/></mergeCells><dataValidations count="1"><dataValidation type="list" sqref="B2"><formula1>$A$1:$A$1</formula1></dataValidation></dataValidations><ignoredErrors><ignoredError sqref="A3" numberStoredAsText="1"/></ignoredErrors>';
    const { main } = await moved({ after }, sort);
    expect(main).toContain('<protectedRange sqref="A2:A4"');
    expect(main).toContain('<mergeCell ref="B2:C2"/>');
    expect(main).toContain('type="list" sqref="B3"');
    expect(main).toContain('<ignoredError sqref="A4"');
  });

  it("moves the x14 forms and sparklines", async () => {
    const x = 'xmlns:x14="x14" xmlns:xm="xm"';
    const after = `<extLst><ext><x14:conditionalFormattings ${x}><x14:conditionalFormatting><x14:cfRule type="expression"><xm:f>A4=1</xm:f></x14:cfRule><xm:sqref>B4</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext><ext><x14:sparklineGroups ${x}><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>Tracker!A4:C4</xm:f><xm:sqref>D4</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>`;
    const { main } = await moved({ after }, sort);
    expect(main).toContain("<xm:f>A2=1</xm:f></x14:cfRule><xm:sqref>B2<");
    expect(main).toContain("<xm:f>Tracker!A2:C2</xm:f><xm:sqref>D2<");
  });

  it("splits a link into one per range, with the same target", async () => {
    const after =
      '<hyperlinks><hyperlink ref="A2:A3" r:id="rl1"/><hyperlink ref="B4" location="Tracker!A4"/></hyperlinks>';
    const { main } = await moved({ after, links: ["https://x.test"] }, insert);
    expect(main).toContain(
      '<hyperlink ref="A2" r:id="rl1"/><hyperlink ref="A4" r:id="rl1"/><hyperlink ref="B5" location="Tracker!A5"/>',
    );
  });

  it("ends a filter from row 1 at the last job, and drops its sort", async () => {
    const names =
      '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$B$3</definedName><definedName name="Z_1.wvu.FilterData" localSheetId="0">Tracker!$A$3:$B$4</definedName>';
    const after =
      '<autoFilter ref="A1:B3"><sortState ref="A2:B3"/></autoFilter>';
    const { main, parts } = await moved({ after, names }, insert);
    expect(main).toContain('<autoFilter ref="A1:B5"></autoFilter>');
    expect(parts["xl/workbook.xml"]).toContain(">Tracker!$A$1:$B$5<");
    expect(parts["xl/workbook.xml"]).toContain(">Tracker!$A$3:$B$4<");
  });
});

describe("names, charts, tables and pivot tables", () => {
  const name = (n: string, value: string) =>
    `<definedName name="${n}">${value}</definedName>`;

  it("moves absolute references of names, and keeps relative ones and print areas", async () => {
    const names =
      name("one", "Tracker!$A$4") +
      name("all", "Tracker!$A$2:$A$4") +
      name("rel", "Tracker!A2:A3") +
      name("_xlnm.Print_Area", "Tracker!$A$2:$A$3");
    const { parts } = await moved({ names }, insert);
    const book = parts["xl/workbook.xml"] as string;
    expect(book).toContain(">Tracker!$A$5<");
    expect(book).toContain(">Tracker!$A$2:$A$5<");
    expect(book).toContain('name="rel">Tracker!A2:A3<');
    expect(book).toContain(">Tracker!$A$2:$A$3<");
  });

  it("grows a chart, a table and a pivot source over all jobs", async () => {
    const { parts } = await moved(
      {
        chart: ["Tracker!$A$2:$A$4", "Tracker!$A$1", "Tracker!$B$4"],
        table: { ref: "A1:B4" },
        pivot: "A1:B4",
      },
      insert,
    );
    expect(
      formulas(parts["xl/charts/chart1.xml"]?.replaceAll("c:f", "f") ?? ""),
    ).toEqual(["Tracker!$A$2:$A$5", "Tracker!$A$1", "Tracker!$B$5"]);
    expect(parts["xl/tables/table1.xml"]).toMatch(/ref="A1:B5".*ref="A1:B5"/);
    expect(parts["xl/pivotCache/pivotCacheDefinition1.xml"]).toContain(
      'ref="A1:B5"',
    );
  });
});

describe("any order", () => {
  // A small repeatable generator.
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;

  it("leaves every formula reading the job it read", async () => {
    for (let run = 0; run < 25; run++) {
      const n = 1 + random(8);
      const rows: TestCell[][] = [["Company"]];
      for (let i = 0; i < n; i++)
        rows.push([`job${i}`, { f: `A${i + 2}` }, { f: `$A$${i + 2}&A2` }]);
      const old = Array.from({ length: n }, (_, i) => i + 2);
      const order: (number | null)[] = [];
      while (old.length) order.push(...old.splice(random(old.length), 1));
      if (random(2)) order.splice(random(order.length + 1), 0, null);
      const elsewhere = other(
        ...rows.slice(1).map((_, i) => `Tracker!A${i + 2}`),
      );
      const { next } = await moved(
        { rows, others: elsewhere },
        { last: n + 1, order },
      );
      const main = next.sheet("Tracker");
      const at = (ref: string) => main.value(Number(/\d+$/.exec(ref)?.[0]), 0);
      const f = (sheet: typeof main, row: number, col: number): string => {
        const e = sheet.formulaElement(row, col);
        return String(e?.children[0] ?? "").replaceAll("&amp;", "&");
      };
      for (const row of main.rowNumbers().slice(1)) {
        const job = main.value(row, 0);
        if (job === null) continue;
        expect(at(f(main, row, 1))).toBe(job);
        expect(at(f(main, row, 2).split("&")[0] as string)).toBe(job);
        expect(at(f(main, row, 2).split("&")[1] as string)).toBe("job0");
      }
      for (let i = 0; i < n; i++)
        expect(at(f(next.sheet("Other"), 1, i))).toBe(`job${i}`);
    }
  });
});
