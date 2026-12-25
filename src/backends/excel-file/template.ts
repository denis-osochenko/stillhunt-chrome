/**
 * A new tracker workbook: the four tabs of a tracker with their seed rows, the
 * look, the rules and the dropdowns (excel HLD §4). The bare parts are written
 * as text, then opened and filled through the same layers that edit a file.
 */
import {
  categoriesNamesTable,
  CATEGORIES_TITLE,
  SEED_CATEGORIES,
} from "@/tracker/categories";
import { formattingVersion, headerWidth, ruleSpecs } from "@/tracker/colors";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import { settingsTable, statusesTable, STATUSES_TITLE } from "@/tracker/tabs";
import type { StatusMode } from "@/tracker/types";
import { deflateEntry, writeZip } from "./container/zip";
import { Workbook } from "./book/workbook";
import type { Sheet } from "./book/sheet";
import {
  paintCategories,
  replaceRules,
  STATUS_COLUMN,
  styleHeader,
  syncCategoryDropdown,
  syncStatusDropdown,
} from "./rules";
import {
  contentTypes,
  CORE_XML,
  APP_XML,
  emptySheetXml,
  NEW_TABS,
  rootRels,
  STYLES_XML,
  THEME_XML,
  workbookRels,
  workbookXml,
} from "./template-parts";

const enc = new TextEncoder();

/** Column widths in characters, by tab title, then by column (1-based min and max). */
const WIDTHS: Record<string, number[]> = {
  Tracker: [28, 36, 40, 24, 14, 14, 16, 50],
  [STATUSES_TITLE]: [28, 16],
  [CATEGORIES_TITLE]: [18, 12, 50],
  Settings: [26, 36],
};

/** Date columns of the Tracker tab (0-based): Added on and Updated on. */
const DATE_COLUMNS = [4, 5];

/** The bare package as text: every part of a new file except the cells. */
function bareParts(): Record<string, string> {
  const sheets: Record<string, string> = {};
  for (const t of NEW_TABS) sheets[t.part] = emptySheetXml();
  return {
    "[Content_Types].xml": contentTypes(),
    "_rels/.rels": rootRels(),
    "docProps/core.xml": CORE_XML,
    "docProps/app.xml": APP_XML,
    "xl/workbook.xml": workbookXml(),
    "xl/_rels/workbook.xml.rels": workbookRels(),
    "xl/styles.xml": STYLES_XML,
    "xl/theme/theme1.xml": THEME_XML,
    ...sheets,
  };
}

async function archive(parts: Record<string, string>): Promise<Uint8Array> {
  const entries = [];
  for (const [name, text] of Object.entries(parts)) {
    entries.push(await deflateEntry(name, enc.encode(text)));
  }
  return writeZip(entries);
}

/** Writes the non-empty values of a table from the top left cell. */
function writeTable(
  sheet: Sheet,
  table: readonly (readonly (string | null)[])[],
): void {
  table.forEach((row, r) =>
    row.forEach((value, c) => {
      if (value !== null && value !== "") sheet.set(r, c, value);
    }),
  );
}

/** Column widths, and the date format on the date columns of the Tracker tab. */
function setColumns(book: Workbook, sheet: Sheet, title: string): void {
  const widths = WIDTHS[title] ?? [];
  const dateStyle = book.styles.withDateFormat(0);
  const cols = widths.map((width, i) => {
    const attrs: Record<string, string> = {
      min: String(i + 1),
      max: String(i + 1),
      width: String(width),
      customWidth: "1",
    };
    if (title === "Tracker" && DATE_COLUMNS.includes(i))
      attrs.style = String(dateStyle);
    return sheet.el("col", attrs);
  });
  if (cols.length > 0) sheet.insertChild(sheet.el("cols", {}, cols));
}

/**
 * Makes a new tracker workbook in the given status mode. It holds no dates and
 * no user data; the Formatting version is the one the rules were written with.
 */
export async function newWorkbook(statusMode: StatusMode): Promise<Uint8Array> {
  const book = await Workbook.open(await archive(bareParts()));
  const [tracker, statuses, categories, settings] = book.sheets();
  if (!tracker || !statuses || !categories || !settings)
    throw new Error("the new workbook has no four tabs");
  const statusCol = STANDARD_COLUMNS.indexOf("Status");
  const width = headerWidth([...STANDARD_COLUMNS]);

  writeTable(tracker, [[...STANDARD_COLUMNS]]);
  writeTable(statuses, statusesTable(SEED_LABELS));
  writeTable(categories, categoriesNamesTable());
  writeTable(
    settings,
    settingsTable({
      statusMode,
      ...SEED_SETTINGS,
      formattingVersion: formattingVersion(
        SEED_LABELS,
        statusCol,
        SEED_CATEGORIES,
        width,
      ),
    }),
  );

  for (const [sheet, title] of [
    [tracker, "Tracker"],
    [statuses, STATUSES_TITLE],
    [categories, CATEGORIES_TITLE],
    [settings, "Settings"],
  ] as const) {
    styleHeader(book, sheet, sheet.table()[0]?.length ?? 1);
    setColumns(book, sheet, title);
  }
  paintCategories(book, categories, SEED_CATEGORIES);
  tracker.insertChild(tracker.el("autoFilter", { ref: "A1:H1" }));
  tracker.touch();

  syncStatusDropdown(book, STATUS_COLUMN, statusMode);
  syncCategoryDropdown(book, true);
  replaceRules(book, statusCol, width, ruleSpecs(SEED_LABELS, SEED_CATEGORIES));
  return book.save();
}
