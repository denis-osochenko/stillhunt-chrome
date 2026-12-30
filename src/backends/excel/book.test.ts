import { describe, expect, it } from "vitest";
import { makeBook, type BookSpec } from "@@/test/fakes/excel/make-book";
import {
  trackerBook,
  type TrackerOptions,
} from "@@/test/fakes/excel/tracker-book";
import { checkXlsx, unzip } from "@@/test/helpers/check-xlsx";
import { must } from "@@/test/helpers/must";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { DETAILS_TITLE } from "@/tracker/details";
import { statusesTable } from "@/tracker/tabs";
import { Book } from "./book";
import { cellXml } from "./ooxml/cells";
import { readZip } from "./ooxml/zip";

const open = (o: TrackerOptions = {}) => Book.open(trackerBook(o));
/** The file written by `book`, checked, and opened again. */
async function saved(book: Book): Promise<Book> {
  const bytes = await book.bytes();
  expect(checkXlsx(bytes)).toEqual([]);
  return Book.open(bytes);
}
const edit = (rowIndex: number, columnIndex: number, value: string) => ({
  rowIndex,
  columnIndex,
  value,
  isDate: false,
});
const NEW = ["Umbrella", "Researcher", "", "Saved", "2026-03-09", "", "", ""];
const main = (b: Book) => b.doc.tables.main;

describe("Book: reading", () => {
  it("gives the four tabs, with the fills as category colours", async () => {
    const { tables, formulas, typed } = (await open()).doc;
    expect(main(await open())[1]).toEqual([
      "Globex",
      "Designer",
      "",
      "Saved",
      46083,
      46083,
    ]);
    expect(tables.categories).toEqual(categoriesTable(SEED_CATEGORIES));
    expect(tables.statuses[1]).toEqual(["Saved", "Saved"]);
    expect(tables.settings[1]).toEqual(["Status mode", "History"]);
    expect([formulas, typed]).toEqual([undefined, undefined]);
  });

  it("takes the first worksheet when none is called Tracker", async () => {
    const book = await Book.open(
      makeBook({ sheets: [{ name: "Jobs", rows: [["a"]] }, { name: "X" }] }),
    );
    expect([book.main.title, book.lastRow]).toEqual(["Jobs", 1]);
    expect(book.sides).toEqual({});
  });

  it("marks formulas and shows typed cells of user columns as formatted", async () => {
    const book = await open({
      extra: [
        { name: "Pay", cell: (r) => (r === 2 ? { v: 90000, s: 3 } : null) },
        { name: "Due", cell: (r) => (r === 3 ? { v: 46100, s: 1 } : null) },
        { name: "Ok", cell: (r) => (r === 2 ? true : false) },
        { name: "Sum", cell: (r) => ({ f: `I${r}*2`, v: r }) },
      ],
    });
    const { formulas, typed } = book.doc;
    expect([...must(formulas)]).toEqual(["1:11", "2:11", "3:11", "4:11"]);
    expect(typed?.get("1:8")).toBe("90,000.00");
    expect(typed?.get("2:9")).toBe("3/19/2026");
    expect([typed?.get("1:10"), typed?.get("2:10")]).toEqual(["TRUE", "FALSE"]);
    expect(typed?.get("1:11")).toBe("2");
  });

  it("marks every cell an array formula fills", async () => {
    const book = await open({
      extra: [
        {
          name: "A",
          cell: (r) =>
            r === 2 ? { f: `<f t="array" ref="I2:J2">A2</f>`, v: "x" } : null,
        },
        { name: "B", cell: (r) => (r === 2 ? "y" : null) },
      ],
    });
    expect([...must(book.doc.formulas)]).toEqual(["1:8", "1:9"]);
  });

  it("reads and writes dates of a workbook that counts from 1904", async () => {
    const book = await open({ book: { date1904: true } });
    expect(main(book)[1]?.[5]).toBe(46083 + 1462);
    book.apply({
      edits: [
        { rowIndex: 1, columnIndex: 5, value: "2026-03-10", isDate: true },
      ],
    });
    const next = await saved(book);
    expect(main(next)[1]?.[5]).toBe(46091);
    expect(next.mainSheet.cell(2, 6)?.child("v")?.text).toBe(
      String(46091 - 1462),
    );
  });
});

describe("Book: edits", () => {
  it("replaces one cell, keeps its style and every other part", async () => {
    const source = trackerBook({
      extra: [{ name: "More", cell: () => ({ v: "old", s: 2 }) }],
    });
    const book = await Book.open(source);
    expect(book.changed).toBe(false);
    book.apply({ edits: [edit(2, 8, "=1+1"), edit(2, 7, "note")] });
    expect(book.changed).toBe(true);
    const next = await saved(book);
    expect(main(next)[2]?.slice(7)).toEqual(["note", "=1+1"]);
    expect(next.mainSheet.styleAt(3, 9)).toBe(2);
    const before = readZip(source);
    readZip(await book.bytes()).forEach((e, i) => {
      if (e.name !== "xl/worksheets/sheet1.xml") expect(e).toEqual(before[i]);
    });
  });

  it("a date gets a date format on top of the cell's own style", async () => {
    const book = await open();
    book.apply({
      edits: [
        { rowIndex: 1, columnIndex: 5, value: "2026-03-09", isDate: true },
        { rowIndex: 1, columnIndex: 6, value: "2026-03-09", isDate: true },
        { rowIndex: 2, columnIndex: 5, value: "", isDate: true },
      ],
    });
    const { wb, mainSheet } = await saved(book);
    const format = (col: number) =>
      wb.styles.numberFormat(mainSheet.styleAt(2, col));
    expect([format(6), format(7)]).toEqual(["m/d/yyyy", "yyyy-mm-dd"]);
    expect(mainSheet.cell(3, 6)?.child("v")).toBeUndefined();
    expect(mainSheet.styleAt(3, 6)).toBe(1);
  });

  it("a link to the cell's old text goes with the text, any other stays", async () => {
    const o: TrackerOptions = {
      main: {
        rows: [
          ["Company", "Title", "Link"],
          ["A", "x", "https://a.example"],
          ["B", "y", "Posting"],
        ],
        after: `<hyperlinks><hyperlink ref="C2" r:id="rId1"/><hyperlink ref="C3" r:id="rId2"/></hyperlinks>`,
        rels: [
          {
            id: "rId1",
            kind: "hyperlink",
            target: "https://a.example/",
            external: true,
          },
          {
            id: "rId2",
            kind: "hyperlink",
            target: "https://b.example/",
            external: true,
          },
        ],
      },
    };
    const book = await open(o);
    book.apply({ edits: [edit(1, 2, "https://c.example"), edit(2, 2, "P")] });
    const links = (await saved(book)).mainSheet.frame.child("hyperlinks");
    expect(links?.children.map((h) => h.attr("ref"))).toEqual(["C3"]);
    const only = await open({
      main: {
        ...o.main,
        after: `<hyperlinks><hyperlink ref="C2" r:id="rId1"/></hyperlinks>`,
      },
    });
    only.apply({ edits: [edit(1, 2, "")] });
    expect((await saved(only)).mainSheet.frame.child("hyperlinks")).toBe(
      undefined,
    );
  });

  it("writing over one cell of a shared formula keeps the others", async () => {
    const book = await open({
      extra: [
        {
          name: "Sum",
          cell: (r) => ({
            f:
              r === 2
                ? `<f t="shared" ref="I2:I5" si="0">E2+1</f>`
                : `<f t="shared" si="0"/>`,
            v: 1,
          }),
        },
      ],
    });
    book.apply({ edits: [edit(1, 8, "text")] });
    const sheet = (await saved(book)).mainSheet;
    expect([3, 4, 5].map((r) => sheet.cell(r, 9)?.child("f")?.text)).toEqual([
      "E3+1",
      "E4+1",
      "E5+1",
    ]);
  });
});

describe("Book: a change in steps", () => {
  it("reads the rows as they were before it, also after a step wrote", async () => {
    const book = await open();
    let read: unknown;
    book.edit(() => {
      const { prefix } = book.mainSheet;
      book.mainSheet.setCell(2, 1, cellXml(prefix, "A2", 0, "Initrode"));
      read = main(book)[1]?.[0];
    });
    expect(read).toBe("Globex");
    expect(main(book)[1]?.[0]).toBe("Initrode");
  });
});

describe("Book: My details", () => {
  it("seeding a blank tab leaves a formula that shows nothing where the seed has nothing", async () => {
    const waiting = { f: `T("")`, v: "" };
    const book = await open({
      tabs: [
        {
          name: DETAILS_TITLE,
          rows: [
            [null, null],
            [null, waiting],
            [null, waiting],
          ],
        },
      ],
    });
    const table = [
      ["Name", "Value"],
      ["Email", ""],
      ["Phone", "1"],
    ];
    book.apply({ details: { kind: "seed", table } });
    const next = await saved(book);
    const sheet = next.wb.sheet(must(next.details).path);
    // One waits still; the other had to give way to what the seed says.
    expect([2, 3].map((row) => sheet.cell(row, 2)?.child("f")?.text)).toEqual([
      `T("")`,
      undefined,
    ]);
    expect(next.doc.tables.details?.[2]).toEqual(["Phone", "1"]);
  });
});

describe("Book: rows", () => {
  it("a new job goes below the last one with the styles of the first", async () => {
    const book = await open({
      extra: [{ name: "Pay", cell: () => ({ v: 1, s: 3 }) }],
      main: { rowAttrs: { 2: `ht="40" customHeight="1"` } },
    });
    book.apply({ newRow: [...NEW, ""] });
    const next = await saved(book);
    expect(next.lastRow).toBe(6);
    expect(main(next)[5]).toEqual([
      "Umbrella",
      "Researcher",
      "",
      "Saved",
      46090,
    ]);
    expect([5, 6, 9].map((c) => next.mainSheet.styleAt(6, c))).toEqual([
      1, 1, 3,
    ]);
    expect(next.mainSheet.text).toContain(`<row r="6">`);
  });

  it("the first job takes the styles of the columns", async () => {
    const book = await open({
      jobs: [],
      main: {
        rows: [["Company", "Title", "Added on"]],
        before: `<cols><col min="3" max="3" width="9" style="1"/></cols>`,
        after: `<autoFilter ref="A1:C1"/>`,
      },
    });
    book.apply({ newRow: ["A", "", "2026-03-09"] });
    const { mainSheet } = await saved(book);
    expect(mainSheet.styleAt(2, 3)).toBe(1);
    expect(mainSheet.frame.child("autoFilter")?.attr("ref")).toBe("A1:C2");
  });

  it("formulas filled down below the last job serve the new one", async () => {
    const book = await open({
      main: {
        rows: [
          ["Company", "Title", "Len"],
          ["A", "x", { f: "LEN(A2)", v: 1 }],
          [null, null, { f: `IF(A3="","",LEN(A3))`, v: "" }],
          [null, null, { f: `IF(A4="","",LEN(A4))`, v: "" }],
        ],
      },
    });
    expect(book.lastRow).toBe(2);
    book.apply({ newRow: ["B", "y", ""] });
    const next = await saved(book);
    expect(main(next)[2]).toEqual(["B", "y"]);
    expect(next.mainSheet.cell(3, 3)?.child("f")?.text).toBe(
      `IF(A3="","",LEN(A3))`,
    );
  });

  it("moves rows by an order", async () => {
    const book = await open();
    book.move([3, 0, 1, 2]);
    expect(main(book).map((r) => r[0])).toEqual([
      "Company",
      "Initech",
      "Globex",
      "Acme",
      "Hooli",
    ]);
    expect(main(await saved(book))).toEqual(main(book));
  });
});

describe("Book: header and side tabs", () => {
  it("adds columns with the look of the last header cell", async () => {
    const book = await open({
      main: {
        rows: [
          ["Company", { v: "Title", s: 2 }],
          ["A", "x"],
        ],
      },
    });
    book.apply({ header: ["Company", "Title", "Link"] });
    const next = await saved(book);
    expect(main(next)[0]).toEqual(["Company", "Title", "Link"]);
    expect(next.mainSheet.styleAt(1, 3)).toBe(2);
  });

  it("writes only side cells that differ, and category colours as fills", async () => {
    const book = await open();
    const statuses = book.doc.tables.statuses.map((r) => [...r]);
    statuses.push(["Ghosted", "Closed"]);
    const categories = categoriesTable([
      ...SEED_CATEGORIES,
      { name: "New", color: "#123456", meaning: "m" },
    ]);
    book.apply({ sides: { statuses, categories } });
    const next = await saved(book);
    expect(next.doc.tables.statuses).toEqual(statuses);
    expect(next.doc.tables.categories.at(-1)).toEqual(["New", "#123456", "m"]);
    const xml = must(
      unzip(await book.bytes()).get("xl/worksheets/sheet3.xml"),
    ).toString();
    expect(xml).not.toContain("#123456");
  });

  it("adds a missing tab with a frozen header", async () => {
    const book = await open({ without: ["Statuses"] });
    expect(book.sides.statuses).toBeUndefined();
    const table = statusesTable([{ label: "Saved", category: "Saved" }]);
    book.apply({ sides: { statuses: table } });
    const next = await saved(book);
    expect(next.doc.tables.statuses).toEqual(table);
    expect(next.wb.tabs.at(-1)?.title).toBe("Statuses");
    const sheet = next.wb.sheet(must(next.sides.statuses).path);
    expect(sheet.text).toContain(`state="frozen"`);
    expect(next.wb.styles.fillColor(sheet.styleAt(1, 1))).toBe("#F1F3F4");
  });

  it("works with files written in other ways", async () => {
    const ways: Partial<BookSpec>[] = [
      { inline: true },
      { prefix: true },
      { absolute: true, workbookPath: "data/wb.xml" },
      { noRefs: true },
      { noTheme: true },
    ];
    for (const way of ways) {
      const book = await open({ book: way, without: ["Settings"] });
      book.apply({
        edits: [edit(1, 0, "Changed")],
        newRow: NEW,
        sides: { settings: [["Key", "Value"]] },
      });
      book.move([4, 3, 2, 1, 0]);
      const next = await saved(book);
      expect(main(next).map((r) => r[0])).toEqual([
        "Company",
        "Umbrella",
        "Initech",
        "Hooli",
        "Acme",
        "Changed",
      ]);
    }
  });
});
