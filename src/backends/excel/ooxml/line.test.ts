import { describe, expect, it } from "vitest";
import {
  changed,
  DATA,
  formulas,
  refused,
  SIDE,
  sixRows,
  tail,
  type LineOpts,
  type Op,
} from "@@/test/fakes/excel/line-book";

/** The first cell of every row and the row it stands in. */
const column = (xml: string): string[] =>
  [...xml.matchAll(/<row r="(\d+)"[^>]*><c(?: r="A\d+")? t="s"><v>(\d+)/g)].map(
    (m) => `${m[1]}:${m[2]}`,
  );

describe("rows and cells", () => {
  it("delete: the rows below come up with their height and format", async () => {
    const get = await changed("delete", 3, {
      data: { rowAttrs: { 3: `ht="20"`, 4: `ht="33" s="2" customFormat="1"` } },
    });
    const xml = get(DATA);
    // a1, a2, a4, a5, a6: strings 0, 2, 6, 8, 10.
    expect(column(xml)).toEqual(["1:0", "2:2", "3:6", "4:8", "5:10"]);
    expect(xml).toContain(`<row r="3" ht="33" s="2" customFormat="1">`);
    expect(xml).not.toContain(`ht="20"`);
  });

  it("insert: a blank row, and everything from there goes down", async () => {
    const xml = (await changed("insert", 3, {}))(DATA);
    expect(column(xml)).toEqual(["1:0", "2:2", "4:4", "5:6", "6:8", "7:10"]);
    expect(xml).not.toContain(`r="A3"`);
  });

  it("the last row goes, and a row past the end changes no cell", async () => {
    expect(column((await changed("delete", 6, {}))(DATA))).toHaveLength(5);
    expect(column((await changed("delete", 9, {}))(DATA))).toHaveLength(6);
  });

  it("the tab can be any worksheet, with rows that carry no number", async () => {
    const xml = (await changed("delete", 2, { book: { noRefs: true } }))(DATA);
    expect(column(xml)).toEqual(["1:0", "2:4", "3:6", "4:8", "5:10"]);
  });

  it("refuses to push content off the sheet, and a row that is none", async () => {
    expect(await refused("insert", 0, {})).toContain("no row 0");
    expect(await refused("delete", 1.5, {})).toContain("no row 1.5");
    const bottom = {
      data: { rows: [], rowAttrs: {} },
    };
    expect(await refused("insert", 3, bottom)).toBe("accepted");
  });
});

const COLUMN = (f: (row: number) => string): LineOpts => ({
  data: {
    rows: sixRows().map(([a], i) => [a as string, { f: f(i + 1), v: 1 }]),
  },
});

describe("formulas", () => {
  const F = COLUMN((r) =>
    r === 1
      ? `A3+$A$4+SUM(A2:A5)+SUM(4:4)+SUM(B:B)+SUM(A4:A4)+"A4"+Side!A4`
      : "1",
  );

  it("delete: follows, shrinks, or says #REF!", async () => {
    expect(formulas((await changed("delete", 4, F))(DATA)).B1).toBe(
      "A3+#REF!+SUM(A2:A4)+SUM(#REF!)+SUM(B:B)+SUM(#REF!)+&quot;A4&quot;+Side!A4",
    );
  });

  it("insert: moves at the start of a range, grows inside it", async () => {
    expect(formulas((await changed("insert", 4, F))(DATA)).B1).toBe(
      "A3+$A$5+SUM(A2:A6)+SUM(5:5)+SUM(B:B)+SUM(A5:A5)+&quot;A4&quot;+Side!A4",
    );
    expect(formulas((await changed("insert", 2, F))(DATA)).B1).toContain(
      "SUM(A3:A6)",
    );
  });

  it("an OFFSET and an open range are only references", async () => {
    const get = await changed(
      "delete",
      2,
      COLUMN((r) =>
        r === 1 ? "SUM(OFFSET($A$3,1,0))+SUM(A2:INDEX(A:A,5))" : "1",
      ),
    );
    expect(formulas(get(DATA)).B1).toBe(
      "SUM(OFFSET($A$2,1,0))+SUM(#REF!:INDEX(A:A,5))",
    );
  });

  it("of other tabs, with and without $", async () => {
    const get = await changed("delete", 3, {
      side: {
        rows: [
          [
            {
              f: "Data!A3+Data!$A$5+'Data'!A1:A6+A3+SUM(Data:Side!A1)",
              v: 1,
            },
          ],
        ],
      },
    });
    expect(formulas(get(SIDE)).A1).toBe(
      "Data!#REF!+Data!$A$4+'Data'!A1:A5+A3+SUM(Data:Side!A1)",
    );
  });

  const shared: LineOpts = {
    data: {
      rows: sixRows().map(([a], i) => [
        a as string,
        i === 0
          ? "h"
          : {
              f:
                i === 1
                  ? `<f t="shared" ref="B2:B6" si="0">A1+A2+$A$6</f>`
                  : `<f t="shared" si="0"/>`,
              v: 1,
            },
      ]),
    },
  };

  it("shared formulas are written out, also when their first cell goes", async () => {
    expect(formulas((await changed("delete", 2, shared))(DATA))).toEqual({
      B2: "#REF!+A2+$A$5",
      B3: "A2+A3+$A$5",
      B4: "A3+A4+$A$5",
      B5: "A4+A5+$A$5",
    });
    expect(formulas((await changed("insert", 4, shared))(DATA))).toEqual({
      B2: "A1+A2+$A$7",
      B3: "A2+A3+$A$7",
      B5: "A3+A5+$A$7",
      B6: "A5+A6+$A$7",
      B7: "A6+A7+$A$7",
    });
  });

  const ARRAY = (ref: string, row: number): LineOpts => ({
    data: {
      rows: sixRows().map(([a], i) => [
        a as string,
        i + 1 === row ? { f: `<f t="array" ref="${ref}">A6</f>`, v: 1 } : "x",
      ]),
    },
  });

  it("an array formula moves or goes with its row, and is not cut", async () => {
    const xml = (await changed("delete", 2, ARRAY("B3:B4", 3)))(DATA);
    expect(xml).toContain(`<f t="array" ref="B2:B3">A5</f>`);
    expect((await changed("delete", 3, ARRAY("B3", 3)))(DATA)).not.toContain(
      "<f",
    );
    const what = "a formula that fills several rows";
    expect(await refused("delete", 3, ARRAY("B3:B4", 3))).toBe(what);
    expect(await refused("delete", 4, ARRAY("B3:B4", 3))).toBe(what);
    expect(await refused("insert", 4, ARRAY("B3:B4", 3))).toBe(what);
    expect(await refused("insert", 3, ARRAY("B3:B4", 3))).toBe("accepted");
    expect(await refused("insert", 5, ARRAY("B3:B4", 3))).toBe("accepted");
  });

  it("a data table moves with its inputs, and keeps them", async () => {
    const table: LineOpts = {
      data: {
        rows: sixRows().map(([a], i) => [
          a as string,
          i === 3
            ? { f: `<f t="dataTable" ref="B4" r1="A5"/>`, v: 1 }
            : ("x" as const),
        ]),
      },
    };
    expect((await changed("delete", 1, table))(DATA)).toContain(
      `<f t="dataTable" ref="B3" r1="A4"/>`,
    );
    expect(await refused("delete", 5, table)).toBe(
      "a formula that fills several rows",
    );
  });

  it("a reference across tabs that includes the tab is refused when it would change", async () => {
    const book = (f: string): LineOpts => ({
      side: { rows: [[{ f, v: 1 }]] },
    });
    expect(await refused("delete", 2, book("SUM(Data:Side!A2)"))).toBe(
      "a formula across several tabs",
    );
    expect(await refused("insert", 2, book("SUM(Data:Side!A3)"))).toBe(
      "a formula across several tabs",
    );
    expect(await refused("delete", 3, book("SUM(Data:Side!A2)"))).toBe(
      "accepted",
    );
  });

  it("names follow; a row without $ is an offset and stays", async () => {
    const names = `<definedName name="a">Data!$A$3</definedName><definedName name="b">Data!$A$2:$A$5,Data!$A$6</definedName><definedName name="c">Data!$B1048576</definedName><definedName name="d">Data!$A$5:$A5</definedName><definedName name="e">Side!$A$3</definedName><definedName name="f">Data!$A2:$A$3</definedName>`;
    const xml = (await changed("delete", 3, { book: { names } }))(
      "xl/workbook.xml",
    );
    expect(
      [...xml.matchAll(/<definedName[^>]*>([^<]+)/g)].map((m) => m[1]),
    ).toEqual([
      "Data!#REF!",
      "Data!$A$2:$A$4,Data!$A$5",
      "Data!$B1048576",
      "Data!$A$4:$A5",
      "Side!$A$3",
      "Data!$A2:$A$2",
    ]);
  });
});

describe("the hidden names of the filter and the printed area", () => {
  const book: LineOpts = {
    data: { after: `<autoFilter ref="A2:B6"/>` },
    book: {
      names: `<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Data!$A$2:$B$6</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">Data!$A$1:$B$6</definedName>`,
    },
  };
  const names = async (row: number): Promise<string[]> =>
    [
      ...(await changed("delete", row, book))("xl/workbook.xml").matchAll(
        /<definedName[^>]*>([^<]+)/g,
      ),
    ].map((m) => m[1] as string);

  it("shrink, and the filter's goes with its header", async () => {
    expect(await names(4)).toEqual(["Data!$A$2:$B$5", "Data!$A$1:$B$5"]);
    expect(await names(2)).toEqual(["Data!$A$1:$B$5"]);
  });
});

describe("the blocks of the tab", () => {
  const AFTER = async (op: Op, row: number, after: string): Promise<string> =>
    tail((await changed(op, row, { data: { after } }))(DATA));

  const merges = (...refs: string[]): string =>
    `<mergeCells count="${refs.length}">${refs.map((r) => `<mergeCell ref="${r}"/>`).join("")}</mergeCells>`;

  it.each<[string, Op, number, string, string]>([
    [
      "a merge over the row goes, one that includes it shrinks, to nothing if one cell is left",
      "delete",
      3,
      merges("A3:B3", "C2:D4", "E3:E4", "F5:G5"),
      merges("C2:D3", "F4:G4"),
    ],
    ["the last merge goes with its list", "delete", 3, merges("A3:B3"), ""],
    [
      "a merge grows around an inserted row, and moves from its start",
      "insert",
      3,
      merges("A3:B3", "C2:D4", "E3:E4"),
      merges("A4:B4", "C2:D5", "E4:E5"),
    ],
    [
      "links",
      "delete",
      3,
      `<hyperlinks><hyperlink ref="A3" location="Side!A1"/><hyperlink ref="B2:B4" location="Data!A3"/><hyperlink ref="A5" location="Data!A6"/></hyperlinks>`,
      `<hyperlinks><hyperlink ref="B2:B3" location="Data!#REF!"/><hyperlink ref="A4" location="Data!A5"/></hyperlinks>`,
    ],
    [
      "a link grows",
      "insert",
      3,
      `<hyperlinks><hyperlink ref="B2:B4" location="Data!A3"/></hyperlinks>`,
      `<hyperlinks><hyperlink ref="B2:B5" location="Data!A4"/></hyperlinks>`,
    ],
    [
      "a filter with its sort",
      "delete",
      2,
      `<autoFilter ref="A1:B6"><sortState ref="A2:B6"><sortCondition ref="B2:B6"/></sortState></autoFilter>`,
      `<autoFilter ref="A1:B5"><sortState ref="A2:B5"><sortCondition ref="B2:B5"/></sortState></autoFilter>`,
    ],
    [
      "a filter goes with its header",
      "delete",
      1,
      `<autoFilter ref="A1:B6"><sortState ref="A2:B6"><sortCondition ref="B2:B6"/></sortState></autoFilter>`,
      "",
    ],
    [
      "a sort goes with its only row",
      "delete",
      2,
      `<sortState ref="A2:B2"><sortCondition ref="B2"/></sortState>`,
      "",
    ],
    [
      "watched cells, ignored errors and protected ranges",
      "delete",
      3,
      `<protectedRanges><protectedRange name="r" sqref="A3"/><protectedRange name="s" sqref="A3 B2:B4"/></protectedRanges><cellWatches><cellWatch r="A3"/><cellWatch r="A5"/></cellWatches><ignoredErrors><ignoredError sqref="A3:C3" numberStoredAsText="1"/></ignoredErrors>`,
      `<protectedRanges><protectedRange name="s" sqref="B2:B3"/></protectedRanges><cellWatches><cellWatch r="A4"/></cellWatches>`,
    ],
    [
      "page breaks",
      "delete",
      3,
      `<rowBreaks count="2" manualBreakCount="2"><brk id="2" man="1"/><brk id="5" man="1"/></rowBreaks>`,
      `<rowBreaks count="2" manualBreakCount="2"><brk id="2" man="1"/><brk id="4" man="1"/></rowBreaks>`,
    ],
    [
      "of two page breaks that meet, the one made by hand",
      "delete",
      3,
      `<rowBreaks count="2" manualBreakCount="1"><brk id="2"/><brk id="3" man="1"/></rowBreaks>`,
      `<rowBreaks count="1" manualBreakCount="1"><brk id="2" man="1"/></rowBreaks>`,
    ],
  ])("%s", async (_, op, row, before, after) => {
    expect(await AFTER(op, row, before)).toBe(after);
  });

  it("the dimension, the frozen rows and the selection", async () => {
    const view = (split: number, top: string, at: string): string =>
      `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${split}" topLeftCell="${top}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="${at}" sqref="${at}"/></sheetView></sheetViews>`;
    const run = async (op: Op, row: number): Promise<string> => {
      const get = await changed(op, row, {
        data: {
          before: `<dimension ref="A1:B6"/>${view(2, "A3", "A4")}`,
        },
      });
      return get(DATA).slice(
        get(DATA).indexOf("<dimension"),
        get(DATA).indexOf("<sheetData>"),
      );
    };
    expect(await run("delete", 1)).toBe(
      `<dimension ref="A1:B5"/>${view(1, "A2", "A3")}`,
    );
    expect(await run("insert", 2)).toBe(
      `<dimension ref="A1:B7"/>${view(3, "A4", "A5")}`,
    );
    // Below the split: the frozen rows stay, the selected place too.
    expect(await run("delete", 4)).toBe(
      `<dimension ref="A1:B5"/>${view(2, "A3", "A4")}`,
    );
    expect(await run("insert", 3)).toBe(
      `<dimension ref="A1:B7"/>${view(2, "A3", "A5")}`,
    );
  });

  it("the only frozen row takes the split along", async () => {
    const views = (inner: string): LineOpts => ({
      data: {
        before: `<sheetViews><sheetView workbookViewId="0">${inner}</sheetView></sheetViews>`,
      },
    });
    const one = await changed(
      "delete",
      1,
      views(
        `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>`,
      ),
    );
    expect(one(DATA)).toContain(
      `<sheetView workbookViewId="0"><selection activeCell="A1" sqref="A1"/></sheetView>`,
    );
    const both = await changed(
      "delete",
      1,
      views(
        `<pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/><selection pane="topRight"/><selection pane="bottomLeft"/><selection pane="bottomRight" activeCell="B2" sqref="B2"/>`,
      ),
    );
    expect(both(DATA)).toContain(
      `<pane xSplit="1" topLeftCell="B1" activePane="topRight" state="frozen"/><selection/><selection pane="topRight" activeCell="B1" sqref="B1"/></sheetView>`,
    );
  });

  it("sparklines", async () => {
    const line = (f: string, at: string): string =>
      `<x14:sparkline>${f && `<xm:f>${f}</xm:f>`}<xm:sqref>${at}</xm:sqref></x14:sparkline>`;
    const ext = (...lines: string[]): string =>
      `<extLst><ext uri="u"><x14:sparklineGroups><x14:sparklineGroup><x14:sparklines>${lines.join("")}</x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>`;
    expect(
      await AFTER(
        "delete",
        3,
        ext(
          line("Data!A2:A5", "C3"),
          line("Data!A3:B3", "C5"),
          line("Data!A5:B5", "C6"),
        ),
      ),
    ).toBe(ext(line("", "C4"), line("Data!A4:B4", "C5")));
    expect(await AFTER("delete", 3, ext(line("Data!A1", "C3")))).toBe("");
  });
});

const TABLE_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml";
const part = (path: string, data: string, type = "application/xml") => ({
  path,
  data,
  type,
});

describe("the parts beside the tab", () => {
  const table = (ref: string, attrs = "", column = ""): LineOpts => ({
    data: {
      after: `<tableParts count="1"><tablePart r:id="rId1"/></tableParts>`,
      rels: [{ id: "rId1", kind: "table", target: "../tables/table1.xml" }],
    },
    book: {
      parts: [
        part(
          "xl/tables/table1.xml",
          `<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="T" displayName="T" ref="${ref}" ${attrs}><autoFilter ref="${ref}"/><tableColumns count="2"><tableColumn id="1" name="a1"/><tableColumn id="2" name="b1">${column}</tableColumn></tableColumns></table>`,
          TABLE_TYPE,
        ),
      ],
    },
  });
  const TABLE = "xl/tables/table1.xml";
  const refs = (xml: string): string[] =>
    [...xml.matchAll(/ ref="([^"]+)"/g)].map((m) => m[1] as string);

  it("a table shrinks, grows and moves", async () => {
    const t = table("A2:B5");
    expect(refs((await changed("delete", 3, t))(TABLE))).toEqual([
      "A2:B4",
      "A2:B4",
    ]);
    expect(refs((await changed("delete", 1, t))(TABLE))).toEqual([
      "A1:B4",
      "A1:B4",
    ]);
    expect(refs((await changed("insert", 3, t))(TABLE))[0]).toBe("A2:B6");
    expect(refs((await changed("insert", 2, t))(TABLE))[0]).toBe("A3:B6");
  });

  it("a table keeps its header and a row of data", async () => {
    expect(await refused("delete", 2, table("A2:B5"))).toBe(
      "a table's header row",
    );
    expect(await refused("delete", 3, table("A2:B3"))).toBe(
      "a table with no other row",
    );
    const totals = table("A2:B5", `totalsRowCount="1"`);
    expect(await refused("delete", 5, totals)).toBe(
      "a table with a totals row",
    );
    expect(await refused("delete", 3, totals)).toBe("accepted");
  });

  it("a column's formula reads as its rows do", async () => {
    const t = table(
      "A3:B6",
      "",
      `<calculatedColumnFormula>A4*$B$2+$A$1</calculatedColumnFormula>`,
    );
    expect((await changed("delete", 1, t))(TABLE)).toContain("A3*$B$1+#REF!");
    // The first row of data goes: the next one now reads as the formula says.
    expect((await changed("delete", 4, t))(TABLE)).toContain("A4*$B$2+$A$1");
  });

  const chart = (...f: string[]): LineOpts => ({
    book: {
      parts: [
        part(
          "xl/charts/chart1.xml",
          `<c:chartSpace xmlns:c="c">${f.map((x) => `<c:f>${x}</c:f>`).join("")}</c:chartSpace>`,
        ),
      ],
    },
  });

  it("a chart", async () => {
    const xml = (
      await changed(
        "delete",
        3,
        chart("Data!$B$2:$B$5", "(Data!$B$3,Data!$B$4)", "Data!$B$3:$B$3"),
      )
    )("xl/charts/chart1.xml");
    expect([...xml.matchAll(/<c:f>([^<]+)/g)].map((m) => m[1])).toEqual([
      "Data!$B$2:$B$4",
      "(Data!#REF!,Data!$B$3)",
      "Data!#REF!",
    ]);
  });

  const pivot = (location: string, source: string): LineOpts => ({
    data: {
      rels: [
        { id: "rId1", kind: "pivotTable", target: "../pivotTables/p.xml" },
      ],
    },
    book: {
      parts: [
        part(
          "xl/pivotTables/p.xml",
          `<pivotTableDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><location ref="${location}"/></pivotTableDefinition>`,
        ),
        {
          ...part(
            "xl/pivotCache/c.xml",
            `<pivotCacheDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cacheSource type="worksheet"><worksheetSource ref="${source}" sheet="Data"/></cacheSource></pivotCacheDefinition>`,
          ),
          kind: "pivotCacheDefinition",
        },
      ],
    },
  });

  it("a pivot table moves as a whole and its source follows", async () => {
    const get = await changed("delete", 2, pivot("C4:D6", "A1:B6"));
    expect(get("xl/pivotTables/p.xml")).toContain(`ref="C3:D5"`);
    expect(get("xl/pivotCache/c.xml")).toContain(`ref="A1:B5"`);
    expect(
      (await changed("insert", 4, pivot("C4:D6", "A1:B6")))(
        "xl/pivotTables/p.xml",
      ),
    ).toContain(`ref="C5:D7"`);
    const what = "a pivot table that the row runs through";
    expect(await refused("delete", 5, pivot("C4:D6", "A1:B3"))).toBe(what);
    expect(await refused("insert", 5, pivot("C4:D6", "A1:B3"))).toBe(what);
    expect(await refused("delete", 1, pivot("C4:D6", "A1:B6"))).toBe(what);
  });

  const NOTES: LineOpts = {
    data: {
      after: `<legacyDrawing r:id="rId1"/>`,
      rels: [
        { id: "rId1", kind: "vmlDrawing", target: "../drawings/v1.vml" },
        { id: "rId2", kind: "comments", target: "../comments1.xml" },
        { id: "rId3", kind: "threadedComment", target: "../threaded1.xml" },
      ],
    },
    book: {
      parts: [
        part(
          "xl/comments1.xml",
          `<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>me</author></authors><commentList><comment ref="B3" authorId="0"><text><t>three</t></text></comment><comment ref="A5" authorId="0"><text><t>five</t></text></comment></commentList></comments>`,
        ),
        part(
          "xl/threaded1.xml",
          `<ThreadedComments xmlns="t"><threadedComment ref="B3" id="{1}"><text>t</text></threadedComment><threadedComment ref="B3" id="{2}" parentId="{1}"><text>reply</text></threadedComment><threadedComment ref="B4" id="{3}"><text>u</text></threadedComment></ThreadedComments>`,
        ),
        {
          path: "xl/drawings/v1.vml",
          data: `<xml xmlns:v="v" xmlns:x="x"><v:shapetype id="t"/><v:shape id="s3"><x:ClientData ObjectType="Note"><x:Anchor>2, 15, 2, 2, 4, 15, 6, 4</x:Anchor><x:Row>2</x:Row></x:ClientData></v:shape><v:shape id="s5"><x:ClientData ObjectType="Note"><x:Anchor>2, 15, 4, 2, 4, 15, 8, 4</x:Anchor><x:Row>4</x:Row></x:ClientData></v:shape></xml>`,
        },
      ],
    },
  };

  it("notes, threads and their shapes go with their row, the others move", async () => {
    const get = await changed("delete", 3, NOTES);
    expect(get("xl/comments1.xml")).not.toContain("three");
    expect(get("xl/comments1.xml")).toContain(`ref="A4"`);
    const threads = get("xl/threaded1.xml");
    expect(refs(threads)).toEqual(["B3"]);
    expect(threads).toContain(`id="{3}"`);
    const vml = get("xl/drawings/v1.vml");
    expect(vml).not.toContain(`id="s3"`);
    expect(vml).toContain(`<v:shapetype id="t"/><v:shape id="s5">`);
    expect(vml).toContain("<x:Row>3</x:Row>");
  });

  it("notes move down for an inserted row", async () => {
    const get = await changed("insert", 3, NOTES);
    expect(refs(get("xl/comments1.xml"))).toEqual(["B4", "A6"]);
    expect(get("xl/drawings/v1.vml")).toContain("<x:Row>3</x:Row>");
    expect(get("xl/drawings/v1.vml")).toContain("<x:Row>5</x:Row>");
  });
});

describe("what nobody here rewrites is refused when it points at a row that moves", () => {
  const UNKNOWN = "content that points at this tab in a way it doesn't know";
  const CONTROL = "a scenario or form control tied to a row";
  const other = (formula: string): LineOpts => ({
    book: {
      parts: [part("xl/unknown.xml", `<thing><ref>${formula}</ref></thing>`)],
    },
  });
  it.each<[string, LineOpts, LineOpts, string]>([
    ["an unknown part", other("Data!A4"), other("Data!A2"), UNKNOWN],
    [
      "an unknown extension",
      {
        data: {
          after: `<extLst><ext uri="u"><x14:slicers ref="A4"/></ext></extLst>`,
        },
      },
      {
        data: {
          after: `<extLst><ext uri="u"><x14:slicers ref="A2"/></ext></extLst>`,
        },
      },
      UNKNOWN,
    ],
    [
      "a scenario",
      {
        data: {
          after: `<scenarios><scenario name="s"><inputCells r="A4" val="1"/></scenario></scenarios>`,
        },
      },
      {
        data: {
          after: `<scenarios><scenario name="s"><inputCells r="A2" val="1"/></scenario></scenarios>`,
        },
      },
      CONTROL,
    ],
    [
      "a signature",
      { book: { parts: [part("_xmlsignatures/sig1.xml", "<s/>")] } },
      {},
      "a digital signature",
    ],
  ])("%s", async (_, at, above, what) => {
    expect(await refused("delete", 3, at)).toBe(what);
    expect(await refused("insert", 3, at)).toBe(what);
    expect(await refused("delete", 3, above)).toBe("accepted");
  });
});
