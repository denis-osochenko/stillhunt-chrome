/**
 * The writes of the Excel backend (excel HLD §5): an op's cells and new row on
 * the tracker tab, side tabs where their text differs, the header, and the
 * look (colour rules and dropdowns) when it is out of date.
 */
import {
  categoriesNamesTable,
  SEED_CATEGORIES,
  CATEGORIES_TITLE,
} from "@/tracker/categories";
import { formattingVersion, headerWidth, ruleSpecs } from "@/tracker/colors";
import { columnLetter, compactRuleFormula } from "@/tracker/formulas";
import { localDateToSerial } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import { parseSettings, SETTINGS_TITLE, STATUSES_TITLE } from "@/tracker/tabs";
import type { LocalDate } from "@/tracker/types";
import { TrackerError } from "@/errors";
import * as ops from "../ops/table-ops";
import type { TrackerDocument } from "../ops/table-ops";
import { isBlankTable, seededSettings } from "../ops/settings-ops";
import { DATE_1904_OFFSET } from "./document";
import type { Sheet } from "./book/sheet";
import type { Workbook } from "./book/workbook";
import { fileError } from "./errors";
import {
  ourRules,
  paintCategories,
  replaceRules,
  styleHeader,
  syncCategoryDropdown,
  syncStatusDropdown,
} from "./rules";

export const FORMULA_MESSAGE = "This cell holds a formula in the file.";
export const TYPED_MESSAGE =
  "This cell holds a number or a date in the file. Edit it there.";

const TITLES = {
  statuses: STATUSES_TITLE,
  settings: SETTINGS_TITLE,
  categories: CATEGORIES_TITLE,
} as const;
export type SideTab = keyof typeof TITLES;

const text = (c: Cell | undefined): string => String(c ?? "").trim();
const isLocalDate = (v: unknown): v is LocalDate =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Runs one step of the workbook layer: a failure that is not ours becomes FileUnreadable (excel HLD §5.1). */
export async function step<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof TrackerError) throw inFile(e);
    const err = fileError("FileUnreadable");
    err.cause = e;
    throw err;
  }
}

/** The refusals of a formula or typed cell name the file, not the sheet. */
function inFile(e: TrackerError): TrackerError {
  if (e.code === "FormulaCell")
    return new TrackerError(e.code, FORMULA_MESSAGE);
  if (e.code === "TypedCell") return new TrackerError(e.code, TYPED_MESSAGE);
  return e;
}

/** A value of a date cell as the file stores it: a serial in the workbook's date system. */
function fileDate(book: Workbook, value: Cell): Cell {
  if (!isLocalDate(value)) return value;
  const serial = localDateToSerial(value);
  return book.date1904 ? serial - DATE_1904_OFFSET : serial;
}

/** Writes an op's cells on the tracker tab, before its rows move; date edits take the date format. */
export function writeEdits(
  book: Workbook,
  edits: readonly ops.CellEdit[],
  linkColumn?: number,
): void {
  const main = book.main();
  for (const e of edits) {
    if (e.isDate) {
      main.set(
        e.rowIndex,
        e.columnIndex,
        fileDate(book, e.value),
        book.styles.withDateFormat(main.styleAt(e.rowIndex, e.columnIndex)),
      );
    } else {
      main.set(
        e.rowIndex,
        e.columnIndex,
        e.value,
        undefined,
        e.columnIndex === linkColumn,
      );
    }
  }
}

/**
 * A new row's cells at `row0`, each in its column's style; the date columns
 * take their dates as serials in the date format.
 */
export function writeNewRow(
  book: Workbook,
  row0: number,
  cells: readonly Cell[],
  styles: readonly number[],
  dateCols: readonly number[],
): void {
  const main = book.main();
  cells.forEach((value, c) => {
    const style = styles[c] ?? 0;
    if (dateCols.includes(c))
      main.set(
        row0,
        c,
        fileDate(book, value),
        book.styles.withDateFormat(style),
      );
    else main.set(row0, c, value, style);
  });
}

/** The cells of a side tab whose trimmed text differs; column B of Categories is never written. */
function changedCells(
  tab: SideTab,
  before: Cell[][],
  after: Cell[][],
): [number, number][] {
  const out: [number, number][] = [];
  after.forEach((row, r) => {
    const old = before[r] ?? [];
    const width = Math.max(row.length, old.length);
    for (let c = 0; c < width; c++) {
      if (tab === "categories" && c === 1 && r > 0) continue;
      if (text(row[c]) !== text(old[c])) out.push([r, c]);
    }
  });
  return out;
}

/** A missing side tab, added with the header style, and for Categories the seed fills (side-tabs.ts). */
function addTab(book: Workbook, tab: SideTab, after: Cell[][]): Sheet {
  const sheet = book.addSheet(TITLES[tab]);
  styleHeader(book, sheet, after[0]?.length || 1);
  // The Status dropdown reads Categories: it is added first (side-tabs.ts), so the file never points at a missing tab.
  if (tab === "statuses") {
    if (book.tab(CATEGORIES_TITLE) === undefined)
      writeTab(book, "categories", [], categoriesNamesTable());
    syncCategoryDropdown(book, true);
  }
  return sheet;
}

/** Writes a side tab's new table where its text differs; a missing tab is added first. */
export function writeTab(
  book: Workbook,
  tab: SideTab,
  before: Cell[][],
  after: Cell[][],
): void {
  const changes = changedCells(tab, before, after);
  if (changes.length === 0) return;
  const sheet = book.tab(TITLES[tab]) ?? addTab(book, tab, after);
  // A blank Categories tab gets the seed fills with its names: the colour rules read them (side-tabs.ts).
  if (tab === "categories" && isBlankTable(before))
    paintCategories(book, sheet, SEED_CATEGORIES);
  for (const [r, c] of changes) sheet.set(r, c, after[r]?.[c] ?? "");
}

/** The header cells whose text differs; a new cell takes the style of the header cell to its left. */
export function writeHeader(
  book: Workbook,
  before: readonly Cell[],
  after: readonly Cell[],
): void {
  const main = book.main();
  after.forEach((value, c) => {
    if (text(value) === text(before[c])) return;
    const style =
      main.cell(0, c) !== undefined
        ? undefined
        : c > 0
          ? main.styleAt(0, c - 1)
          : book.styles.header();
    main.set(0, c, value, style);
  });
}

/** The side tabs that differ between two documents, written in place. */
export function writeSideTabs(
  book: Workbook,
  before: TrackerDocument,
  after: TrackerDocument,
): void {
  writeTab(book, "statuses", before.tables.statuses, after.tables.statuses);
  writeTab(
    book,
    "categories",
    before.tables.categories,
    after.tables.categories,
  );
  writeTab(book, "settings", before.tables.settings, after.tables.settings);
}

/** The document with blank Statuses, Categories and Settings replaced by their seed (excel HLD §5). */
export function seeded(doc: TrackerDocument): TrackerDocument {
  const base = ops.withSeedTabs(doc);
  const settings = isBlankTable(base.tables.settings)
    ? seededSettings()
    : base.tables.settings;
  return { ...base, tables: { ...base.tables, settings } };
}

/** Whether the Formatting version or our colour rules are out of date (excel HLD §5). */
export function formattingStale(book: Workbook, doc: TrackerDocument): boolean {
  const { schema } = ops.parseDocument(doc);
  const statusCol = schema.columns.Status;
  if (statusCol === undefined) return false;
  const version = formattingVersion(
    schema.labels,
    statusCol,
    schema.categories,
    headerWidth(doc.tables.main[0] ?? []),
  );
  if (parseSettings(doc.tables.settings).formattingVersion !== version)
    return true;
  const col = columnLetter(statusCol);
  const want = ruleSpecs(schema.labels, schema.categories).map((spec) =>
    compactRuleFormula(spec, col),
  );
  const have = ourRules(book);
  return want.some((f, i) => f !== have[i]) || have.length !== want.length;
}

/** Our colour rules, the Status dropdown and the Category dropdown, as this version writes them. */
function writeLook(book: Workbook, doc: TrackerDocument): void {
  const { schema } = ops.parseDocument(doc);
  const statusCol = schema.columns.Status as number;
  replaceRules(
    book,
    statusCol,
    headerWidth(doc.tables.main[0] ?? []),
    ruleSpecs(schema.labels, schema.categories),
  );
  syncStatusDropdown(book, statusCol, schema.statusMode);
  syncCategoryDropdown(book, false);
}

/**
 * What load and ensureFormatting write: the seeds, and when stale the
 * Formatting version and the look. Writes nothing when all is in place.
 * Returns the tidied document.
 */
export function tidy(book: Workbook, stored: TrackerDocument): TrackerDocument {
  const base = seeded(stored);
  const stale = formattingStale(book, base);
  const doc = stale ? ops.ensureFormatting(base) : base;
  writeSideTabs(book, stored, doc);
  if (stale) writeLook(book, doc);
  return doc;
}
