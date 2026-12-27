import { describe, expect, it } from "vitest";
import { workbookPackage, type BookSpec } from "@@/test/fakes/excel/workbook";
import { Book } from "./book";
import { Package } from "./package";

const open = (spec: BookSpec): Book => new Book(workbookPackage(spec));
const titles = (...names: string[]): BookSpec => ({
  sheets: names.map((title) => ({ title })),
});

describe("Book", () => {
  it("keeps the jobs in the tab Tracker, in any spelling, else in the first one", () => {
    expect(open(titles("Notes", " TRACKER")).main.title).toBe(" TRACKER");
    expect(open(titles("Notes", "Other")).main.title).toBe("Notes");
  });

  it("does not take the job tab for a side tab", () => {
    const book = open(titles("Settings", "Other"));
    expect(book.sideTab("Settings")).toBeUndefined();
    expect(book.sideTab("other")?.title).toBe("Other");
    expect(() => book.addTab("Settings")).toThrow(
      expect.objectContaining({ code: "SchemaInvalid" }),
    );
  });

  it("adds a tab with an ID and a part of its own", () => {
    const book = open(titles("Tracker", "Other"));
    const tab = book.addTab("Statuses");
    expect(tab.part).toBe("xl/worksheets/sheet3.xml");
    expect(book.tab("statuses")).toBe(tab);
    const again = new Book(book.pkg);
    expect(again.tabs).toEqual(book.tabs);
    expect(book.pkg.text("xl/workbook.xml")).toContain(
      '<sheet name="Statuses" sheetId="3" r:id="rId3"/></sheets>',
    );
  });

  it("adds parts in the variant of the format the file uses", () => {
    const strict = workbookPackage(titles("Tracker"));
    const TRANSITIONAL =
      /http:\/\/schemas\.openxmlformats\.org\/(officeDocument|spreadsheetml)\/2006/g;
    for (const part of strict.names()) {
      const text = strict.text(part) ?? "";
      strict.setText(
        part,
        text.replace(TRANSITIONAL, "http://purl.oclc.org/ooxml/$1"),
      );
    }
    const book = new Book(strict);
    const tab = book.addTab("Statuses");
    book.styles.header();
    expect(book.tabs).toHaveLength(2);
    expect(strict.root(tab.part).attr("xmlns")).toBe(
      "http://purl.oclc.org/ooxml/spreadsheetml/main",
    );
    for (const part of strict.names())
      expect(strict.text(part)).not.toMatch(TRANSITIONAL);
  });

  it("reads shared strings and the date system", () => {
    const book = open({
      ...titles("Tracker"),
      workbookPr: '<workbookPr date1904="1"/>',
      parts: {
        "xl/sharedStrings.xml": [
          "x",
          "<sst><si><t>one</t></si><si><r><t>t</t></r><r><t>wo</t></r></si></sst>",
        ],
      },
      rels: { s: ["sharedStrings", "/xl/sharedStrings.xml"] },
    });
    expect(book.strings).toEqual(["one", "two"]);
    expect(book.date1904).toBe(true);
    expect(open(titles("Tracker")).date1904).toBe(false);
  });

  it.each([
    ["no workbook", {}],
    [
      "a Word document",
      {
        "_rels/.rels":
          '<Relationships><Relationship Id="a" Type="x/officeDocument" Target="word/document.xml"/></Relationships>',
        "word/document.xml": "<document/>",
      },
    ],
  ])("refuses a package with %s", (_, parts) => {
    expect(() => new Book(Package.create(parts))).toThrow(
      expect.objectContaining({ code: "FileUnreadable" }),
    );
  });

  it("refuses a workbook without a readable tab", () => {
    expect(() => open(titles())).toThrow(
      expect.objectContaining({ code: "FileUnreadable" }),
    );
  });
});
