/**
 * Writing the tracker's formatting and side tabs into a workbook (HLD §6.1):
 * the colour rules, the dropdowns, the three side tables (the Categories tab's
 * colour column is a cell fill, never text) and the ops' cell edits, with
 * LocalDate values on date cells written as serials.
 */
import { CATEGORIES_TITLE, normalizeHex } from "@/tracker/categories";
import { formattingVersion, headerWidth, ruleSpecs } from "@/tracker/colors";
import { localDateToSerial } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import { parseSettings } from "@/tracker/tabs";
import type { LocalDate } from "@/tracker/types";
import { TrackerError } from "@/errors";
import { upsertSetting } from "../ops/settings-ops";
import * as ops from "../ops/table-ops";
import { addSheet, setCellValue } from "./mutate";
import { ensureDateStyle, solidFillXfIndex } from "./styles";
import { rewriteColorRules, setListDropdown } from "./sheetfmt";
import { cellEl, markDirty, type XlSheet, type Xlsx } from "./xlsx";
import { removeAttr, setAttr } from "./xml";
import {
  SETTINGS_TITLE,
  STATUSES_TITLE,
  writeTableDiff,
  type WorkbookState,
} from "./workbook";

const SIDE_TITLES: Record<"statuses" | "settings" | "categories", string> = {
  statuses: STATUSES_TITLE,
  settings: SETTINGS_TITLE,
  categories: CATEGORIES_TITLE,
};

export const isLocalDate = (v: unknown): v is LocalDate =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Writes the ops edits: LocalDate values on date cells become serials with a date format. */
export function writeEdits(
  book: Xlsx,
  sheet: XlSheet,
  edits: ops.CellEdit[],
): void {
  for (const e of edits) {
    const row = e.rowIndex + 1;
    if (e.isDate && isLocalDate(e.value)) {
      setCellValue(book, sheet, row, e.columnIndex, localDateToSerial(e.value));
      ensureDateStyle(book, sheet, row, e.columnIndex);
    } else {
      setCellValue(book, sheet, row, e.columnIndex, e.value);
    }
  }
}

/**
 * Writes a table's name and meaning columns by diff. The colour column B is
 * never text: reading it comes from the cells' fills (HLD §6.1), so it is
 * written as the fill of the same colour.
 */
function writeCategories(
  book: Xlsx,
  sheet: XlSheet,
  before: Cell[][],
  after: readonly (readonly Cell[])[],
): void {
  const names = (t: readonly (readonly Cell[])[]): Cell[][] =>
    t.map((r, i) =>
      i === 0
        ? [r[0] ?? "", r[1] ?? "", r[2] ?? ""]
        : [r[0] ?? "", "", r[2] ?? ""],
    );
  writeTableDiff(book, sheet, before, names(after));
  for (let i = 1; i < after.length; i++) {
    const hex = normalizeHex(String(after[i]?.[1] ?? ""));
    setCellValue(book, sheet, i + 1, 1, null);
    const cell = cellEl(book, sheet, i + 1, 1);
    if (cell === null) continue;
    if (hex === null) removeAttr(cell, "s");
    else setAttr(cell, "s", String(solidFillXfIndex(book, hex)));
    markDirty(book, sheet.path);
  }
}

/** Writes a side tab's table, adding the tab when the table asks for one. */
export function writeSide(
  state: WorkbookState,
  key: "statuses" | "settings" | "categories",
  table: Cell[][],
): void {
  let sheet = state.tabs[key];
  if (sheet === undefined) {
    if (table.length === 0) return;
    sheet = addSheet(state.book, SIDE_TITLES[key]);
  }
  if (key === "categories")
    writeCategories(state.book, sheet, state.doc.tables.categories, table);
  else writeTableDiff(state.book, sheet, state.doc.tables[key], table);
}

/** The colour rules and dropdowns of the tracker's formatting (HLD §6.1). */
export function formatBook(
  state: WorkbookState,
  doc: ops.TrackerDocument,
): void {
  const { schema } = ops.parseDocument(doc);
  const statusCol = schema.columns.Status;
  if (statusCol === undefined)
    throw new TrackerError(
      "SchemaInvalid",
      'The tracker has no "Status" column.',
    );
  // Stamp the version here too: the load path formats without going through
  // ops.ensureFormatting, and a file must not look stale again next read.
  const stamped: ops.TrackerDocument = {
    ...doc,
    tables: {
      ...doc.tables,
      settings: upsertSetting(
        doc.tables.settings,
        "Formatting version",
        formattingVersion(
          schema.labels,
          statusCol,
          schema.categories,
          headerWidth(doc.tables.main[0] ?? []),
        ),
      ),
    },
  };
  for (const key of ["statuses", "settings", "categories"] as const)
    writeSide(state, key, stamped.tables[key]);
  const width = headerWidth(doc.tables.main[0] ?? []);
  rewriteColorRules(
    state.book,
    state.tabs.main,
    statusCol,
    width,
    ruleSpecs(schema.labels, schema.categories),
  );
  if (parseSettings(doc.tables.settings).statusMode === "single")
    setListDropdown(
      state.book,
      state.tabs.main,
      statusCol,
      true,
      STATUSES_TITLE,
    );
  if (state.tabs.statuses !== undefined)
    setListDropdown(state.book, state.tabs.statuses, 1, true, CATEGORIES_TITLE);
}
