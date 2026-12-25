import { describe, expect, it, vi } from "vitest";
import { rawBook, type RawBook, type RawSheet } from "@@/test/helpers/workbook";
import { RowMap } from "./row-map";
import { moveReferences, moveRows } from "./row-moves";
import { Workbook } from "./workbook";

const DRAWING = "application/vnd.openxmlformats-officedocument.drawing";
const ML = "application/vnd.openxmlformats-officedocument.spreadsheetml.";

/** Jobs a, b and c in rows 2 to 4; saved as c, a, b (rows 4, 2, 3) with a new job on top when `add`. */
async function moved(
  main: Omit<RawSheet, "name">,
  rest: Partial<RawBook> = {},
  { add = false, shift = 0 as 0 | 1 } = {},
) {
  const { sheets = [], ...other } = rest;
  const rows = main.rows ?? [["Title"], ["a"], ["b"], ["c"]];
  const book = await Workbook.open(
    rawBook({ sheets: [{ name: "Jobs", ...main, rows }, ...sheets], ...other }),
  );
  const [tab] = book.tabs();
  if (!tab) throw new Error("no tab");
  const order = add ? (["new", 4, 2, 3] as const) : [4, 2, 3];
  moveRows(book, book.sheet(tab), new RowMap(4, order, shift));
  const saved = await Workbook.open(await book.save());
  return {
    book: saved,
    sheet: (i: number) => saved.pkg.text(`/xl/worksheets/sheet${i}.xml`) ?? "",
    part: (name: string) => saved.pkg.text(name) ?? "",
  };
}
const formulas = (xml: string) =>
  [...xml.matchAll(/<f>([^<]*)<\/f>/g)].map((m) => m[1]);

describe("row-moves cells", () => {
  it("moves rows with their formats and formulas, and leaves those below", async () => {
    const { sheet } = await moved({
      rows: [
        ["T"],
        ["a", "=A2&B4"],
        ["b", "=ROW()"],
        ["c"],
        ["Total", "=COUNTA(A2:A4)"],
      ],
    });
    const rows = [...sheet(1).matchAll(/<row r="(\d)">.*?<\/row>/g)].map(
      (m) => [m[1], /<t[^>]*>(.*?)<\/t>/.exec(m[0])?.[1]],
    );
    expect(rows).toEqual([
      ["1", "T"],
      ["2", "c"],
      ["3", "a"],
      ["4", "b"],
      ["5", "Total"],
    ]);
    expect(formulas(sheet(1))).toEqual(["A3&amp;B2", "ROW()", "COUNTA(A2:A4)"]);
  });

  it("grows a total over all jobs when one is added", async () => {
    const { sheet } = await moved(
      { rows: [["T"], ["a"], ["b"], ["c"], ["=COUNTA(A2:A4)", "=A5"]] },
      {},
      { add: true, shift: 1 },
    );
    expect(formulas(sheet(1))).toEqual(["COUNTA(A2:A5)", "A6"]);
  });

  it("rewrites formulas of other tabs and leaves a tab without any alone", async () => {
    const { sheet } = await moved(
      {},
      {
        sheets: [
          {
            name: "Stats",
            rows: [["=Jobs!A4", "=COUNTA(jobs!$A$2:$A$4)", "=A4"]],
          },
          { name: "Notes", rows: [["=A4"]] },
        ],
      },
    );
    expect(formulas(sheet(2))).toEqual([
      "Jobs!A2",
      "COUNTA(jobs!$A$2:$A$4)",
      "A4",
    ]);
    expect(formulas(sheet(3))).toEqual(["A4"]);
  });

  it("splits shared formulas of the jobs", async () => {
    const { sheet } = await moved({
      data: '<row r="1"/><row r="2"><c r="A2"><f t="shared" ref="A2:A4" si="0">B2*2</f></c></row><row r="3"><c r="A3"><f t="shared" si="0"/></c></row><row r="4"><c r="A4"><f t="shared" si="0"/></c></row>',
    });
    expect(formulas(sheet(1))).toEqual(["B2*2", "B3*2", "B4*2"]);
  });

  it("moves a one-row array formula", async () => {
    const { sheet } = await moved({
      data: '<row r="4"><c r="A4"><f t="array" ref="A4:B4">C4:D4*2</f></c><c r="B4"><v>1</v></c></row>',
    });
    expect(sheet(1)).toContain('<f t="array" ref="A2:B2">C2:D2*2</f>');
  });
});

describe("row-moves ranges the formula works out", () => {
  it("leaves the start of a dynamic range at the first job", async () => {
    const names = [
      "OFFSET(Jobs!$A$2,0,0,COUNTA(Jobs!$A:$A)-1,1)",
      "Jobs!$A$2:INDEX(Jobs!$A:$A,COUNTA(Jobs!$A:$A))",
      "ROW(Jobs!$A$2)",
      "SUM(Jobs!$A$2 : Jobs!$A$4)",
    ];
    const { part } = await moved(
      {},
      {
        names: names
          .map((n, i) => `<definedName name="N${i}">${n}</definedName>`)
          .join(""),
      },
      { add: true },
    );
    const saved = [
      ...part("/xl/workbook.xml").matchAll(/<definedName [^>]*>([^<]*)</g),
    ].map((m) => m[1]);
    expect(saved).toEqual([...names.slice(0, 3), "SUM(Jobs!$A$2 : Jobs!$A$5)"]);
  });

  it("lets a job's own cell follow the job, whatever it is used for", async () => {
    const { sheet } = await moved({
      rows: [["T"], ["a", "=OFFSET(A2,0,2)+ROW()-ROW($A$2)"], ["b"], ["c"]],
    });
    expect(formulas(sheet(1))).toEqual(["OFFSET(A3,0,2)+ROW()-ROW($A$2)"]);
  });

  it("keeps an array formula beside the empty job rows starting at its own cell", async () => {
    const book = await Workbook.open(
      rawBook({
        sheets: [
          {
            name: "Jobs",
            data: '<row r="1"/><row r="2"><c r="H2"><f t="array" ref="H2:H4">A2:A4</f><v>1</v></c></row>',
          },
        ],
      }),
    );
    const [tab] = book.tabs();
    if (!tab) throw new Error("no tab");
    moveRows(book, book.sheet(tab), new RowMap(1, ["new"], 1));
    const saved = await Workbook.open(await book.save());
    expect(saved.pkg.text("/xl/worksheets/sheet1.xml")).toContain(
      '<c r="H3"><f t="array" ref="H3:H5">',
    );
  });

  it("grows a range over the only job", async () => {
    const book = await Workbook.open(
      rawBook({
        names:
          '<definedName name="jobs">Jobs!$A$2:$F$2</definedName><definedName name="one">Jobs!$A$2</definedName>',
        parts: {
          "xl/tables/table1.xml": [
            '<table ref="A1:B2"><tableColumns><tableColumn><calculatedColumnFormula>SUM(Jobs!$A$2:$F$2)</calculatedColumnFormula></tableColumn></tableColumns></table>',
            `${ML}table+xml`,
          ],
        },
        sheets: [
          { name: "Jobs", rows: [["T"], ["a", "=SUM(C2:D2)"]] },
          {
            name: "Stats",
            rows: [
              [
                "=COUNTA(Jobs!$A$2:$A$2)",
                "=Jobs!A2",
                "=SUM(Jobs!C2:D2)",
                "=VLOOKUP(1,Jobs!$A$2:$F$2,3)",
              ],
            ],
            after:
              '<conditionalFormatting sqref="A1:A9"><cfRule type="expression" priority="1"><formula>COUNTIF(Jobs!$A$2:$F$2,$A1)</formula></cfRule></conditionalFormatting>',
            rels: [["table", "/xl/tables/table1.xml"]],
          },
        ],
      }),
    );
    const [tab] = book.tabs();
    if (!tab) throw new Error("no tab");
    moveRows(book, book.sheet(tab), new RowMap(2, ["new", 2]));
    const saved = await Workbook.open(await book.save());
    expect(formulas(saved.pkg.text("/xl/worksheets/sheet2.xml") ?? "")).toEqual(
      [
        "COUNTA(Jobs!$A$2:$A$3)",
        "Jobs!A3",
        "SUM(Jobs!C3:D3)",
        "VLOOKUP(1,Jobs!$A$2:$F$3,3)",
      ],
    );
    expect(saved.pkg.text("/xl/worksheets/sheet2.xml")).toContain(
      "COUNTIF(Jobs!$A$2:$F$3,$A1)",
    );
    expect(saved.pkg.text("/xl/tables/table1.xml")).toContain(
      "SUM(Jobs!$A$2:$F$3)",
    );
    const names = saved.pkg.text("/xl/workbook.xml") ?? "";
    expect(names).toContain("Jobs!$A$2:$F$3<");
    expect(names).toContain("Jobs!$A$3<");
    expect(formulas(saved.pkg.text("/xl/worksheets/sheet1.xml") ?? "")).toEqual(
      ["SUM(C3:D3)"],
    );
  });
});

describe("row-moves rules", () => {
  it("splits a rule over some jobs, reading its formula from the new first cell", async () => {
    const { sheet } = await moved({
      after:
        '<conditionalFormatting sqref="A3:A4"><cfRule type="expression" priority="1"><formula>AND($A3="x",$B$4=1)</formula></cfRule></conditionalFormatting>' +
        '<conditionalFormatting sqref="A1:B1048576"><cfRule type="expression" priority="2"><formula>$A1="y"</formula></cfRule></conditionalFormatting>',
    });
    expect(sheet(1)).toContain('sqref="A2 A4"');
    expect(sheet(1)).toContain('AND($A2="x",$B$2=1)');
    expect(sheet(1)).toContain(
      'sqref="A1:B1048576"><cfRule type="expression" priority="2"><formula>$A1="y"',
    );
  });

  it("moves dropdowns, their newer form and protected ranges", async () => {
    const { sheet } = await moved({
      after:
        '<protectedRanges><protectedRange sqref="B4" name="p"/></protectedRanges><dataValidations count="1"><dataValidation type="list" sqref="C2:C3"><formula1>$F$1:$F$9</formula1></dataValidation></dataValidations>' +
        '<extLst><ext xmlns:x14="urn:x14" xmlns:xm="urn:xm"><x14:dataValidations><x14:dataValidation type="list"><x14:formula1><xm:f>Jobs!$A$4</xm:f></x14:formula1><xm:sqref>D4</xm:sqref></x14:dataValidation></x14:dataValidations></ext>' +
        '<ext><x14:sparklineGroups xmlns:x14="urn:x14" xmlns:xm="urn:xm"><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>Jobs!B3:F3</xm:f><xm:sqref>G3</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>',
    });
    expect(sheet(1)).toContain('<protectedRange sqref="B2"');
    expect(sheet(1)).toContain('sqref="C3:C4"');
    expect(sheet(1)).toContain("<xm:f>Jobs!$A$2</xm:f>");
    expect(sheet(1)).toContain("<xm:sqref>D2</xm:sqref>");
    expect(sheet(1)).toContain(
      "<xm:f>Jobs!B4:F4</xm:f><xm:sqref>G4</xm:sqref>",
    );
  });
});

describe("row-moves links and notes", () => {
  it("moves links on the jobs and links to them", async () => {
    const { sheet } = await moved(
      {
        after:
          '<hyperlinks><hyperlink ref="A3:A4" r:id="rId1"/><hyperlink ref="B2" location="Jobs!A4"/></hyperlinks>',
      },
      {
        sheets: [
          {
            name: "S",
            after:
              '<hyperlinks><hyperlink ref="A4" location="Jobs!A3"/></hyperlinks>',
          },
        ],
      },
    );
    expect(sheet(1)).toContain(
      '<hyperlink ref="A2" r:id="rId1"/><hyperlink ref="A4" r:id="rId1"/><hyperlink ref="B3" location="Jobs!A2"/>',
    );
    expect(sheet(2)).toContain('<hyperlink ref="A4" location="Jobs!A4"/>');
  });

  it("moves a link whose address is a place in the file", async () => {
    const { book, sheet } = await moved({
      after:
        '<hyperlinks><hyperlink ref="B1" r:id="rId1"/><hyperlink ref="C1" r:id="rId2"/></hyperlinks>',
      rels: [
        ["hyperlink", '#Jobs!A4" TargetMode="External'],
        ["hyperlink", 'https://example.com/#a4" TargetMode="External'],
      ],
    });
    const targets = book.pkg.rels("/xl/worksheets/sheet1.xml");
    const of = (cell: string) => {
      const id = new RegExp(`ref="${cell}" r:id="([^"]+)"`).exec(sheet(1))?.[1];
      return targets.find((r) => r.id === id)?.target;
    };
    expect(of("B1")).toBe("#Jobs!A2");
    // The same relationship as before, still external, and none left over.
    expect(targets).toHaveLength(2);
    expect(targets.every((r) => r.external)).toBe(true);
    expect(of("C1")).toBe("https://example.com/#a4");
  });

  it("reads a tab's relationships once, however many links it has", async () => {
    const links = Array.from({ length: 60 }, (_, i) => i);
    const book = await Workbook.open(
      rawBook({
        sheets: [
          {
            name: "Jobs",
            rows: [["T"], ["a"]],
            after: `<hyperlinks>${links.map((i) => `<hyperlink ref="B${i + 2}" r:id="rId${i + 1}"/>`).join("")}</hyperlinks>`,
            rels: links.map((i) => ["hyperlink", `https://example.com/${i}`]),
          },
        ],
      }),
    );
    const [tab] = book.tabs();
    if (!tab) throw new Error("no tab");
    const main = book.sheet(tab);
    const reads = [vi.spyOn(book.pkg, "rels"), vi.spyOn(book.pkg, "retarget")];
    moveReferences(book, main, new RowMap(2), () => {});
    const ofJobs = reads.flatMap((r) =>
      r.mock.calls.filter(([part]) => part === main.part),
    );
    expect(ofJobs.length).toBeLessThan(5);
  });

  it.each(["x", "ns1"])(
    "moves notes, threaded comments and their boxes (%s:)",
    async (x) => {
      const note = (row: number) =>
        `<v:shape><${x}:ClientData ObjectType="Note"><${x}:Anchor>1, 15, ${row}, 2, 3, 15, ${row + 4}, 4</${x}:Anchor><${x}:Row>${row}</${x}:Row><${x}:Column>0</${x}:Column></${x}:ClientData></v:shape>`;
      const { part } = await moved(
        {
          rels: [
            ["comments", "/xl/comments1.xml"],
            ["vmlDrawing", "/xl/drawings/vml1.vml"],
            ["threadedComment", "/xl/threadedComments/t1.xml"],
          ],
        },
        {
          parts: {
            "xl/comments1.xml": [
              '<comments><commentList><comment ref="A4"/><comment ref="A1"/></commentList></comments>',
              `${ML}comments+xml`,
            ],
            "xl/drawings/vml1.vml": [
              `<xml>${note(3)}<br>${note(0)}</xml>`,
              "application/vnd.openxmlformats-officedocument.vmlDrawing",
            ],
            "xl/threadedComments/t1.xml": [
              '<ThreadedComments><threadedComment ref="A2" id="1"/></ThreadedComments>',
              "application/vnd.ms-excel.threadedcomments+xml",
            ],
          },
        },
      );
      expect(part("/xl/comments1.xml")).toContain(
        '<comment ref="A2"/><comment ref="A1"/>',
      );
      expect(part("/xl/threadedComments/t1.xml")).toContain('ref="A3"');
      expect(part("/xl/drawings/vml1.vml")).toBe(
        `<xml>${note(1)}<br>${note(0)}</xml>`,
      );
    },
  );
});

describe("row-moves names, charts, pivots and tables", () => {
  it("moves named cells and grows ranges over every job", async () => {
    const { part } = await moved(
      {},
      {
        names:
          '<definedName name="Best">Jobs!$A$4</definedName><definedName name="All">Jobs!$A$2:$A$4</definedName><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Jobs!$A$1:$C$4</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">Jobs!$A$1:$C$3</definedName><definedName name="Rel">Jobs!A4</definedName>',
      },
      { add: true },
    );
    const names = [
      ...part("/xl/workbook.xml").matchAll(/<definedName [^>]*>([^<]*)</g),
    ].map((m) => m[1]);
    expect(names).toEqual([
      "Jobs!$A$3",
      "Jobs!$A$2:$A$5",
      "Jobs!$A$1:$C$5",
      "Jobs!$A$1:$C$3",
      "Jobs!A4",
    ]);
  });

  it("moves what charts and linked shapes show", async () => {
    const { part } = await moved(
      {},
      {
        parts: {
          "xl/charts/chart1.xml": [
            "<c:chartSpace xmlns:c='urn:c'><c:tx><c:strRef><c:f>Jobs!$A$4</c:f></c:strRef></c:tx><c:val><c:f>Jobs!$B$2:$B$4</c:f></c:val></c:chartSpace>",
            `${DRAWING}ml.chart+xml`,
          ],
          "xl/drawings/drawing1.xml": [
            "<xdr:wsDr xmlns:xdr='urn:x'><xdr:sp textlink='Jobs!$A$3'/><xdr:from><xdr:row>3</xdr:row></xdr:from></xdr:wsDr>",
            `${DRAWING}+xml`,
          ],
        },
      },
      { add: true },
    );
    expect(part("/xl/charts/chart1.xml")).toContain("<c:f>Jobs!$A$3</c:f>");
    expect(part("/xl/charts/chart1.xml")).toContain("Jobs!$B$2:$B$5");
    expect(part("/xl/drawings/drawing1.xml")).toContain("Jobs!$A$5");
    expect(part("/xl/drawings/drawing1.xml")).toContain("<xdr:row>3</xdr:row>");
  });

  it("grows a pivot table's source, the jobs' table and the filter", async () => {
    const { part, sheet } = await moved(
      {
        after:
          '<autoFilter ref="A1:C4"/><sortState ref="A2:C4"/><tableParts><tablePart r:id="rId1"/></tableParts>',
        rels: [["table", "/xl/tables/table1.xml"]],
      },
      {
        parts: {
          "xl/pivotCache/d1.xml": [
            '<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource ref="A1:C4" sheet="Jobs"/></cacheSource></pivotCacheDefinition>',
            `${ML}pivotCacheDefinition+xml`,
          ],
          "xl/tables/table1.xml": [
            '<table ref="A1:C4"><autoFilter ref="A1:C4"/><sortState ref="A2:C4"/></table>',
            `${ML}table+xml`,
          ],
        },
      },
      { add: true },
    );
    expect(part("/xl/pivotCache/d1.xml")).toContain('ref="A1:C5"');
    expect(part("/xl/tables/table1.xml")).toBe(
      '<table ref="A1:C5"><autoFilter ref="A1:C5"/></table>',
    );
    expect(sheet(1)).toContain('<autoFilter ref="A1:C5"/><tableParts>');
  });

  it.each([
    ["moves down with the row it ends on", "6", 1, "7"],
    ["stays when no row is put in", "6", 0, "6"],
    ["stays at the sheet's end", "1048576", 1, "1048576"],
  ] as const)(
    "a table or filter that ends below the jobs %s",
    async (_, end, shift, want) => {
      const area = (to: string) => `<autoFilter ref="A1:C${to}"/>`;
      const { part, sheet } = await moved(
        { after: area(end), rels: [["table", "/xl/tables/table1.xml"]] },
        {
          names: `<definedName name="_xlnm._FilterDatabase" localSheetId="0">Jobs!$A$1:$C$${end}</definedName>`,
          parts: {
            "xl/tables/table1.xml": [
              `<table ref="A1:C${end}">${area(end)}</table>`,
              `${ML}table+xml`,
            ],
          },
        },
        { add: true, shift },
      );
      expect(part("/xl/tables/table1.xml")).toBe(
        `<table ref="A1:C${want}">${area(want)}</table>`,
      );
      expect(sheet(1)).toContain(area(want));
      expect(part("/xl/workbook.xml")).toContain(`Jobs!$A$1:$C$${want}<`);
    },
  );

  it("keeps a calculated column's pattern for its table's first row", async () => {
    const column = (f: string) =>
      `<calculatedColumnFormula>${f}</calculatedColumnFormula>`;
    const table = (ref: string, list: string[]): [string, string] => [
      `<table ref="${ref}">${list.map(column).join("")}</table>`,
      `${ML}table+xml`,
    ];
    const { part } = await moved(
      { rels: [["table", "/xl/tables/table1.xml"]] },
      {
        sheets: [{ name: "Stats", rels: [["table", "/xl/tables/table2.xml"]] }],
        parts: {
          "xl/tables/table1.xml": table("A1:C4", [
            "LEN(A2)",
            "D2-$D$2",
            "COUNTIF($A$2:$A$4,A2)",
          ]),
          "xl/tables/table2.xml": table("A1:B3", [
            "COUNTIF(Jobs!$A$2:$A$4,A2)",
            "COUNTIF(Jobs!A2:A4,A2)",
          ]),
        },
      },
      { add: true },
    );
    expect(part("/xl/tables/table1.xml")).toBe(
      table("A1:C5", ["LEN(A2)", "D2-$D$4", "COUNTIF($A$2:$A$5,A2)"])[0],
    );
    expect(part("/xl/tables/table2.xml")).toBe(
      table("A1:B3", [
        "COUNTIF(Jobs!$A$2:$A$5,A2)",
        "COUNTIF(Jobs!A2:A5,A2)",
      ])[0],
    );
  });

  it("finds a tab's name written with character numbers", async () => {
    const book = await Workbook.open(
      rawBook({
        sheets: [{ name: "Übersicht", rows: [["T"], ["a"], ["b"]] }],
        parts: {
          "xl/charts/chart1.xml": [
            "<c><f>'&#220;bersicht'!$A$3</f></c>",
            `${DRAWING}ml.chart+xml`,
          ],
        },
      }),
    );
    const [tab] = book.tabs();
    if (!tab) throw new Error("no tab");
    moveRows(book, book.sheet(tab), new RowMap(3, [3, 2]));
    const saved = await Workbook.open(await book.save());
    expect(saved.pkg.text("/xl/charts/chart1.xml")).toContain("!$A$2</f>");
  });

  it("moves merged cells of one job and those below", async () => {
    const { sheet } = await moved(
      {
        after:
          '<mergeCells><mergeCell ref="B4:C4"/><mergeCell ref="A6:B7"/></mergeCells>',
      },
      {},
      { add: true, shift: 1 },
    );
    expect(sheet(1)).toContain(
      '<mergeCell ref="B3:C3"/><mergeCell ref="A7:B8"/>',
    );
  });
});

describe("row-moves without a change", () => {
  it("touches nothing when no row moves", async () => {
    const bytes = rawBook({
      sheets: [{ name: "Jobs", rows: [["T"], ["a", "=A2"]] }],
    });
    const book = await Workbook.open(bytes);
    const [tab] = book.tabs();
    if (tab) moveRows(book, book.sheet(tab), new RowMap(2, [2]));
    expect(book.pkg.dirty()).toBe(false);
  });
});
