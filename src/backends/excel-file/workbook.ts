/**
 * The bridge between an `.xlsx` package and the pure ops layer (HLD §6.1):
 * reads a workbook into a `TrackerDocument` and writes tables back, only into
 * cells whose text differs. The tab titles mirror the Google Sheets backend,
 * so a file downloaded from a Sheet opens like any other.
 */
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { serialToLocalDate } from "@/tracker/dates";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { SchemaError } from "@/tracker/parse";
import { typedCells } from "../ops/formula-cells";
import type { TrackerDocument } from "../ops/table-ops";
import { fillHexAt, xfAt, xfIsDate } from "./styles";
import { setCellValue } from "./mutate";
import {
  cellEl,
  parsePart,
  readXlsx,
  sheetGrid,
  sheetHasFormulas,
  WORKBOOK_PART,
  type XlSheet,
  type Xlsx,
} from "./xlsx";
import { attr, childrenNamed, find, rootOf } from "./xml";

export const MAIN_TITLE = "Tracker";
export const STATUSES_TITLE = "Statuses";
export const SETTINGS_TITLE = "Settings";

/** The tracker's tabs in a workbook: the main one plus whichever side tabs exist. */
export interface WorkbookTabs {
  main: XlSheet;
  statuses?: XlSheet;
  settings?: XlSheet;
  categories?: XlSheet;
}

/** A workbook read into its package, its tabs and the ops document. */
export interface WorkbookState {
  book: Xlsx;
  tabs: WorkbookTabs;
  doc: TrackerDocument;
}

const text = (v: Cell | undefined): string => String(v ?? "").trim();

/** The sheet named like `title` (folded), or the first sheet when none matches. */
function byTitle(x: Xlsx, title: string): XlSheet | undefined {
  return (
    x.sheets.find((s) => fold(s.title) === fold(title)) ??
    x.sheets[0] ??
    undefined
  );
}

/** The tracker's tabs: the main sheet plus the side tabs, never the main one twice. */
export function findTabs(x: Xlsx): WorkbookTabs {
  const main = byTitle(x, MAIN_TITLE);
  if (main === undefined) throw new SchemaError("The workbook has no sheets.");
  const side = (title: string): XlSheet | undefined => {
    const found = x.sheets.find((s) => fold(s.title) === fold(title));
    return found !== undefined && found !== main ? found : undefined;
  };
  return {
    main,
    statuses: side(STATUSES_TITLE),
    settings: side(SETTINGS_TITLE),
    categories: side(CATEGORIES_TITLE),
  };
}

/**
 * Reads a package into its tabs and document: the raw grids of all four tabs,
 * the Categories colours from the cells' fills, the main tab's formula cells
 * and the user-column cells holding a number or boolean. Throws ZipError,
 * XlsxError or SchemaError; nothing is written.
 */
export async function readWorkbook(bytes: Uint8Array): Promise<WorkbookState> {
  const book = await readXlsx(bytes);
  const tabs = findTabs(book);
  const mainGrid = sheetGrid(book, tabs.main);
  const table = (sheet: XlSheet | undefined): Cell[][] =>
    sheet === undefined ? [] : sheetGrid(book, sheet).rows;
  const categories = table(tabs.categories);
  if (tabs.categories !== undefined)
    applyCategoryFills(book, tabs.categories, categories);
  const typed = typedCells(mainGrid.rows);
  if (typed.size > 0) applyDateDisplay(book, tabs.main, mainGrid.rows, typed);
  return {
    book,
    tabs,
    doc: {
      tables: {
        main: mainGrid.rows,
        statuses: table(tabs.statuses),
        settings: table(tabs.settings),
        categories,
      },
      rules: [],
      ...(mainGrid.formulas.size > 0 ? { formulas: mainGrid.formulas } : {}),
      ...(typed.size > 0 ? { typed } : {}),
    },
  };
}

/**
 * Replaces column B (rows 2..) of the in-memory Categories table with the hex
 * of each Color cell's fill; the cell text is never used (the Sheets backend
 * does the same, HLD §6.1).
 */
function applyCategoryFills(
  book: Xlsx,
  sheet: XlSheet,
  categories: Cell[][],
): void {
  for (let i = 1; i < categories.length; i++) {
    const row = (categories[i] ??= []);
    while (row.length < 2) row.push(null);
    row[1] = fillHexAt(book, sheet, i + 1, 1) ?? "";
  }
}

/**
 * A typed cell whose style formats dates shows its date, not the serial number
 * (board HLD §8.3); everything else keeps its raw text.
 */
function applyDateDisplay(
  book: Xlsx,
  main: XlSheet,
  rows: Cell[][],
  typed: Map<string, string>,
): void {
  for (const key of typed.keys()) {
    const [r, c] = key.split(":").map(Number);
    const cell = cellEl(book, main, (r as number) + 1, c as number);
    if (cell === null) continue;
    const s = attr(cell, "s");
    if (s === undefined) continue;
    const value = rows[r as number]?.[c as number];
    if (typeof value === "number" && xfIsDate(book, xfAt(book, Number(s))))
      typed.set(key, serialToLocalDate(value));
  }
}

/**
 * Writes each cell of `after` whose trimmed text differs from `before`; other
 * cells keep their value and style (the side-tab write of HLD §6.1). Returns
 * how many cells were written, so a caller can skip an empty save.
 */
export function writeTableDiff(
  book: Xlsx,
  sheet: XlSheet,
  before: Cell[][],
  after: readonly (readonly Cell[])[],
): number {
  let written = 0;
  after.forEach((row, r) => {
    const old = before[r] ?? [];
    const width = Math.max(row.length, old.length);
    for (let c = 0; c < width; c++) {
      if (text(row[c]) !== text(old[c])) {
        setCellValue(book, sheet, r + 1, c, row[c] ?? "");
        written++;
      }
    }
  });
  return written;
}

/**
 * Titles of the side tabs holding a cell formula. The write path writes those
 * tabs by position, so a formula there would be replaced: the file is refused
 * with the "can't keep safely" message of the PRD §4.4 instead.
 */
export function formulaSideTabs(x: Xlsx, tabs: WorkbookTabs): string[] {
  return [tabs.statuses, tabs.settings, tabs.categories]
    .filter((s): s is XlSheet => s !== undefined && sheetHasFormulas(x, s))
    .map((s) => s.title);
}

/**
 * True when any sheet of the workbook holds a cell formula (HLD §5): rows are
 * then never moved physically, so references keep pointing at the same jobs.
 */
export function hasAnyFormulas(x: Xlsx): boolean {
  return x.sheets.some((s) => sheetHasFormulas(x, s));
}

/**
 * True when the workbook defines a name of its own. Excel's `_xlnm.` names —
 * the autofilter range, print ranges — do not pin rows, so they do not count
 * (PRD §5 references).
 */
function userDefinedNames(x: Xlsx): boolean {
  const nodes = parsePart(x, WORKBOOK_PART);
  const root = nodes === null ? null : rootOf(nodes);
  const names = root === null ? null : find(root, "definedNames");
  if (names === null) return false;
  return childrenNamed(names, "definedName").some(
    (n) => !(attr(n, "name") ?? "").startsWith("_xlnm."),
  );
}

/**
 * The kinds of position-dependent content the workbook holds (HLD §5
 * "References"): cell formulas, chart parts or the workbook's own defined
 * names. A move that would break any of them is refused, not made.
 */
export function positionRefKinds(x: Xlsx): string[] {
  const kinds: string[] = [];
  if (hasAnyFormulas(x)) kinds.push("formulas");
  if ([...x.parts.keys()].some((p) => /^xl\/charts\//.test(p)))
    kinds.push("charts");
  if (userDefinedNames(x)) kinds.push("named ranges");
  return kinds;
}

/**
 * True when the workbook holds anything position-dependent: a cell formula, a
 * chart part or a defined name. The backend then refuses every move that
 * would break a reference (HLD §5 "References", PRD §5), so every reference
 * keeps pointing at the same jobs.
 */
export function hasPositionRefs(x: Xlsx): boolean {
  return positionRefKinds(x).length > 0;
}
