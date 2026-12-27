/** The Statuses, Categories and Settings tabs, and headers. */
import { SEED_CATEGORIES } from "@/tracker/categories";
import type { Cell } from "@/tracker/parse";
import { isBlankTable, type TrackerDocument } from "../ops/table-ops";
import { COLOUR_COLUMN, SIDE_TITLES, text, type SideTab } from "./tables";
import { SHEET_ORDER } from "./xlsx/sheet-order";
import type { Book, Tab } from "./xlsx/book";
import { writeValue } from "./xlsx/cell-values";
import type { XmlElement } from "./xlsx/xml";

const WIDTHS: Record<SideTab, readonly number[]> = {
  statuses: [26, 16],
  categories: [16, 10, 52],
  settings: [28, 32],
};

/** The look of a tab made here: column widths and a header that stays in view. */
export function dress(sheet: XmlElement, columns: readonly object[]): void {
  const views = sheet.make("sheetViews");
  const view = sheet.make("sheetView", { workbookViewId: 0 });
  view.children.push(
    sheet.make("pane", {
      ySplit: 1,
      topLeftCell: "A2",
      activePane: "bottomLeft",
      state: "frozen",
    }),
    sheet.make("selection", {
      pane: "bottomLeft",
      activeCell: "A2",
      sqref: "A2",
    }),
  );
  views.children.push(view);
  sheet.put(views, SHEET_ORDER);
  const cols = sheet.make("cols");
  columns.forEach((c, i) =>
    cols.children.push(
      sheet.make("col", { min: i + 1, max: i + 1, ...c, customWidth: 1 }),
    ),
  );
  sheet.put(cols, SHEET_ORDER);
}

/** Writes the cells of `after` whose text differs from `before`. A new cell looks like the one above or, in the header, beside it. */
export function writeTable(
  book: Book,
  tab: Tab,
  before: readonly Cell[][],
  after: readonly Cell[][],
): void {
  const grid = book.grid(tab);
  let changed = false;
  const newHeader = isBlankTable([before[0] ?? []]);
  after.forEach((cells, r) => {
    const old = before[r] ?? [];
    for (let c = 0; c < Math.max(cells.length, old.length); c++) {
      const value = cells[c] ?? "";
      if (text(value) === text(old[c])) continue;
      book.pkg.edit(tab.part);
      changed = true;
      const known = grid.cell(r + 1, c + 1) !== undefined;
      const cell = grid.ensure(r + 1, c + 1);
      writeValue(cell, typeof value === "number" ? value : String(value));
      if (known) continue;
      const beside = (r === 0 ? grid.cell(1, c) : grid.cell(r, c + 1))?.attr(
        "s",
      );
      if (newHeader && r === 0) cell.set("s", book.styles.header());
      else if (cell.attr("s") === undefined && r !== 1 && beside !== undefined)
        cell.set("s", beside);
    }
  });
  if (changed) grid.fitDimension();
}

/** Brings one side tab to `after`, adding the tab when it is missing. */
function writeSide(
  book: Book,
  side: SideTab,
  before: readonly Cell[][],
  after: readonly Cell[][],
): Tab {
  let tab = book.sideTab(SIDE_TITLES[side]);
  if (tab === undefined) {
    tab = book.addTab(SIDE_TITLES[side]);
    dress(
      book.pkg.edit(tab.part),
      WIDTHS[side].map((width) => ({ width })),
    );
  }
  writeTable(book, tab, before, after);
  return tab;
}

/** Brings the side tabs from `before` to `after`. The colours of categories are fills: only a seeded tab gets them. */
export function writeSideTabs(
  book: Book,
  before: TrackerDocument,
  after: TrackerDocument,
): void {
  for (const side of ["statuses", "categories", "settings"] as const) {
    const [old, next] = [before.tables[side], after.tables[side]];
    if (side !== "categories") writeSide(book, side, old, next);
    else if (isBlankTable(old) && !isBlankTable(next))
      seedCategories(book, next);
  }
}

function seedCategories(book: Book, table: readonly Cell[][]): void {
  const names = table.map((row, i) =>
    i === 0 ? row : row.map((c, col) => (col === COLOUR_COLUMN - 1 ? "" : c)),
  );
  const tab = writeSide(book, "categories", [], names);
  const grid = book.grid(tab);
  SEED_CATEGORIES.forEach(({ color }, i) => {
    if (color === null) return;
    const cell = grid.ensure(i + 2, COLOUR_COLUMN);
    cell.set("s", book.styles.withFill(Number(cell.attr("s") ?? 0), color));
  });
}
