/**
 * A new tracker file (excel PRD §9), seeded as `createSpreadsheetBody` seeds a
 * Google sheet.
 */
import {
  CATEGORIES_TITLE,
  categoriesNamesTable,
  SEED_CATEGORIES,
} from "@/tracker/categories";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import type { StatusMode } from "@/tracker/types";
import { applyLayout, paintCategories, styleHeader } from "./layout";
import { ensureChild } from "./ooxml/parts";
import type { Sheet } from "./ooxml/sheet";
import { Workbook } from "./ooxml/workbook";
import { childrenOf, make, setAttr } from "./ooxml/xml";

/** A tab with its header style and column widths, in characters. */
function addTab(
  wb: Workbook,
  title: string,
  table: readonly (readonly string[])[],
  widths: number[],
): Sheet {
  const sheet = wb.addSheet(title);
  table.forEach((row, r) =>
    row.forEach((value, c) => sheet.set(r + 1, c, value)),
  );
  styleHeader(sheet, 0, widths.length);
  const cols = sheet.section("cols");
  widths.forEach((width, i) =>
    cols.children.push(
      make(cols, "col", {
        min: String(i + 1),
        max: String(i + 1),
        width: String(width),
        customWidth: "1",
      }),
    ),
  );
  return sheet;
}

export function newTrackerWorkbook(statusMode: StatusMode): Workbook {
  const wb = Workbook.blank();
  // The window that the frozen panes of the sheets refer to.
  const views = ensureChild(wb.parts.change(wb.path).root, "bookViews", [
    "bookViews",
    "sheets",
  ]);
  if (childrenOf(views).length === 0) {
    const view = make(views, "workbookView");
    setAttr(view, "activeTab", "0");
    views.children.push(view);
  }

  const main = addTab(
    wb,
    "Tracker",
    [STANDARD_COLUMNS],
    // Company, Title, Link, Status, Added on, Updated on, Salary, Notes
    [24, 32, 30, 24, 12, 13, 16, 40],
  );
  const statuses = addTab(wb, "Statuses", statusesTable(SEED_LABELS), [28, 18]);
  const categories = addTab(
    wb,
    CATEGORIES_TITLE,
    categoriesNamesTable(),
    [18, 10, 52],
  );
  paintCategories(categories, SEED_CATEGORIES);
  addTab(
    wb,
    "Settings",
    settingsTable({ statusMode, ...SEED_SETTINGS }),
    [28, 52],
  );

  applyLayout(
    wb,
    { main, statuses, categories },
    {
      labels: SEED_LABELS,
      categories: SEED_CATEGORIES,
      statusMode,
      statusColumn: STANDARD_COLUMNS.indexOf("Status"),
      width: STANDARD_COLUMNS.length,
    },
  );
  return wb;
}
