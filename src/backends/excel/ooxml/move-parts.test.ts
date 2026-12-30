import { describe, expect, it } from "vitest";
import {
  makeBook,
  type BookSpec,
  type SheetSpec,
} from "@@/test/fakes/excel/make-book";
import { checkXlsx, unzip } from "@@/test/helpers/check-xlsx";
import { RowMover } from "./move-parts";
import { Package } from "./package";
import { RowMap } from "./row-map";
import { Workbook } from "./workbook";

const MAIN = "xl/worksheets/sheet1.xml";
const OTHER = "xl/worksheets/sheet2.xml";
const JOBS = ["Company", "Acme", "Globex", "Initech", "Umbrella"];
/** Rows 2, 3, 4, 5 become 3, 5, 2, 4. */
const SORT = [2, 0, 3, 1];
const ADD = [0, 1, 2, 3, "new"] as const;

interface Opts {
  main?: Partial<SheetSpec>;
  other?: Partial<SheetSpec>;
  book?: Partial<BookSpec>;
  order?: readonly (number | "new")[];
  title?: string;
}

/** The parts of a book with four jobs after its rows moved; the file is checked on the way. */
async function moved(o: Opts): Promise<(path: string) => string> {
  const title = o.title ?? "Tracker";
  const bytes = makeBook({
    sheets: [
      { name: title, rows: JOBS.map((j) => [j, "x"]), ...o.main },
      { name: "Other", rows: [["y"]], ...o.other },
    ],
    ...o.book,
  });
  expect(checkXlsx(bytes)).toEqual([]);
  const wb = new Workbook(await Package.open(bytes));
  const map =
    o.order === undefined ? new RowMap(5, SORT) : new RowMap(5, o.order);
  new RowMover(wb, { title, path: MAIN }, map).run();
  wb.commit();
  const out = await wb.pkg.bytes(new Date(2026, 0, 1));
  expect(checkXlsx(out)).toEqual([]);
  const files = unzip(out);
  return (path) => files.get(path)?.toString("utf8") ?? "";
}
const refused = (o: Opts): Promise<string> =>
  moved(o).then(
    () => "accepted",
    (e: unknown) => String((e as { what?: string }).what),
  );
/** The jobs' rows with one more cell each. */
const withColumn = (cell: (row: number) => object): Partial<SheetSpec> => ({
  rows: JOBS.map((j, i) =>
    i === 0 ? [j, "More"] : [j, cell(i + 1) as { v: number }],
  ),
});
const formulas = (xml: string): Record<string, string> =>
  Object.fromEntries(
    [...xml.matchAll(/<c r="(\w+)"[^>]*><f[^>]*>([^<]*)<\/f>/g)].map((m) => [
      m[1],
      m[2],
    ]),
  );

describe("moved rows: the main tab", () => {
  it("rows and cells", async () => {
    const xml = (await moved({ main: { rowAttrs: { 2: `ht="33"` } } }))(MAIN);
    expect(
      [...xml.matchAll(/<c r="(A\d)" t="s"><v>(\d)/g)].map((m) => m.slice(1)),
    ).toEqual([
      ["A1", "0"],
      ["A2", "4"],
      ["A3", "2"],
      ["A4", "5"],
      ["A5", "3"],
    ]);
    expect(xml).toContain(`<row r="3" ht="33">`);
  });

  it("formulas follow their jobs, with $ and without", async () => {
    const get = await moved({
      main: withColumn((r) => ({
        f: `A${r}&$A$${r}&B1&SUM(C:C)&SUM(A2:A5)&"A2"`,
        v: 1,
      })),
    });
    expect(formulas(get(MAIN))).toEqual({
      B2: `A2&amp;$A$2&amp;B1&amp;SUM(C:C)&amp;SUM(A2:A5)&amp;&quot;A2&quot;`,
      B3: `A3&amp;$A$3&amp;B1&amp;SUM(C:C)&amp;SUM(A2:A5)&amp;&quot;A2&quot;`,
      B4: `A4&amp;$A$4&amp;B1&amp;SUM(C:C)&amp;SUM(A2:A5)&amp;&quot;A2&quot;`,
      B5: `A5&amp;$A$5&amp;B1&amp;SUM(C:C)&amp;SUM(A2:A5)&amp;&quot;A2&quot;`,
    });
  });

  it("shared formulas are written out per cell", async () => {
    const get = await moved({
      main: withColumn((r) => ({
        f:
          r === 2
            ? `<f t="shared" ref="B2:B5" si="0">A2&amp;A1</f>`
            : `<f t="shared" si="0"/>`,
        v: 1,
      })),
    });
    const xml = get(MAIN);
    expect(xml).not.toContain('shared"');
    // Each still reads its own job and the one that stood above it.
    expect(formulas(xml)).toEqual({
      B3: "A3&amp;A1",
      B5: "A5&amp;A3",
      B2: "A2&amp;A5",
      B4: "A4&amp;A2",
    });
  });

  it("an array formula over one row moves its area; a data table its inputs", async () => {
    const get = await moved({
      main: withColumn((r) =>
        r === 2
          ? { f: `<f t="array" ref="B2:C2">A2:A5</f>`, v: 1 }
          : r === 4
            ? { f: `<f t="dataTable" ref="B4:B4" r1="A5"/>`, v: 1 }
            : { v: r },
      ),
    });
    expect(get(MAIN)).toContain(`<f t="array" ref="B3:C3">A2:A5</f>`);
    expect(get(MAIN)).toContain(`<f t="dataTable" ref="B2" r1="A4"/>`);
  });

  it.each<[string, string, string]>([
    [
      "merged cells",
      `<mergeCells count="2"><mergeCell ref="A2:B2"/><mergeCell ref="D1:E1"/></mergeCells>`,
      `<mergeCells count="2"><mergeCell ref="A3:B3"/><mergeCell ref="D1:E1"/></mergeCells>`,
    ],
    [
      "links, one element per run of rows",
      `<hyperlinks><hyperlink ref="A2" location="Tracker!A5"/><hyperlink ref="B2:B3" display="d" location="Other!A5"/></hyperlinks>`,
      `<hyperlinks><hyperlink ref="A3" location="Tracker!A4"/><hyperlink ref="B3" display="d" location="Other!A5"/><hyperlink ref="B5" display="d" location="Other!A5"/></hyperlinks>`,
    ],
    [
      "a filter with its sort",
      `<autoFilter ref="A1:B5"><sortState ref="A2:B5"><sortCondition ref="B2:B5"/></sortState></autoFilter>`,
      `<autoFilter ref="A1:B5"><sortState ref="A2:B5"><sortCondition ref="B2:B5"/></sortState></autoFilter>`,
    ],
    [
      "a watched cell",
      `<cellWatches><cellWatch r="B2"/></cellWatches>`,
      `<cellWatches><cellWatch r="B3"/></cellWatches>`,
    ],
    [
      "protected ranges and ignored errors",
      `<ignoredErrors><ignoredError sqref="B2:B3" numberStoredAsText="1"/></ignoredErrors>`,
      `<ignoredErrors><ignoredError sqref="B3 B5" numberStoredAsText="1"/></ignoredErrors>`,
    ],
    [
      "formatting of some jobs, with its formula at the new first cell",
      `<conditionalFormatting sqref="A3:B4"><cfRule type="expression" priority="1"><formula>AND($B3=1,$A$2=2,$A$1=3)</formula></cfRule></conditionalFormatting>`,
      `<conditionalFormatting sqref="A2:B2 A5:B5"><cfRule type="expression" priority="1"><formula>AND($B2=1,$A$3=2,$A$1=3)</formula></cfRule></conditionalFormatting>`,
    ],
    [
      "formatting of all jobs",
      `<conditionalFormatting sqref="A2:B5"><cfRule type="expression" priority="1"><formula>COUNTIF($A$2:$A$5,$A2)&gt;COUNTIF($A$2:$A2,$A2)</formula></cfRule></conditionalFormatting>`,
      `<conditionalFormatting sqref="A2:B5"><cfRule type="expression" priority="1"><formula>COUNTIF($A$2:$A$5,$A2)&gt;COUNTIF($A$2:$A2,$A2)</formula></cfRule></conditionalFormatting>`,
    ],
    [
      "the limits of a colour scale",
      `<conditionalFormatting sqref="B2:B5"><cfRule type="colorScale" priority="1"><colorScale><cfvo type="num" val="$B$2"/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF000000"/></colorScale></cfRule></conditionalFormatting>`,
      `<conditionalFormatting sqref="B2:B5"><cfRule type="colorScale" priority="1"><colorScale><cfvo type="num" val="$B$3"/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF000000"/></colorScale></cfRule></conditionalFormatting>`,
    ],
    [
      "validation",
      `<dataValidations count="1"><dataValidation type="custom" sqref="B2"><formula1>B2&gt;$A$5</formula1></dataValidation></dataValidations>`,
      `<dataValidations count="1"><dataValidation type="custom" sqref="B3"><formula1>B3&gt;$A$4</formula1></dataValidation></dataValidations>`,
    ],
    [
      "the 2010 forms and sparklines",
      `<extLst><ext uri="u"><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="expression" priority="9" id="{1}"><xm:f>$B2=Other!$A$1</xm:f></x14:cfRule><xm:sqref>A2</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings><x14:dataValidations><x14:dataValidation type="list"><x14:formula1><xm:f>Other!$A$1:$A$3</xm:f></x14:formula1><xm:sqref>B2:B3</xm:sqref></x14:dataValidation></x14:dataValidations><x14:sparklineGroups><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>Tracker!B2:E2</xm:f><xm:sqref>F2</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>`,
      `<extLst><ext uri="u"><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="expression" priority="9" id="{1}"><xm:f>$B3=Other!$A$1</xm:f></x14:cfRule><xm:sqref>A3</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings><x14:dataValidations><x14:dataValidation type="list"><x14:formula1><xm:f>Other!$A$1:$A$3</xm:f></x14:formula1><xm:sqref>B3 B5</xm:sqref></x14:dataValidation></x14:dataValidations><x14:sparklineGroups><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>Tracker!B3:E3</xm:f><xm:sqref>F3</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>`,
    ],
  ])("%s", async (_, before, after) => {
    const xml = (await moved({ main: { after: before } }))(MAIN);
    expect(xml.slice(xml.indexOf("</sheetData>") + 12)).toBe(
      `${after}</worksheet>`,
    );
  });

  it("a new job: what covers all jobs grows, what covers one or some does not", async () => {
    const xml = (
      await moved({
        order: ADD,
        main: {
          after: `<sheetProtection sheet="1"/><protectedRanges><protectedRange name="r" sqref="B2:B5"/></protectedRanges><autoFilter ref="A1:B5"/><conditionalFormatting sqref="A2:A5"><cfRule type="expression" priority="1"><formula>$A$2:$A$5="x"</formula></cfRule></conditionalFormatting><conditionalFormatting sqref="B5"><cfRule type="expression" priority="2"><formula>TRUE</formula></cfRule></conditionalFormatting><hyperlinks><hyperlink ref="B2:B5" location="a"/></hyperlinks>`,
        },
      })
    )(MAIN);
    expect(
      [...xml.matchAll(/ (?:sq)?ref="([^"]+)"/g)].map((m) => m[1]),
    ).toEqual(["B2:B6", "A1:B6", "A2:A6", "B5", "B2:B5"]);
    expect(xml).toContain(`<formula>$A$2:$A$6=&quot;x&quot;</formula>`);
  });

  it("a link to elsewhere keeps its address, also when the fragment looks like a cell", async () => {
    const link = (ref: string, fragment: string): string =>
      `<hyperlink ref="${ref}" r:id="rId9" location="${fragment}"/>`;
    const get = await moved({
      main: {
        after: `<hyperlinks>${link("A2", "job2")}${link("A3", "/job/JR3")}${link("A4", "t3:t4")}</hyperlinks>`,
        rels: [
          {
            id: "rId9",
            kind: "hyperlink",
            target: "https://jobs.example/",
            external: true,
          },
        ],
      },
    });
    expect(get(MAIN)).toContain(
      `<hyperlinks>${link("A3", "job2")}${link("A5", "/job/JR3")}${link("A2", "t3:t4")}</hyperlinks>`,
    );
  });

  it("a filter that ends before the last job is stretched when rows move", async () => {
    const opts = {
      main: { after: `<autoFilter ref="A1:B3"/>` },
      book: {
        names: `<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$B$3</definedName>`,
      },
    };
    const get = await moved(opts);
    expect(get(MAIN)).toContain(`<autoFilter ref="A1:B5"/>`);
    expect(get("xl/workbook.xml")).toContain(">Tracker!$A$1:$B$5<");
    expect((await moved({ ...opts, order: [0, 1, 2, 3] }))(MAIN)).toContain(
      `<autoFilter ref="A1:B3"/>`,
    );
  });
});

describe("moved rows: everything else", () => {
  it("formulas, rules and links of other tabs", async () => {
    const xml = (
      await moved({
        other: {
          rows: [
            [{ f: "tracker!B2+'Tracker'!$B$3+B2", v: 1 }],
            [{ f: "COUNTIF(Tracker!A:A,A2)", v: 1 }],
          ],
          after: `<conditionalFormatting sqref="A1"><cfRule type="expression" priority="1"><formula>Tracker!$B5=1</formula></cfRule></conditionalFormatting><conditionalFormatting sqref="B1:B9"><cfRule type="expression" priority="2"><formula>Tracker!$B$5=Tracker!$B6</formula></cfRule></conditionalFormatting><dataValidations count="1"><dataValidation type="list" sqref="C1:C9"><formula1>Tracker!$A$2:$A$5</formula1></dataValidation></dataValidations><hyperlinks><hyperlink ref="A1" location="Tracker!A2:B2"/></hyperlinks>`,
        },
      })
    )(OTHER);
    expect(formulas(xml).A1).toBe("tracker!B3+'Tracker'!$B$5+B2");
    expect(formulas(xml).A2).toBe("COUNTIF(Tracker!A:A,A2)");
    expect(xml).toContain("<formula>Tracker!$B4=1</formula>");
    expect(xml).toContain("<formula>Tracker!$B$4=Tracker!$B6</formula>");
    expect(xml).toContain("<formula1>Tracker!$A$2:$A$5</formula1>");
    expect(xml).toContain(`<hyperlink ref="A1" location="Tracker!A3:B3"/>`);
  });

  it("a tab whose name needs quotes and escapes", async () => {
    const get = await moved({
      title: "Bob's <Jobs> & Co",
      other: { rows: [[{ f: "'Bob''s <Jobs> & Co'!B2", v: 1 }]] },
    });
    expect(formulas(get(OTHER)).A1).toBe("'Bob''s &lt;Jobs&gt; &amp; Co'!B3");
  });

  it("names: with $ they follow, without they stay relative", async () => {
    const xml = (
      await moved({
        book: {
          names: `<definedName name="all">Tracker!$A$2:$A$5</definedName><definedName name="one">Tracker!$B$2</definedName><definedName name="row">Tracker!$B1048576</definedName><definedName name="far">Other!$B$2</definedName>`,
        },
      })
    )("xl/workbook.xml");
    expect(
      [...xml.matchAll(/<definedName[^>]*>([^<]+)/g)].map((m) => m[1]),
    ).toEqual([
      "Tracker!$A$2:$A$5",
      "Tracker!$B$3",
      "Tracker!$B1048576",
      "Other!$B$2",
    ]);
  });

  const TABLE = (attrs: string, inner = ""): Opts => ({
    main: {
      after: `<tableParts count="1"><tablePart r:id="rId1"/></tableParts>`,
      rels: [{ id: "rId1", kind: "table", target: "../tables/table1.xml" }],
    },
    book: {
      parts: [
        {
          path: "xl/tables/table1.xml",
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml",
          data: `<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="T" displayName="T" ${attrs}><autoFilter ref="A1:B5"/><sortState ref="A2:B5"><sortCondition ref="B2:B5"/></sortState><tableColumns count="2"><tableColumn id="1" name="Company"/><tableColumn id="2" name="x">${inner}</tableColumn></tableColumns></table>`,
        },
      ],
    },
  });

  it("a table with its filter and sort grows with a new job", async () => {
    const xml = (await moved({ ...TABLE(`ref="A1:B5"`), order: ADD }))(
      "xl/tables/table1.xml",
    );
    expect([...xml.matchAll(/ ref="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "A1:B6",
      "A1:B6",
      "A2:B6",
      "B2:B6",
    ]);
  });

  it("a formula of a table's column", async () => {
    const xml = (
      await moved(
        TABLE(
          `ref="A1:B5"`,
          `<calculatedColumnFormula>T[[#This Row],[x]]*$B$2</calculatedColumnFormula>`,
        ),
      )
    )("xl/tables/table1.xml");
    expect(xml).toContain("T[[#This Row],[x]]*$B$3");
  });

  it("refuses a table with a totals row and one over some jobs", async () => {
    expect(await refused(TABLE(`ref="A1:B5" totalsRowCount="1"`))).toBe(
      "a table with a totals row",
    );
    expect(await refused(TABLE(`ref="A1:B4"`))).toBe(
      "a table that covers only some of the jobs",
    );
  });

  const PIVOT = (ref: string, sheet = "Tracker"): Opts => ({
    book: {
      parts: [
        {
          path: "xl/pivotCache/pivotCacheDefinition1.xml",
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml",
          kind: "pivotCacheDefinition",
          data: `<pivotCacheDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cacheSource type="worksheet"><worksheetSource ref="${ref}" sheet="${sheet}"/></cacheSource></pivotCacheDefinition>`,
        },
      ],
    },
  });

  it("the source of a pivot table", async () => {
    const path = "xl/pivotCache/pivotCacheDefinition1.xml";
    expect((await moved({ ...PIVOT("A1:B5"), order: ADD }))(path)).toContain(
      `ref="A1:B6"`,
    );
    expect(
      (await moved({ ...PIVOT("A1:B3", "Other"), order: ADD }))(path),
    ).toContain(`ref="A1:B3"`);
    expect(await refused(PIVOT("A1:B3"))).toBe(
      "a table that covers only some of the jobs",
    );
  });

  const CHART = (...f: string[]): Opts => ({
    book: {
      parts: [
        {
          path: "xl/charts/chart1.xml",
          type: "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
          data: `<c:chartSpace xmlns:c="c"><c:ser>${f.map((x) => `<c:f>${x}</c:f>`).join("")}</c:ser></c:chartSpace>`,
        },
      ],
    },
  });

  it("charts over all jobs, one job and another tab", async () => {
    const xml = (
      await moved({
        ...CHART(
          "Tracker!$B$2:$B$5",
          "(Tracker!$B$2,Tracker!$B$4)",
          "Other!$A$3",
        ),
        order: [...SORT, "new"],
      })
    )("xl/charts/chart1.xml");
    expect([...xml.matchAll(/<c:f>([^<]+)/g)].map((m) => m[1])).toEqual([
      "Tracker!$B$2:$B$6",
      "(Tracker!$B$3,Tracker!$B$2)",
      "Other!$A$3",
    ]);
    expect(await refused(CHART("Tracker!$B$2:$B$3"))).toBe(
      "a chart that covers only some of the jobs",
    );
  });

  it("the full ranges of a filtered chart move with the shown ones", async () => {
    const c15 = (name: string, ref: string): string =>
      `<c15:${name} xmlns:c15="d"><c15:sqref>${ref}</c15:sqref></c15:${name}>`;
    const chart: Opts = {
      book: {
        parts: [
          {
            path: "xl/charts/chart1.xml",
            type: "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
            data: `<c:chartSpace xmlns:c="c"><c:f>Tracker!$B$2:$B$5</c:f>${c15("fullRef", "Tracker!$B$2:$B$5")}${c15("formulaRef", "Tracker!$B$3")}</c:chartSpace>`,
          },
        ],
      },
    };
    const xml = (await moved({ ...chart, order: [...SORT, "new"] }))(
      "xl/charts/chart1.xml",
    );
    expect([...xml.matchAll(/<c15:sqref>([^<]+)/g)].map((m) => m[1])).toEqual([
      "Tracker!$B$2:$B$6",
      "Tracker!$B$5",
    ]);
    expect(xml).toContain("<c:f>Tracker!$B$2:$B$6</c:f>");
  });

  it("notes, threaded comments and their shapes", async () => {
    const get = await moved({
      main: {
        after: `<legacyDrawing r:id="rId1"/>`,
        rels: [
          { id: "rId1", kind: "vmlDrawing", target: "../drawings/v1.vml" },
          { id: "rId2", kind: "comments", target: "../comments1.xml" },
          { id: "rId3", kind: "threadedComment", target: "../threaded1.xml" },
        ],
      },
      book: {
        parts: [
          {
            path: "xl/comments1.xml",
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml",
            data: `<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>me</author></authors><commentList><comment ref="B2" authorId="0"><text><t>on Acme</t></text></comment><comment ref="A1" authorId="0"><text><t>top</t></text></comment></commentList></comments>`,
          },
          {
            path: "xl/threaded1.xml",
            type: "application/vnd.ms-excel.threadedcomments+xml",
            data: `<ThreadedComments xmlns="t"><threadedComment ref="B3" id="{1}"><text>t</text></threadedComment></ThreadedComments>`,
          },
          {
            path: "xl/drawings/v1.vml",
            data: `<xml xmlns:v="v" xmlns:x="x"><v:shape><x:ClientData ObjectType="Note"><x:Anchor>2, 15, 1, 2, 4, 15, 5, 4</x:Anchor><x:Row>1</x:Row><x:Column>1</x:Column></x:ClientData></v:shape><v:shape><x:ClientData ObjectType="Button"><x:Row>1</x:Row></x:ClientData></v:shape></xml>`,
          },
        ],
      },
    });
    expect(get("xl/comments1.xml")).toMatch(/ref="B3".*on Acme.*ref="A1"/);
    expect(get("xl/threaded1.xml")).toContain(`ref="B5"`);
    const vml = get("xl/drawings/v1.vml");
    expect(vml).toContain(
      "<x:Anchor>2, 15, 2, 2, 4, 15, 6, 4</x:Anchor><x:Row>2</x:Row>",
    );
    expect(vml).toContain(`"Button"><x:Row>1</x:Row>`);
  });
});

describe("what has no right answer is refused, moved or not", () => {
  const F = "a formula that covers only some of the jobs";
  const cell = (f: string): Opts => ({ other: { rows: [[{ f, v: 1 }]] } });
  it.each<[string, Opts, string]>([
    ["a formula over some jobs", cell("SUM(Tracker!B2:B3)"), F],
    ["the header with some jobs", cell("SUM(Tracker!B1:B3)"), F],
    ["an open range", cell("SUM(Tracker!B2:INDEX(A:A,2))"), F],
    [
      "a reference across tabs",
      cell("SUM(Tracker:Other!B2)"),
      "a formula across several tabs",
    ],
    [
      "a merge",
      { main: { after: `<mergeCells><mergeCell ref="A2:A3"/></mergeCells>` } },
      "cells merged across several jobs",
    ],
    [
      "an array formula over several rows",
      {
        main: withColumn((r) =>
          r === 2 ? { f: `<f t="array" ref="B2:B3">A2</f>` } : { v: 1 },
        ),
      },
      "a formula that fills several jobs",
    ],
    [
      "a name over some jobs",
      {
        book: {
          names: `<definedName name="n">Tracker!$A$2:$A$4</definedName>`,
        },
      },
      F,
    ],
    [
      "a rule on several cells of another tab that reads one job each",
      {
        other: {
          after: `<conditionalFormatting sqref="A1:A3"><cfRule type="expression" priority="1"><formula>Tracker!$A3=1</formula></cfRule></conditionalFormatting>`,
        },
      },
      F,
    ],
    [
      "a filter that starts among the jobs",
      { main: { after: `<autoFilter ref="A3:B4"/>` } },
      "a table that covers only some of the jobs",
    ],
  ])("%s", async (_, opts, what) => {
    expect(await refused(opts)).toBe(what);
    expect(await refused({ ...opts, order: [0, 1, 2, 3] })).toBe(what);
  });

  it("near misses are accepted", async () => {
    for (const f of [
      "SUM(Tracker!B:B)",
      "SUM(Tracker!B2:B100)",
      "Tracker!B1",
      "SUM(Tracker!B6:B9)",
      "SUM(Tracker:Other!B:B)",
      "SUM(Other!B2:B3)",
      `INDIRECT("Tracker!B2:B3")`,
    ])
      expect(await refused(cell(f))).toBe("accepted");
  });
});
