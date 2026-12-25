// Writes what the shared ops decided into the workbook: cells, rows, side tabs (Excel HLD §6, §7).
import { TrackerError } from "@/errors";
import { categoriesNamesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import { localDateToSerial } from "@/tracker/dates";
import { SEED_LABELS } from "@/tracker/labels";
import type { Cell } from "@/tracker/parse";
import { statusesTable } from "@/tracker/tabs";
import {
  applyEdits,
  DATE_COLUMNS,
  isBlankTable,
  sortDocument,
  withSeedTabs,
  type CellEdit,
  type TrackerDocument,
} from "../ops/table-ops";
import { seededSettings } from "../ops/settings-ops";
import { MAX_ROW, parseArea } from "../xlsx/a1";
import { incompatibility } from "../xlsx/compat";
import { retargetLink } from "../xlsx/links";
import { FIRST_JOB, RowMap } from "../xlsx/row-map";
import { isReferredTo, moveRows } from "../xlsx/row-moves";
import type { Sheet } from "../xlsx/sheet";
import { sameName } from "../xlsx/workbook";
import { attr, childrenOf } from "../xlsx/xml";
import { SIDE_TITLES, type SideTab, type Tracker } from "./document";

/** What Excel lets one cell hold. */
const MAX_TEXT = 32_767;
const text = (c: Cell | undefined): string => String(c ?? "").trim();

function setCell(
  t: Tracker,
  row: number,
  col: number,
  value: string,
  isDate: boolean,
  style = t.main.style(row, col),
): void {
  if (value.length > MAX_TEXT)
    throw new TrackerError(
      "SchemaInvalid",
      `A cell in an Excel file holds at most ${MAX_TEXT.toLocaleString("en-US")} characters.`,
    );
  const { book, main } = t;
  const before = text(main.value(row, col));
  const { Link } = mapHeader(t.doc.tables.main[0] ?? []).columns;
  if (isDate && value !== "")
    main.set(
      row,
      col,
      localDateToSerial(value) - book.dateOffset,
      book.styles.asDate(style),
    );
  else main.set(row, col, value, style);
  retargetLink(book, main, row, col, value, {
    before,
    isLink: Link === col - 1,
  });
}

/** Where the rows stand after sorting `doc`; the order as indexes of its data rows. */
const orderOf = (doc: TrackerDocument): number[] | null =>
  sortDocument(withSeedTabs(doc)).order;

/** Sorts the jobs. Returns where the rows went. */
export function sortJobs(t: Tracker, doc = t.doc): RowMap {
  const order = orderOf(doc) ?? [];
  const map = new RowMap(
    t.last,
    order.map((i) => i + FIRST_JOB),
  );
  moveRows(t.book, t.main, map);
  return map;
}

/** Writes cells of jobs, then sorts when asked. A date that is a formula stays one. */
export function writeEdits(
  t: Tracker,
  edits: readonly CellEdit[],
  resort: boolean,
): RowMap {
  const kept = edits.filter(
    (e) => !(e.isDate && t.doc.formulas?.has(`${e.rowIndex}:${e.columnIndex}`)),
  );
  for (const e of kept)
    setCell(t, e.rowIndex + 1, e.columnIndex + 1, e.value, e.isDate);
  return resort ? sortJobs(t, applyEdits(t.doc, kept)) : new RowMap(t.last);
}

/** The most frequent style of a column in the last jobs, so that a new row looks like its neighbours. */
function usualStyle(main: Sheet, last: number, col: number): number {
  const seen = new Map<number, number>();
  for (let r = last; r >= FIRST_JOB && r > last - 5; r--)
    if (main.hasCell(r, col)) {
      const s = main.style(r, col);
      seen.set(s, (seen.get(s) ?? 0) + 1);
    }
  const [best] = [...seen].sort((a, b) => b[1] - a[1]);
  return best?.[0] ?? main.style(MAX_ROW, col);
}

/** Whether the row below the jobs can become a job: it is empty and nothing refers to it as something else. */
function canTake(t: Tracker, row: number): boolean {
  if (t.main.filledRows().includes(row)) return false;
  const merged = childrenOf(t.main.root, "mergeCells")
    .flatMap((list) => childrenOf(list, "mergeCell"))
    .some((c) => {
      const a = parseArea(attr(c, "ref") ?? "");
      return a !== null && a.r1 <= row && row <= a.r2;
    });
  return (
    !merged &&
    !isReferredTo(t.book, t.main, row) &&
    incompatibility(t.book, t.main, row) === null
  );
}

/** Adds a job. `after`: the document with the job as its first data row. Returns its row. */
export function insertJob(t: Tracker, after: TrackerDocument): number {
  const { book, main, last } = t;
  const dateCols = dateColumns(after.tables.main[0] ?? []);
  const cells = after.tables.main[1] ?? [];
  const row = last + 1;
  const free = canTake(t, row);
  const width = Math.max(cells.length, ...main.columnsOf(last));
  const styles = Array.from({ length: width }, (_, i) => {
    const prepared =
      free && main.hasCell(row, i + 1) ? main.style(row, i + 1) : 0;
    return prepared || usualStyle(main, last, i + 1);
  });
  if (free) main.dropRow(row);
  const count = after.tables.main.length - 1;
  const order = orderOf(after) ?? Array.from({ length: count }, (_, i) => i);
  const map = new RowMap(
    last,
    order.map((i) => (i === 0 ? ("new" as const) : i - 1 + FIRST_JOB)),
    free ? 0 : 1,
  );
  moveRows(book, main, map);
  const at = order.indexOf(0) + FIRST_JOB;
  styles.forEach((style, i) => {
    const value = String(cells[i] ?? "");
    if (value !== "") setCell(t, at, i + 1, value, dateCols.includes(i), style);
    else if (style !== 0) main.setStyle(at, i + 1, style);
  });
  return at;
}

/** Writes the cells of `table` that differ from `before`; every other cell stays as it is. */
function writeDiff(
  sheet: Sheet,
  before: readonly Cell[][],
  table: readonly Cell[][],
  style?: number,
): void {
  table.forEach((line, r) => {
    const old = before[r] ?? [];
    for (let c = 0; c < Math.max(line.length, old.length); c++)
      if (text(line[c]) !== text(old[c]))
        sheet.set(r + 1, c + 1, line[c] ?? "", style);
  });
}

/** Column widths of the side tabs, in characters. */
const SIDE_WIDTHS: Record<SideTab, number[]> = {
  statuses: [26, 16],
  categories: [16, 10, 56],
  settings: [28, 48],
};

/** Brings a side tab to `table`; a missing tab is added with our header. */
export function writeSide(
  t: Tracker,
  tab: SideTab,
  table: readonly Cell[][],
): Sheet {
  const { book } = t;
  let sheet = t.side[tab];
  if (!sheet) {
    const title = SIDE_TITLES[tab];
    if (book.tabs().some((s) => sameName(s.name, title)))
      throw new TrackerError(
        "SchemaInvalid",
        `The file's only tab is named “${title}”. Give it another name first.`,
      );
    sheet = book.addSheet(title);
    sheet.setColumns(SIDE_WIDTHS[tab].map((width) => ({ width })));
    writeDiff(sheet, [], table.slice(0, 1), book.styles.header());
  }
  const before = t.side[tab] ? t.doc.tables[tab] : table.slice(0, 1); // the header just written
  writeDiff(sheet, before, table);
  return sheet;
}

/** Adds the Categories tab when it is missing or blank: seed names, with the colours as fills. */
export function seedCategories(t: Tracker): void {
  if (!isBlankTable(t.doc.tables.categories)) return;
  const sheet = writeSide(t, "categories", categoriesNamesTable());
  SEED_CATEGORIES.forEach(({ color }, i) => {
    if (color === null) return;
    const style = sheet.style(i + 2, 2);
    sheet.setStyle(i + 2, 2, t.book.styles.asFilled(style, color));
  });
}

/** Adds what a tracker needs on its side tabs: missing or blank ones get the seed (initial PRD §6). */
export function seedSideTabs(t: Tracker): void {
  if (isBlankTable(t.doc.tables.statuses))
    writeSide(t, "statuses", statusesTable(SEED_LABELS));
  seedCategories(t);
  if (isBlankTable(t.doc.tables.settings))
    writeSide(t, "settings", seededSettings());
}

/** Adds the header cells of `header` that the main tab lacks, in the look of its other headers. */
export function writeHeader(t: Tracker, header: readonly Cell[]): void {
  const { book, main } = t;
  const before = main.table(1)[0] ?? [];
  const blank = before.every((c) => text(c) === "");
  let like = blank ? book.styles.header() : 0;
  header.forEach((value, i) => {
    if (text(value) === text(before[i])) {
      if (text(value) !== "") like = main.style(1, i + 1);
      return;
    }
    main.set(1, i + 1, value, like);
  });
}

/** 0-based columns of the dates. */
export function dateColumns(header: readonly Cell[]): number[] {
  const { columns } = mapHeader([...header]);
  return DATE_COLUMNS.map((c) => columns[c]).filter((i) => i !== undefined);
}
