import { describe, expect, it } from "vitest";
import {
  workbookPackage,
  type BookSpec,
  type SheetSpec,
} from "@@/test/fakes/excel/workbook";
import { JobTab, occupiedRows, refuseUnsafe } from "./job-tab";
import { stay, type RowMove } from "./moves";
import { Book } from "./xlsx/book";

/** Jobs in rows 2-5; row 5 goes to the top, and a job is added in row 6 that ends in row 4. */
const PLACES: Record<number, number> = { 2: 3, 3: 5, 4: 6, 5: 2, 6: 4 };
const move: RowMove = {
  moves: true,
  last: 5,
  newLast: 6,
  end: 6,
  to: (r) => PLACES[r] ?? r,
};
const SHEET1 = "xl/worksheets/sheet1.xml";

const open = (
  sheet: Partial<SheetSpec>,
  spec: Omit<Partial<BookSpec>, "sheets"> = {},
): Book =>
  new Book(
    workbookPackage({
      ...spec,
      sheets: [
        {
          title: "Tracker",
          rows: ["h", "a", "b", "c", "d"].map((v) => [v]),
          ...sheet,
        },
      ],
    }),
  );
const run = (b: Book, m: RowMove = move): Book => {
  new JobTab(b, m).run();
  return b;
};
const attrs = (b: Book, part: string, name: string, attr: string): string[] =>
  [...b.pkg.root(part).deep()]
    .filter((e) => e.name === name)
    .map((e) => e.attr(attr) ?? "");
const unsupported = expect.objectContaining({ code: "FileUnsupported" });

describe("JobTab", () => {
  it("moves what is attached to one job", () => {
    const book = run(
      open(
        {
          after:
            '<protectedRanges><protectedRange name="x" sqref="A3 B1"/></protectedRanges><mergeCells count="2"><mergeCell ref="F3:G3"/><mergeCell ref="J8:K9"/></mergeCells><hyperlinks><hyperlink ref="C3" r:id="l"/><hyperlink ref="C4:C5"/></hyperlinks><ignoredErrors><ignoredError sqref="C2:C5"/></ignoredErrors>',
          rels: {
            l: ["hyperlink", "https://example.com/"],
            c: ["comments", "../comments1.xml"],
            t: ["threadedComment", "../threadedComments/t1.xml"],
          },
        },
        {
          parts: {
            "xl/comments1.xml": [
              "x",
              '<comments><commentList><comment ref="A5"/></commentList></comments>',
            ],
            "xl/threadedComments/t1.xml": [
              "x",
              '<ThreadedComments><threadedComment ref="A5"/></ThreadedComments>',
            ],
          },
        },
      ),
    );
    expect(attrs(book, SHEET1, "protectedRange", "sqref")).toEqual(["A5 B1"]);
    expect(attrs(book, SHEET1, "mergeCell", "ref")).toEqual(["F5:G5", "J8:K9"]);
    expect(attrs(book, SHEET1, "hyperlink", "ref")).toEqual(["C5", "C2", "C6"]);
    expect(attrs(book, SHEET1, "ignoredError", "sqref")).toEqual(["C2:C6"]);
    expect(attrs(book, "xl/comments1.xml", "comment", "ref")).toEqual(["A2"]);
    expect(
      attrs(book, "xl/threadedComments/t1.xml", "threadedComment", "ref"),
    ).toEqual(["A2"]);
  });

  it("moves the boxes of comments, also in markup that is not well-formed", () => {
    const vml =
      '<xml xmlns:x="x"><br><v:shape><x:ClientData ObjectType="Note"><x:Anchor>\n1, 15, 4, 10, 3, 31, 8, 9</x:Anchor><x:Row>4</x:Row><x:Column>0</x:Column></x:ClientData></v:shape></xml>';
    const with_ = (text: string) =>
      open(
        { rels: { v: ["vmlDrawing", "../drawings/v1.vml"] } },
        { parts: { "xl/drawings/v1.vml": ["x", text] } },
      );
    const text = run(with_(vml)).pkg.text("xl/drawings/v1.vml");
    expect(text).toContain("<x:Row>1</x:Row>");
    expect(text).toContain("<x:Anchor>1, 15, 1, 10, 3, 31, 5, 9</x:Anchor>");
    expect(text).toContain("<br>");
    expect(() =>
      run(with_(vml.replace('"Note"', '"Button"')), stay(5)),
    ).toThrow(unsupported);
  });

  it("a picture inside one row goes along, a larger one stays", () => {
    const at = (from: number, to: number) =>
      `<a:twoCellAnchor><a:from><a:row>${from}</a:row></a:from><a:to><a:row>${to}</a:row></a:to><a:pic/></a:twoCellAnchor>`;
    const book = run(
      open(
        { rels: { d: ["drawing", "../drawings/d1.xml"] } },
        {
          parts: {
            "xl/drawings/d1.xml": [
              "x",
              `<a:wsDr>${at(4, 4)}${at(1, 3)}</a:wsDr>`,
            ],
          },
        },
      ),
    );
    expect(
      [...book.pkg.root("xl/drawings/d1.xml").deep()]
        .filter((e) => e.name === "row")
        .map((e) => e.text),
    ).toEqual(["1", "1", "1", "3"]);
  });

  it("the filter and a table grow with the list, and the filter's hidden name with it", () => {
    const table = (xml: string) =>
      open(
        {
          after: '<autoFilter ref="A1:H5"/>',
          rels: { t: ["table", "../tables/t1.xml"] },
        },
        {
          parts: { "xl/tables/t1.xml": ["x", xml] },
          workbook:
            '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$H$5</definedName></definedNames>',
        },
      );
    // `insertRow` says that the table has no rows yet.
    const good =
      '<table ref="A1:H5" insertRow="1"><autoFilter ref="A1:H5"/></table>';
    const book = run(table(good));
    expect(attrs(book, SHEET1, "autoFilter", "ref")).toEqual(["A1:H6"]);
    expect(book.pkg.text("xl/tables/t1.xml")).toContain(
      '<table ref="A1:H6"><autoFilter ref="A1:H6"/></table>',
    );
    expect(book.pkg.text("xl/workbook.xml")).toContain(
      ">Tracker!$A$1:$H$6</definedName>",
    );
    for (const bad of [
      '<table ref="A1:H4"/>',
      '<table ref="A2:H5"/>',
      '<table ref="A1:H5" totalsRowCount="1"/>',
    ])
      expect(() => run(table(bad), stay(5)), bad).toThrow(unsupported);
    // One beside the list, below it, is left alone.
    expect(() => run(table('<table ref="A9:B12"/>'), stay(5))).not.toThrow();
  });

  it("refuses cells merged across jobs", () => {
    expect(() =>
      run(
        open({
          after: '<mergeCells><mergeCell ref="A2:A3"/></mergeCells>',
        }),
        stay(5),
      ),
    ).toThrow(unsupported);
  });

  it("changes nothing when nothing moves", () => {
    const book = open({
      after:
        '<autoFilter ref="A1:H5"/><mergeCells><mergeCell ref="F3:G3"/></mergeCells><hyperlinks><hyperlink ref="C4:C5"/></hyperlinks>',
    });
    const before = book.pkg.text(SHEET1);
    run(book, stay(5));
    expect(book.pkg.text(SHEET1)).toBe(before);
  });
});

describe("refuseUnsafe", () => {
  const sheetRel = (type: string): Book =>
    open(
      { rels: { x: [type, "../x.xml"] } },
      { parts: { "xl/x.xml": ["x", "<x/>"] } },
    );
  const bookRel = (type: string): Book =>
    open(
      {},
      {
        rels: { x: [type, "x.bin"] },
        parts: { "xl/x.bin": ["x", "<x/>"] },
      },
    );

  it.each([
    ["macros", bookRel("vbaProject")],
    ["tracked changes", bookRel("revisionHeaders")],
    ["pivot table", sheetRel("pivotTable")],
    ["XML map", sheetRel("tableSingleCells")],
    ["form controls", open({ after: "<controls/>" })],
    ["scenarios", open({ before: "<scenarios/>" })],
    [
      "signature",
      open({}, { parts: { "_xmlsignatures/sig1.xml": ["x", "<x/>"] } }),
    ],
  ])("%s", (what, book) => {
    expect(() => refuseUnsafe(book)).toThrow(
      expect.objectContaining({
        code: "FileUnsupported",
        message: expect.stringContaining(what) as string,
      }),
    );
  });

  it("lets an ordinary workbook through", () => {
    expect(() => refuseUnsafe(sheetRel("comments"))).not.toThrow();
  });
});

describe("occupiedRows", () => {
  it("names rows with something attached and no value", () => {
    const occupied = occupiedRows(
      open(
        {
          after:
            '<mergeCells><mergeCell ref="A6:B6"/></mergeCells><hyperlinks><hyperlink ref="C8"/></hyperlinks>',
          rels: { c: ["comments", "../comments1.xml"] },
        },
        {
          parts: {
            "xl/comments1.xml": [
              "x",
              '<comments><commentList><comment ref="A7"/></commentList></comments>',
            ],
          },
        },
      ),
    );
    expect([5, 6, 7, 8, 9].filter(occupied)).toEqual([6, 7, 8]);
  });
});
