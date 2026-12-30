/**
 * What the user has in the file survives a new job, an edit and the sort they cause (excel LLD
 * §6.3, §13.2): every reference stands at its job, every other part has the bytes it came with.
 */
import { describe, expect, it } from "vitest";
import type { BookSpec, SheetSpec } from "@@/test/fakes/excel/make-book";
import {
  trackerBook,
  type TrackerOptions,
} from "@@/test/fakes/excel/tracker-book";
import { checkXlsx, unzip } from "@@/test/helpers/check-xlsx";
import { must } from "@@/test/helpers/must";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { Book } from "./book";
import { checkContent } from "./content-check";
import { readZip } from "./ooxml/zip";
import { tidy } from "./tidy";

const MAIN = "xl/worksheets/sheet1.xml";
/** The user's tab, behind the tracker's four. */
const MINE = "xl/worksheets/sheet5.xml";
/** Parts any save with a new job and new rules touches. */
const TOUCHED = [
  "[Content_Types].xml",
  "xl/workbook.xml",
  "xl/_rels/workbook.xml.rels",
  "xl/styles.xml",
  "xl/worksheets/sheet2.xml",
  "xl/worksheets/sheet4.xml",
  "xl/calcChain.xml",
  MAIN,
];

interface Result {
  text(path: string): string;
  /** Parts changed that no save has to change. */
  changed: string[];
}

/**
 * Four jobs in rows 2 to 5: Globex, Acme, Hooli, Initech. Umbrella is added on top and Hooli
 * passes Acme, so rows 2, 3, 4, 5 become 3, 5, 4, 6 and all jobs are 2 to 6.
 */
async function saved(o: TrackerOptions): Promise<Result> {
  const source = trackerBook(o);
  expect(checkXlsx(source)).toEqual([]);
  const book = await Book.open(source);
  checkContent(book);
  book.apply({
    newRow: ["Umbrella", "Cook", "", "Saved", "2026-03-09", "2026-03-09"],
    edits: [{ rowIndex: 3, columnIndex: 5, value: "2026-03-08", isDate: true }],
  });
  tidy(book);
  const out = await book.bytes();
  expect(checkXlsx(out)).toEqual([]);
  const next = await Book.open(out);
  checkContent(next);
  tidy(next);
  expect(next.changed).toBe(false);
  expect(next.doc.tables.main.slice(1).map((r) => r[0])).toEqual([
    "Umbrella",
    "Globex",
    "Hooli",
    "Acme",
    "Initech",
  ]);
  const files = unzip(out);
  const entries = new Map(readZip(out).map((e) => [e.name, e]));
  const changed = readZip(source)
    .filter(
      (e) =>
        !TOUCHED.includes(e.name) &&
        JSON.stringify(e) !== JSON.stringify(entries.get(e.name)),
    )
    .map((e) => e.name);
  return {
    text: (path) => files.get(path)?.toString("utf8") ?? "",
    changed,
  };
}

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const TYPE = "application/vnd.openxmlformats-officedocument";
const mine = (s: Partial<SheetSpec>, book?: Partial<BookSpec>) => ({
  tabs: [{ name: "Mine", rows: [["x"]], ...s }],
  ...(book ? { book } : {}),
});
type Part = NonNullable<BookSpec["parts"]>[number];
const onMain = (
  kind: string,
  part: Part,
  after = "",
  more: Part[] = [],
): TrackerOptions => ({
  main: {
    after,
    rels: [{ id: "rId1", kind, target: part.path.replace(/^xl/, "..") }],
  },
  book: { parts: [part, ...more] },
});

/** Name, file, the parts that change besides the usual, and what stands in which part. */
const KINDS: [string, TrackerOptions, string[], [string, ...string[]][]][] = [
  [
    "a column of formulas and its shared formula",
    {
      extra: [
        { name: "Mail", cell: (r) => ({ f: `LEN(A${r})`, v: 1 }) },
        {
          name: "Sum",
          cell: (r) => ({
            f:
              r === 2
                ? `<f t="shared" ref="J2:J5" si="0">F2+$F$5</f>`
                : `<f t="shared" si="0"/>`,
            v: 1,
          }),
        },
      ],
    },
    [],
    [
      [
        MAIN,
        "LEN(A3)</f>",
        "LEN(A4)</f>",
        "LEN(A5)</f>",
        "LEN(A6)</f>",
        "F3+$F$6",
        "F6+$F$6",
      ],
    ],
  ],
  [
    "a shared formula that reads another file",
    {
      extra: [
        {
          name: "Rate",
          cell: (r) => ({
            f:
              r === 2
                ? `<f t="shared" ref="I2:I5" si="0">[1]Rates!B2*F2</f>`
                : `<f t="shared" si="0"/>`,
            v: 1,
          }),
        },
      ],
    },
    [],
    [
      [
        MAIN,
        "[1]Rates!B2*F",
        "[1]Rates!B3*F",
        "[1]Rates!B4*F",
        "[1]Rates!B5*F",
      ],
    ],
  ],
  [
    "formulas of another tab",
    mine({
      rows: [
        [{ f: `COUNTA(Tracker!A2:A5)&Tracker!B3&"Tracker!B3"`, v: 1 }],
        [{ f: "SUM(Tracker!F:F)", v: 1 }],
      ],
    }),
    [MINE],
    [[MINE, `COUNTA(Tracker!A2:A6)&amp;Tracker!B5&amp;&quot;Tracker!B3&quot;`]],
  ],
  [
    "another tab without references",
    mine({ rows: [["Tracker"], [{ f: "A1+1", v: 2 }]] }),
    [],
    [],
  ],
  [
    "row heights, notes in cells and own formatting",
    {
      main: { rowAttrs: { 3: `ht="44" customHeight="1"`, 5: `hidden="1"` } },
      extra: [
        { name: "X", cell: (r) => (r === 4 ? { v: "keep", s: 2 } : null) },
      ],
    },
    [],
    [
      [
        MAIN,
        `<row r="5" ht="44" customHeight="1">`,
        `<row r="6" hidden="1">`,
        `<c r="I4" s="2"`,
      ],
    ],
  ],
  [
    "named ranges",
    {
      book: {
        names: `<definedName name="all">Tracker!$A$2:$A$5</definedName><definedName name="one">Tracker!$A$3</definedName>`,
      },
    },
    [],
    [
      [
        "xl/workbook.xml",
        `name="all">Tracker!$A$2:$A$6<`,
        `name="one">Tracker!$A$5<`,
      ],
    ],
  ],
  [
    "own rules, validations, merges, links and protection",
    {
      main: {
        after: `<sheetProtection sheet="0"/><protectedRanges><protectedRange name="p" sqref="G3"/></protectedRanges><autoFilter ref="A1:H5"/><mergeCells count="1"><mergeCell ref="G4:H4"/></mergeCells><conditionalFormatting sqref="A3:A4"><cfRule type="expression" priority="1"><formula>$B3="x"</formula></cfRule></conditionalFormatting><dataValidations count="1"><dataValidation type="whole" sqref="G5"><formula1>$G$2</formula1></dataValidation></dataValidations><hyperlinks><hyperlink ref="A3" r:id="rId1"/><hyperlink ref="A4" location="Tracker!A5"/><hyperlink ref="A5" r:id="rId2" location="job5"/></hyperlinks>`,
        rels: [
          {
            id: "rId2",
            kind: "hyperlink",
            target: "https://jobs.example/",
            external: true,
          },
          {
            id: "rId1",
            kind: "hyperlink",
            target: "https://acme.example",
            external: true,
          },
        ],
      },
    },
    [],
    [
      [
        MAIN,
        `<protectedRange name="p" sqref="G5"/>`,
        `<autoFilter ref="A1:H6"/>`,
        `<mergeCell ref="G4:H4"/>`,
        `<conditionalFormatting sqref="A4:A5">`,
        `<formula>$B4=`,
        `sqref="G6"><formula1>$G$3</formula1>`,
        `<hyperlink ref="A5" r:id="rId1"/><hyperlink ref="A4" location="Tracker!A6"/>`,
        `r:id="rId2" location="job5"/>`,
      ],
    ],
  ],
  [
    "a table",
    onMain(
      "table",
      {
        path: "xl/tables/table1.xml",
        type: `${TYPE}.spreadsheetml.table+xml`,
        data: `<table xmlns="${NS}" id="1" name="T" displayName="T" ref="A1:H5"><autoFilter ref="A1:H5"/><tableColumns count="8">${STANDARD_COLUMNS.map((c, i) => `<tableColumn id="${i + 1}" name="${c}"/>`).join("")}</tableColumns></table>`,
      },
      `<tableParts count="1"><tablePart r:id="rId1"/></tableParts>`,
    ),
    ["xl/tables/table1.xml"],
    [["xl/tables/table1.xml", `ref="A1:H6"><autoFilter ref="A1:H6"/>`]],
  ],
  [
    "a chart and a picture",
    mine(
      {
        after: `<drawing r:id="rId1"/>`,
        rels: [
          { id: "rId1", kind: "drawing", target: "../drawings/drawing1.xml" },
        ],
      },
      {
        parts: [
          {
            path: "xl/drawings/drawing1.xml",
            type: `${TYPE}.drawing+xml`,
            data: `<xdr:wsDr xmlns:xdr="d"/>`,
          },
          {
            path: "xl/drawings/_rels/drawing1.xml.rels",
            data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="r/chart" Target="../charts/chart1.xml"/><Relationship Id="rId2" Type="r/image" Target="../media/image1.png"/></Relationships>`,
          },
          {
            path: "xl/charts/chart1.xml",
            type: `${TYPE}.drawingml.chart+xml`,
            data: `<c:chartSpace xmlns:c="c"><c:f>Tracker!$F$2:$F$5</c:f></c:chartSpace>`,
          },
          {
            path: "xl/media/image1.png",
            data: new Uint8Array([137, 80, 78, 71, 0, 255]),
          },
        ],
      },
    ),
    ["xl/charts/chart1.xml"],
    [["xl/charts/chart1.xml", "<c:f>Tracker!$F$2:$F$6</c:f>"]],
  ],
  [
    "a pivot table on another tab",
    mine(
      {
        rels: [
          { id: "rId1", kind: "pivotTable", target: "../pivotTables/p1.xml" },
        ],
      },
      {
        parts: [
          {
            path: "xl/pivotTables/p1.xml",
            type: `${TYPE}.spreadsheetml.pivotTable+xml`,
            data: `<pivotTableDefinition xmlns="${NS}" name="P" cacheId="1"><location ref="A3:B7"/></pivotTableDefinition>`,
          },
          {
            path: "xl/pivotCache/pivotCacheDefinition1.xml",
            type: `${TYPE}.spreadsheetml.pivotCacheDefinition+xml`,
            kind: "pivotCacheDefinition",
            data: `<pivotCacheDefinition xmlns="${NS}"><cacheSource type="worksheet"><worksheetSource ref="A1:H5" sheet="Tracker"/></cacheSource></pivotCacheDefinition>`,
          },
        ],
      },
    ),
    ["xl/pivotCache/pivotCacheDefinition1.xml"],
    [["xl/pivotCache/pivotCacheDefinition1.xml", `ref="A1:H6"`]],
  ],
  [
    "notes",
    onMain("comments", {
      path: "xl/comments1.xml",
      type: `${TYPE}.spreadsheetml.comments+xml`,
      data: `<comments xmlns="${NS}"><authors><author/></authors><commentList><comment ref="A3" authorId="0"><text><t>on Acme</t></text></comment></commentList></comments>`,
    }),
    ["xl/comments1.xml"],
    [["xl/comments1.xml", `<comment ref="A5" authorId="0">`]],
  ],
  [
    "custom XML, an external link, printer settings and a calculation chain",
    {
      extra: [{ name: "X", cell: (r) => ({ f: `A${r}`, v: "x" }) }],
      book: {
        parts: [
          { path: "customXml/item1.xml", data: "<a>Tracker!A2</a>" },
          {
            path: "xl/externalLinks/externalLink1.xml",
            data: `<externalLink xmlns="${NS}"/>`,
          },
          {
            path: "xl/calcChain.xml",
            type: `${TYPE}.spreadsheetml.calcChain+xml`,
            kind: "calcChain",
            data: `<calcChain xmlns="${NS}"><c r="I2" i="1"/></calcChain>`,
          },
        ],
      },
    },
    [],
    [["xl/workbook.xml", `fullCalcOnLoad="1"`]],
  ],
];

describe("the user's content after add, edit and sort", () => {
  it.each(KINDS)("%s", async (_, file, changes, expected) => {
    const out = await saved(file);
    expect(out.changed).toEqual(changes);
    for (const [path, ...texts] of expected)
      for (const t of texts) expect(must(out.text(path))).toContain(t);
    expect(out.text("xl/calcChain.xml")).toBe("");
  });
});
