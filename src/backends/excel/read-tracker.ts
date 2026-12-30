/** The tabs of a workbook as a `TrackerDocument` (excel HLD §4.1, excel LLD §4.4). */
import { DATE_COLUMNS, type TrackerDocument } from "../ops/table-ops";
import { typedCells } from "../ops/formula-cells";
import type { SideTab } from "../ops/tabs";
import { mapHeader } from "@/tracker/columns";
import { toLocalDate } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import { readCell } from "./ooxml/cells";
import { displayText } from "./ooxml/number-format";
import { parseArea } from "./ooxml/refs";
import { totalsBelow } from "./ooxml/totals";
import type { Workbook } from "./ooxml/workbook";
import type { Worksheet } from "./ooxml/worksheet";

/** Days between the two date systems of the format. */
export const DAYS_1904 = 1462;

const isBlank = (v: Cell | undefined): boolean => String(v ?? "").trim() === "";

/** Cells by row and column, without blank cells and rows at the end. */
function tableOf(wb: Workbook, path: string): Cell[][] {
  const table: Cell[][] = [];
  for (const { number, cells } of wb.sheet(path).eachRow()) {
    const row: Cell[] = [];
    for (const { col, el } of cells) {
      const value = readCell(el, wb.strings);
      if (isBlank(value)) continue;
      while (row.length < col - 1) row.push("");
      row[col - 1] = value;
    }
    if (row.length === 0) continue;
    while (table.length < number - 1) table.push([]);
    table[number - 1] = row;
  }
  return table;
}

/** "rowIndex:columnIndex" of the cells a formula fills, also those beside the one that holds it. */
function formulaCells(wb: Workbook, path: string): Set<string> {
  const found = new Set<string>();
  for (const { number, cells } of wb.sheet(path).eachRow())
    for (const { col, el } of cells) {
      const f = el.child("f");
      if (f === undefined) continue;
      found.add(`${number - 1}:${col - 1}`);
      const type = f.attr("t");
      const area =
        type === "array" || type === "dataTable"
          ? parseArea(f.attr("ref") ?? "")
          : null;
      if (area && area.top === area.bottom)
        for (let c = area.left; c <= area.right; c++)
          found.add(`${area.top - 1}:${c - 1}`);
    }
  return found;
}

const titleOf = (wb: Workbook, path: string): string =>
  wb.tabs.find((t) => t.path === path)?.title ?? "";

/**
 * Takes a block of totals below the jobs out of the table: behind a blank row, rows that are no
 * jobs (no title, no typed date) with a formula over the rows above.
 */
function dropTotals(
  table: Cell[][],
  formulas: ReadonlySet<string>,
  sheet: Worksheet,
  title: string,
): void {
  const { columns } = mapHeader(table[0] ?? []);
  if (columns.Title === undefined) return;
  const dates = DATE_COLUMNS.map((c) => columns[c]);
  const isJob = (row: Cell[], r: number): boolean =>
    !isBlank(row[columns.Title as number]) ||
    dates.some(
      (c) =>
        c !== undefined &&
        !formulas.has(`${r}:${c}`) &&
        (typeof row[c] === "number" || toLocalDate(row[c] ?? "") !== undefined),
    );
  // The blank row is at index `gap`: the jobs end at row `gap`.
  let lastJob = 0;
  table.forEach((row, r) => {
    if (r > 0 && isJob(row, r)) lastJob = r;
  });
  for (let gap = lastJob + 1; gap < table.length; gap++)
    if (table[gap]?.length === 0 && totalsBelow(sheet, gap, title)) {
      table.length = gap;
      while (table.length > 1 && table[table.length - 1]?.length === 0)
        table.pop();
      return;
    }
}

/** A number or boolean as the cell shows it; `row` and `col` are 0-based. */
function shown(
  wb: Workbook,
  sheet: Worksheet,
  value: Cell | undefined,
  row: number,
  col: number,
): string {
  return typeof value === "number"
    ? displayText(
        value,
        wb.styles.numberFormat(sheet.styleAt(row + 1, col + 1)),
        wb.date1904,
      )
    : value === true
      ? "TRUE"
      : "FALSE";
}

/** My details is text the user copies, so every cell reads as the file shows it. */
function detailsOf(wb: Workbook, path: string): Cell[][] {
  const sheet = wb.sheet(path);
  return tableOf(wb, path).map((row, r) =>
    row.map((v, c) => (typeof v === "string" ? v : shown(wb, sheet, v, r, c))),
  );
}

export function readTracker(
  wb: Workbook,
  main: string,
  sides: Partial<Record<SideTab, string>>,
  details?: string,
): TrackerDocument {
  const table = tableOf(wb, main);
  const formulas = formulaCells(wb, main);
  dropTotals(table, formulas, wb.sheet(main), titleOf(wb, main));
  if (wb.date1904) {
    const { columns } = mapHeader(table[0] ?? []);
    const dates = DATE_COLUMNS.map((c) => columns[c]);
    for (const row of table.slice(1))
      for (const c of dates)
        if (c !== undefined && typeof row[c] === "number")
          row[c] = row[c] + DAYS_1904;
  }
  const typed = typedCells(table);
  const sheet = wb.sheet(main);
  for (const key of typed.keys()) {
    const [r, c] = key.split(":").map(Number) as [number, number];
    typed.set(key, shown(wb, sheet, table[r]?.[c], r, c));
  }
  const side = (path: string | undefined): Cell[][] =>
    path === undefined ? [] : tableOf(wb, path);
  const categories = side(sides.categories);
  if (sides.categories !== undefined)
    // The colour is the cell's fill, whatever text it has.
    for (let i = 1; i < categories.length; i++) {
      const row = (categories[i] ??= []);
      while (row.length < 2) row.push("");
      row[1] =
        wb.styles.fillColor(wb.sheet(sides.categories).styleAt(i + 1, 2)) ?? "";
    }
  return {
    tables: {
      main: table,
      statuses: side(sides.statuses),
      settings: side(sides.settings),
      categories,
      ...(details === undefined ? {} : { details: detailsOf(wb, details) }),
    },
    rules: [],
    ...(formulas.size > 0 ? { formulas } : {}),
    ...(typed.size > 0 ? { typed } : {}),
  };
}
