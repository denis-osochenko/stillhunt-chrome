import { describe, expect, it } from "vitest";
import {
  workbookPackage,
  type BookSpec,
  type RichCell,
  type SheetSpec,
} from "@@/test/fakes/excel/workbook";
import type { Cell } from "@/tracker/parse";
import { stay, type RowMove } from "./moves";
import { References } from "./references";
import { Book } from "./xlsx/book";
import type { XmlElement } from "./xlsx/xml";

/** Jobs in rows 2-5; row 5 goes to the top, and a job is added in row 6 that ends in row 4. */
const PLACES: Record<number, number> = { 2: 3, 3: 5, 4: 6, 5: 2, 6: 4 };
const move: RowMove = {
  moves: true,
  last: 5,
  newLast: 6,
  end: 6,
  to: (r) => PLACES[r] ?? r,
};

const JOBS: (Cell | RichCell)[][] = ["h", "a", "b", "c", "d"].map((v) => [v]);

/** A workbook with the jobs, a tab "My notes" and whatever a test adds. */
function open(
  o: { jobs?: Partial<SheetSpec>; notes?: Partial<SheetSpec> } & Omit<
    Partial<BookSpec>,
    "sheets"
  >,
): Book {
  const { jobs, notes, ...spec } = o;
  return new Book(
    workbookPackage({
      ...spec,
      sheets: [
        { title: "Tracker", rows: JOBS, ...jobs },
        { title: "My notes", ...notes },
      ],
    }),
  );
}
const inNotes = (f: string): Book => open({ notes: { rows: [[{ f, v: 1 }]] } });
const cellFormula = (b: Book, tab: number, row: number, col: number): string =>
  b
    .grid(b.tabs[tab] as Book["main"])
    .cell(row, col)
    ?.first("f")?.text ?? "";
const run = (b: Book, m: RowMove = move): Book => {
  new References(b, m).run();
  return b;
};
const refused = (b: Book): unknown => {
  try {
    run(b, stay(5));
    return null;
  } catch (e) {
    return (e as { code?: string }).code;
  }
};
const all = (b: Book, part: string, name: string): XmlElement[] =>
  [...b.pkg.root(part).deep()].filter((e) => e.name === name);
const SHEET1 = "xl/worksheets/sheet1.xml";

describe("References in formulas", () => {
  it.each([
    ["Tracker!A3", "Tracker!A5"], // one job
    ["'Tracker'!$B$5*2", "'Tracker'!$B$2*2"],
    ["COUNTA(Tracker!A2:A5)", "COUNTA(Tracker!A2:A6)"], // the list
    ["COUNTA(tracker!A:A)", "COUNTA(tracker!A:A)"],
    ["COUNTA(Tracker!$A$2:$A$500)", "COUNTA(Tracker!$A$2:$A$500)"],
    ["Tracker!A1&Tracker!A9", "Tracker!A1&Tracker!A9"], // not a job
    ['A3&"Tracker!A3"', 'A3&"Tracker!A3"'], // another tab, a text
    ["VLOOKUP(A1,Tracker!$A$1:$H$5,4,0)", "VLOOKUP(A1,Tracker!$A$1:$H$6,4,0)"],
  ])("%s → %s", (before, after) => {
    const book = inNotes(before);
    expect(refused(book)).toBeNull();
    expect(book.pkg.text("xl/worksheets/sheet2.xml")).toBeDefined();
    expect(cellFormula(run(book), 1, 1, 1)).toBe(after);
  });

  it.each([
    "SUM(Tracker!A2:A4)",
    "SUM(Tracker!A3:A5)",
    "SUM(Tracker!3:4)",
    "SUM(Tracker!A8:A60)", // jobs may come there
    "SUM('Tracker:My notes'!A30)",
    "COUNTA(Tracker!A$2:A5)", // the end walks down the other tab
    "COUNTA(Tracker!A$2:A2)",
    "SUM('Tracker:My notes'!A3)",
  ])("refuses %s", (f) => {
    expect(refused(inNotes(f))).toBe("FileUnsupported");
  });

  it.each([
    "OFFSET(Tracker!$A$2,0,0,COUNTA(Tracker!$A:$A)-1)", // the top of the list
    "SUM(Tracker!A2:INDEX(Tracker!A:A,9))",
    "OFFSET(Tracker!$A$1,1,0)",
  ])("leaves the start of a worked-out range: %s", (f) => {
    const book = inNotes(f);
    expect(refused(book)).toBeNull();
    expect(cellFormula(run(book), 1, 1, 1)).toBe(f);
  });

  it("a worked-out range from the whole list grows with it", () => {
    const book = run(inNotes("OFFSET(Tracker!$A$2:$A$5,0,1)"));
    expect(cellFormula(book, 1, 1, 1)).toBe("OFFSET(Tracker!$A$2:$A$6,0,1)");
  });

  it.each([
    "OFFSET(Tracker!$A$3,0,1)",
    "OFFSET(Tracker!$A$9,1,0)", // a job may come there
    "SUM(Tracker!$F$3:INDEX(Tracker!$F:$F,9))",
    "SUM(INDEX(Tracker!$F:$F,2):Tracker!$F$5)",
    "SUM(Tracker!A3:INDEX(Tracker!A:A,9))",
  ])("refuses a worked-out range from one of the jobs: %s", (f) => {
    expect(refused(inNotes(f))).toBe("FileUnsupported");
  });

  /** A formula in the second column of the rows from 2 on, one for each. */
  const column = (...formulas: string[]): Book =>
    open({
      jobs: {
        rows: ["h", "a", "b", "c", "d", ""].map((v, i) => {
          const f = formulas[i - 1];
          return f === undefined ? [v] : [v, { f, v: "" }];
        }),
      },
    });

  it("a total up to its own row still ends there, in prepared rows too", () => {
    const book = column(
      ...[2, 3, 4, 5, 6].map((r) => `COUNTA(A$2:A${r})+SUM(C$1:C${r - 1})`),
    );
    expect(refused(book)).toBeNull();
    run(book);
    expect([2, 3, 4, 5, 6].map((r) => cellFormula(book, 0, r, 2))).toEqual(
      // Each cell is still in its row: the rows themselves move later.
      [3, 5, 6, 2, 4].map((r) => `COUNTA(A$2:A${r})+SUM(C$1:C${r - 1})`),
    );
  });

  it("a total of the list next to a job grows with the list", () => {
    const book = run(column("COUNTA(A$2:A5)&COUNTA(A2:A5)"));
    expect(cellFormula(book, 0, 2, 2)).toBe("COUNTA(A$2:A6)&COUNTA(A2:A6)");
  });

  it.each([
    ["COUNTA(A$3:A3)", 3], // from one of the jobs
    ["SUM(B$2:B2)", 3], // in the first row it would end above its start
    ["COUNTA(A3:A$500)", 3], // from its own row to the end
  ])("refuses %s in row %i", (f, row) => {
    const before = Array.from({ length: row - 2 }, () => "1");
    expect(refused(column(...before, f))).toBe("FileUnsupported");
  });

  it("keeps a formula in a job row with its job", () => {
    const book = open({
      jobs: {
        rows: JOBS.map((r, i) =>
          i === 2 ? [...r, { f: "A3&A1", v: "b" }] : r,
        ),
      },
    });
    expect(cellFormula(run(book), 0, 3, 2)).toBe("A5&A1");
  });

  it("writes out the formulas that cells share before they are parted", () => {
    const shared = (f: string): RichCell => ({ v: 1, f });
    const rows = [
      ["h"],
      ["a", shared('<f t="shared" ref="B2:B4" si="0">A2+$A$1</f>')],
      ["b", shared('<f t="shared" si="0"/>')],
      ["c", shared('<f t="shared" si="0"/>')],
      ["d"],
    ];
    const book = open({ jobs: { rows } });
    const before = book.pkg.text(SHEET1);
    run(book, stay(5));
    expect(book.pkg.text(SHEET1)).toBe(before);
    run(book);
    expect([2, 3, 4].map((r) => cellFormula(book, 0, r, 2))).toEqual([
      "A3+$A$1",
      "A5+$A$1",
      "A6+$A$1",
    ]);
    expect(book.pkg.text(SHEET1)).not.toContain("shared");
  });

  it("moves an array formula in one row and refuses one over several", () => {
    const rows = (ref: string) =>
      JOBS.map((r, i) =>
        i === 2 ? [...r, { v: 1, f: `<f t="array" ref="${ref}">A3</f>` }] : r,
      );
    const book = run(open({ jobs: { rows: rows("B3:C3") } }));
    expect(all(book, SHEET1, "f")[0]?.attr("ref")).toBe("B5:C5");
    expect(refused(open({ jobs: { rows: rows("B3:B4") } }))).toBe(
      "FileUnsupported",
    );
  });
});

describe("References in rules", () => {
  const cf = (sqref: string, formula: string): string =>
    `<conditionalFormatting sqref="${sqref}"><cfRule type="expression" priority="1"><formula>${formula}</formula></cfRule></conditionalFormatting>`;
  const rules = (b: Book): string[][] =>
    all(b, SHEET1, "conditionalFormatting").map((e) => [
      e.attr("sqref") ?? "",
      e.first("cfRule")?.first("formula")?.text ?? "",
    ]);

  it("keeps a rule over the whole list, longer by the new job", () => {
    const book = open({ jobs: { after: cf("A2:H5", '$D2="x"') } });
    expect(rules(run(book))).toEqual([["A2:H6", '$D2="x"']]);
  });

  it("follows single jobs, each cell still looking at its own row", () => {
    const book = open({
      jobs: { after: cf("A3:B4", 'AND($D3="x",$Z$1)') + cf("C5", "C5>1") },
    });
    expect(refused(book)).toBeNull();
    expect(rules(run(book))).toEqual([
      ["A5:B6", 'AND($D5="x",$Z$1)'],
      ["C2", "C2>1"],
    ]);
  });

  it("follows the limit of a colour scale", () => {
    const book = open({
      jobs: {
        after:
          '<conditionalFormatting sqref="G2:G5"><cfRule type="colorScale"><colorScale><cfvo type="num" val="10"/><cfvo type="formula" val="$G$3"/></colorScale></cfRule></conditionalFormatting>',
      },
    });
    run(book);
    expect(all(book, SHEET1, "cfvo").map((e) => e.attr("val"))).toEqual([
      "10",
      "$G$5",
    ]);
  });

  it("refuses a rule that compares with some of the jobs", () => {
    expect(
      refused(open({ jobs: { after: cf("A2:A5", "COUNTIF($A$2:$A$3,A2)") } })),
    ).toBe("FileUnsupported");
  });

  it("handles rules that newer programs keep apart", () => {
    const ext = (f: string) =>
      `<extLst><ext><x14:dataValidations count="1"><x14:dataValidation type="list"><x14:formula1><xm:f>${f}</xm:f></x14:formula1><xm:sqref>D3</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>`;
    const book = run(open({ jobs: { after: ext("Tracker!$A$2:$A$5") } }));
    expect(all(book, SHEET1, "f")[0]?.text).toBe("Tracker!$A$2:$A$6");
    expect(all(book, SHEET1, "sqref")[0]?.text).toBe("D5");
  });

  const dropdown = (sqref: string, list: string): string =>
    `<dataValidations count="1"><dataValidation type="list" sqref="${sqref}"><formula1>${list}</formula1></dataValidation></dataValidations>`;

  it.each([
    [dropdown("G3", "Lists!A1:A3"), "G5", "Lists!A1:A3"],
    [dropdown("G5", "'My notes'!A1:A3"), "G2", "'My notes'!A1:A3"],
    [cf("D5", "D5=Lists!A5"), "D2", "D2=Lists!A5"],
    [cf("C4 E4", "$D4>$D$1+D1"), "C6 E6", "$D6>$D$1+D1"], // the header stays the header
    [cf("D5", "D5=D4"), "D2", "D2=D6"], // each cell means a job
    [cf("C4", "COUNTIF(A$2:A4,A4)>1"), "C6", "COUNTIF(A$2:A6,A6)>1"],
  ])("a rule on one job keeps looking at the same cells: %s", (xml, at, f) => {
    const book = open({ jobs: { after: xml } });
    expect(refused(book)).toBeNull();
    run(book);
    const rule = [...book.pkg.root(SHEET1).deep()].find((e) => e.attr("sqref"));
    expect(rule?.attr("sqref")).toBe(at);
    const formula = [...(rule?.deep() ?? [])].find((e) =>
      e.name.startsWith("formula"),
    );
    expect(formula?.text).toBe(f);
  });

  it.each([
    dropdown("G3:G4", "Lists!A1:A3"),
    dropdown("G3 G5", "Lists!A1:A3"),
    dropdown("G9:G12", "Lists!A1:A3"), // the next jobs would come there
    dropdown("G3:G4", "K3:K5"),
    cf("D3:D4", "D3=Lists!$A3"),
    cf("D3:D4", "D3=D1"), // two rows above the first job there is nothing
  ])(
    "refuses a rule on some jobs that looks at other cells for each: %s",
    (xml) => {
      expect(refused(open({ jobs: { after: xml } }))).toBe("FileUnsupported");
    },
  );

  it.each([
    dropdown("G3:G4", "Lists!$A$1:$A$3"),
    dropdown("G2:G500", "Lists!A1:A3"), // the whole list: it does not move
    cf("A3:H4", "$D3=$D2"), // the row above, wherever the rule is
  ])("accepts %s", (xml) => {
    expect(refused(open({ jobs: { after: xml } }))).toBeNull();
  });

  it("refuses a rule in another tab that walks down the jobs, and keeps one about a single job", () => {
    const at = (sqref: string) =>
      open({ notes: { after: cf(sqref, "Tracker!$A3=1") } });
    expect(refused(at("A3:A9"))).toBe("FileUnsupported");
    const book = run(at("B7"));
    expect(all(book, "xl/worksheets/sheet2.xml", "formula")[0]?.text).toBe(
      "Tracker!$A5=1",
    );
  });
});

describe("References elsewhere", () => {
  const names = (xml: string): Book =>
    open({ workbook: `<definedNames>${xml}</definedNames>` });
  const name = (f: string, n = "Jobs"): string =>
    `<definedName name="${n}">${f}</definedName>`;

  it("names follow, grow or refuse the file", () => {
    const book = run(
      names(
        name("Tracker!$A$2:$A$5") +
          name("Tracker!$B$4", "Best") +
          name("Tracker!A4", "Left"),
      ),
    );
    expect(
      all(book, "xl/workbook.xml", "definedName").map((e) => e.text),
    ).toEqual(["Tracker!$A$2:$A$6", "Tracker!$B$6", "Tracker!A4"]);
    expect(refused(names(name("Tracker!$A$2:$A$3")))).toBe("FileUnsupported");
    // A print area over part of the list only says what is printed.
    expect(
      refused(names(name("Tracker!$A$1:$H$3", "_xlnm.Print_Area"))),
    ).toBeNull();
  });

  const chart = (f: string): Book =>
    open({
      parts: {
        "xl/charts/chart1.xml": ["x", `<c:chart><c:f>${f}</c:f></c:chart>`],
        "xl/drawings/drawing1.xml": [
          "x",
          '<d:wsDr><d:sp textlink="Tracker!$A$3"/></d:wsDr>',
        ],
      },
    });

  it("charts and shapes", () => {
    const book = run(chart("Tracker!$D$2:$D$5"));
    expect(all(book, "xl/charts/chart1.xml", "f")[0]?.text).toBe(
      "Tracker!$D$2:$D$6",
    );
    expect(
      all(book, "xl/drawings/drawing1.xml", "sp")[0]?.attr("textlink"),
    ).toBe("Tracker!$A$5");
    expect(refused(chart("Tracker!$D$2:$D$4"))).toBe("FileUnsupported");
  });

  it("the ranges a filtered chart keeps apart", () => {
    const part = "xl/charts/chart1.xml";
    const book = run(
      open({
        parts: {
          [part]: [
            "x",
            "<c:chart><c15:fullRef><c15:sqref>Tracker!$D$2:$D$5</c15:sqref></c15:fullRef></c:chart>",
          ],
        },
      }),
    );
    expect(all(book, part, "sqref")[0]?.text).toBe("Tracker!$D$2:$D$6");
  });

  it("names Excel and Google Sheets make for saved views never refuse the file", () => {
    for (const kind of ["FilterData", "PrintArea", "Rows"])
      expect(
        refused(
          names(
            name(
              "Tracker!$A$1:$H$3",
              `Z_1B2C3D4E_0F1A_4B2C_8D3E_4F5A6B7C8D9E_.wvu.${kind}`,
            ),
          ),
        ),
      ).toBeNull();
  });

  it("the formula a table of another tab fills its new rows with", () => {
    const table = (f: string) =>
      open({
        notes: { rels: { t: ["table", "../tables/table1.xml"] } },
        parts: {
          "xl/tables/table1.xml": [
            "x",
            `<table ref="A1:B3"><tableColumns><tableColumn><calculatedColumnFormula>${f}</calculatedColumnFormula><totalsRowFormula>Tracker!$B$3</totalsRowFormula></tableColumn></tableColumns></table>`,
          ],
        },
      });
    const text = (f: string) =>
      [...run(table(f)).pkg.root("xl/tables/table1.xml").deep()].map(
        (e) => e.text,
      );
    expect(text("COUNTIF(Tracker!$D$2:$D$5,[@Label])").slice(2)).toEqual([
      "COUNTIF(Tracker!$D$2:$D$6,[@Label])",
      "Tracker!$B$5",
    ]);
    // Written for the first row of the table: the cells hold their own.
    expect(text("Tracker!A3")).toContain("Tracker!A3");
    expect(refused(table("SUM(Tracker!$D$2:$D$4)"))).toBe("FileUnsupported");
  });

  it("the formula the table of the jobs fills a new row with is about its own row", () => {
    const f = (text: string) =>
      `<calculatedColumnFormula>${text}</calculatedColumnFormula>`;
    const own = f("A2&amp;Tracker!B2&amp;COUNTA(A$2:A2)");
    const book = open({
      jobs: { rels: { t: ["table", "../tables/table1.xml"] } },
      parts: {
        "xl/tables/table1.xml": [
          "x",
          `<table ref="A1:B5">${own}${f("$B$3+SUM(B$2:B$5)")}</table>`,
        ],
      },
    });
    const xml = run(book).pkg.text("xl/tables/table1.xml");
    expect(xml).toContain(own);
    expect(xml).toContain(f("$B$5+SUM(B$2:B$6)"));
  });

  it("a picture of cells of its own tab, which it need not name", () => {
    const camera = (range: string) =>
      open({
        jobs: { rels: { d: ["drawing", "../drawings/drawing1.xml"] } },
        notes: { rels: { d: ["drawing", "../drawings/drawing2.xml"] } },
        parts: Object.fromEntries(
          [1, 2].map((n) => [
            `xl/drawings/drawing${n}.xml`,
            [
              "x",
              `<d:wsDr><d:pic><a14:cameraTool cellRange="${range}"/></d:pic></d:wsDr>`,
            ],
          ]),
        ),
      });
    const book = run(camera("$A$3:$D$3"));
    expect(
      [1, 2].map((n) =>
        all(book, `xl/drawings/drawing${n}.xml`, "cameraTool")[0]?.attr(
          "cellRange",
        ),
      ),
    ).toEqual(["$A$5:$D$5", "$A$3:$D$3"]);
    expect(refused(camera("$A$2:$D$3"))).toBe("FileUnsupported");
  });

  it("a picture that shows cells", () => {
    const camera = (range: string) =>
      open({
        parts: {
          "xl/drawings/drawing1.xml": [
            "x",
            `<d:wsDr><d:pic><a14:cameraTool cellRange="${range}"/></d:pic></d:wsDr>`,
          ],
          "xl/drawings/vmlDrawing1.vml": [
            "x",
            `<xml><x:ClientData ObjectType="Pict"><x:FmlaPict>${range}</x:FmlaPict></x:ClientData></xml>`,
          ],
        },
      });
    const book = run(camera("Tracker!$A$3:$D$3"));
    for (const part of [
      "xl/drawings/drawing1.xml",
      "xl/drawings/vmlDrawing1.vml",
    ])
      expect(book.pkg.text(part)).toContain("Tracker!$A$5:$D$5");
    expect(refused(camera("Tracker!$A$2:$D$3"))).toBe("FileUnsupported");
  });

  it("form controls in other tabs", () => {
    const controls = (list: string) =>
      open({
        notes: {
          // Excel wraps them so that older programs find a simpler one.
          after: `<mc:AlternateContent><mc:Choice Requires="x14"><controls><mc:AlternateContent><mc:Choice Requires="x14"><control><controlPr linkedCell="Tracker!$B$3" listFillRange="${list}"/></control></mc:Choice></mc:AlternateContent></controls></mc:Choice></mc:AlternateContent>`,
        },
        parts: {
          "xl/ctrlProps/ctrlProp1.xml": [
            "x",
            `<formControlPr fmlaLink="Tracker!$B$3" fmlaRange="${list}" val="0"/>`,
          ],
          "xl/drawings/vmlDrawing1.vml": [
            "x",
            `<xml><x:ClientData><x:FmlaLink>Tracker!$B$3</x:FmlaLink><br><x:FmlaRange>${list}</x:FmlaRange></x:ClientData></xml>`,
          ],
        },
      });
    const book = run(controls("Tracker!$A$2:$A$5"));
    for (const part of [
      "xl/worksheets/sheet2.xml",
      "xl/ctrlProps/ctrlProp1.xml",
      "xl/drawings/vmlDrawing1.vml",
    ]) {
      const xml = book.pkg.text(part) ?? "";
      expect(xml).toContain("Tracker!$B$5");
      expect(xml).toContain("Tracker!$A$2:$A$6");
    }
    expect(refused(controls("Tracker!$A$2:$A$4"))).toBe("FileUnsupported");
    const inSheet = (range: string) =>
      open({
        notes: {
          after: `<mc:AlternateContent><mc:Choice><controls><control><controlPr listFillRange="${range}"/></control></controls></mc:Choice></mc:AlternateContent>`,
        },
      });
    expect(refused(inSheet("Tracker!A2:A4"))).toBe("FileUnsupported");
  });

  it("sparklines", () => {
    const line = (f: string, at: string) =>
      open({
        jobs: {
          after: `<extLst><ext><x14:sparklineGroups><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>${f}</xm:f><xm:sqref>${at}</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>`,
        },
      });
    const book = run(line("Tracker!B3:F3", "G3"));
    expect(all(book, SHEET1, "f")[0]?.text).toBe("Tracker!B5:F5");
    expect(all(book, SHEET1, "sqref")[0]?.text).toBe("G5");
    expect(refused(line("Tracker!B3:B4", "G3"))).toBe("FileUnsupported");
  });

  it("links to places in the workbook", () => {
    const book = run(
      open({
        notes: {
          after:
            '<hyperlinks><hyperlink ref="A1" location="Tracker!A3"/><hyperlink ref="A2" location="Tracker!A3:A4"/></hyperlinks>',
        },
      }),
    );
    expect(
      all(book, "xl/worksheets/sheet2.xml", "hyperlink").map((e) =>
        e.attr("location"),
      ),
    ).toEqual(["Tracker!A5", "Tracker!A3:A4"]);
  });

  it("the source of a pivot table", () => {
    const pivot = (ref: string) =>
      open({
        parts: {
          "xl/pivotCache/p1.xml": [
            "x",
            `<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource ref="${ref}" sheet="Tracker"/></cacheSource></pivotCacheDefinition>`,
          ],
        },
        rels: { p: ["pivotCacheDefinition", "pivotCache/p1.xml"] },
      });
    const book = run(pivot("A1:H5"));
    expect(
      all(book, "xl/pivotCache/p1.xml", "worksheetSource")[0]?.attr("ref"),
    ).toBe("A1:H6");
    expect(refused(pivot("A1:H3"))).toBe("FileUnsupported");
  });
});
