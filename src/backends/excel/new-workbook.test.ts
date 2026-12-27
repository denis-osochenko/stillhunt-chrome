import { describe, expect, it } from "vitest";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { parseTracker } from "@/tracker/parse";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import { newWorkbook } from "./new-workbook";
import { Workbook } from "./workbook";
import { Book } from "./xlsx/book";
import { Package } from "./xlsx/package";

const open = async (mode: "single" | "history") => {
  const bytes = await newWorkbook(mode);
  const pkg = await Package.open(bytes);
  return { bytes, pkg, book: new Book(pkg) };
};

describe("newWorkbook", () => {
  it.each(["single", "history"] as const)(
    "is a complete tracker in %s mode, with nothing left to tidy",
    async (mode) => {
      const { bytes, book } = await open(mode);
      expect(book.tabs.map((t) => t.title)).toEqual([
        "Tracker",
        "Statuses",
        "Categories",
        "Settings",
      ]);
      const w = await Workbook.open(bytes);
      const { tables } = w.doc;
      expect(tables.main).toEqual([[...STANDARD_COLUMNS]]);
      expect(tables.categories).toEqual(categoriesTable(SEED_CATEGORIES));
      const { schema } = parseTracker(tables);
      expect(schema.statusMode).toBe(mode);
      expect(schema.labels).toEqual(SEED_LABELS);
      expect(schema.settings?.defaultStatus).toBe("Saved");
      w.tidy();
      expect(w.edited).toBe(false);
    },
  );

  it("offers the labels in Status only with one status a job", async () => {
    const checks = async (mode: "single" | "history") =>
      (await open(mode)).pkg.text("xl/worksheets/sheet1.xml");
    expect(await checks("single")).toContain("Statuses!$A$2:$A$1000");
    expect(await checks("history")).not.toContain("dataValidation");
  });

  it("has a header that stays in view, a filter and dates that look like dates", async () => {
    const { book, pkg } = await open("single");
    for (const tab of book.tabs) {
      const sheet = pkg.root(tab.part);
      const pane = sheet.first("sheetViews")?.first("sheetView")?.first("pane");
      expect([pane?.attr("ySplit"), pane?.attr("state")]).toEqual([
        "1",
        "frozen",
      ]);
      for (const cell of book.grid(tab).row(1).values())
        expect(book.styles.fill(Number(cell.attr("s")))).toBe("#F1F3F4");
    }
    const main = pkg.root(book.main.part);
    expect(main.first("autoFilter")?.attr("ref")).toBe("A1:H1");
    const added = book.grid(book.main).ensure(2, 5);
    expect(book.styles.numberFormat(Number(added.attr("s")))).toBe(
      "yyyy-mm-dd",
    );
    expect(pkg.text("xl/worksheets/sheet2.xml")).toContain(
      "Categories!$A$2:$A$1000",
    );
  });
});
