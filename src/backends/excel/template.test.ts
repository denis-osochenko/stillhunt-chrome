import { describe, expect, it } from "vitest";
import { checkXlsx } from "@@/test/helpers/check-xlsx";
import { must } from "@@/test/helpers/must";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import { parseSettings, statusesTable } from "@/tracker/tabs";
import type { StatusMode } from "@/tracker/types";
import { Book } from "./book";
import { newTrackerBytes } from "./template";
import { tidy } from "./tidy";

const MODES: StatusMode[] = ["single", "history"];

describe.each(MODES)("a new tracker, %s mode", (mode) => {
  const make = async () => {
    const bytes = await newTrackerBytes(mode, new Date(Date.UTC(2026, 11, 22)));
    return { bytes, book: await Book.open(bytes) };
  };

  it("is a valid file with the four tabs and the seed", async () => {
    const { bytes, book } = await make();
    expect(checkXlsx(bytes)).toEqual([]);
    expect(book.wb.tabs.map((t) => t.title)).toEqual([
      "Tracker",
      "Statuses",
      "Categories",
      "Settings",
    ]);
    const { tables } = book.doc;
    expect(tables.main).toEqual([[...STANDARD_COLUMNS]]);
    expect(tables.statuses).toEqual(statusesTable(SEED_LABELS));
    expect(tables.categories).toEqual(categoriesTable(SEED_CATEGORIES));
    const settings = parseSettings(tables.settings);
    expect(settings).toMatchObject({ statusMode: mode, ...SEED_SETTINGS });
    expect(settings.formattingVersion).toMatch(/^[0-9a-f]{8}$/);
  });

  it("has header style, frozen row, filter, date columns, dropdowns and rules", async () => {
    const { book } = await make();
    const { mainSheet, wb } = book;
    expect(wb.styles.fillColor(mainSheet.styleAt(1, 1))).toBe("#F1F3F4");
    expect(wb.styles.numberFormat(mainSheet.styleAt(2, 6))).toBe("yyyy-mm-dd");
    const names = mainSheet.frame.children.map((c) => c.name);
    expect(names.filter((n) => n === "conditionalFormatting")).toHaveLength(4);
    expect(names.includes("dataValidations")).toBe(mode === "single");
    expect(mainSheet.frame.child("autoFilter")?.attr("ref")).toBe("A1:H1");
    expect(mainSheet.text).toContain(`<pane ySplit="1"`);
    const statuses = wb.sheet(must(book.sides.statuses).path);
    expect(statuses.text).toContain("Categories!$A$2:$A$6");
  });

  it("is in order: reading it writes nothing", async () => {
    const { book } = await make();
    tidy(book);
    expect(book.changed).toBe(false);
  });

  it("still is after its first job, with the filter over it", async () => {
    const { book } = await make();
    book.apply({
      newRow: ["A", "x", "", "Saved", "2026-03-01", "2026-03-01", "", ""],
    });
    tidy(book);
    const bytes = await book.bytes();
    expect(checkXlsx(bytes)).toEqual([]);
    const next = await Book.open(bytes);
    tidy(next);
    expect(next.changed).toBe(false);
    expect(next.mainSheet.frame.child("autoFilter")?.attr("ref")).toBe("A1:H2");
    expect(next.wb.root.child("definedNames")?.children[0]?.text).toBe(
      "Tracker!$A$1:$H$2",
    );
  });
});
