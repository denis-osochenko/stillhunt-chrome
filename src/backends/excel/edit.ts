/** Table changes put into the workbook's cells (excel LLD §4). */
import type { Cell } from "@/tracker/parse";
import { localDateToSerial } from "@/tracker/dates";
import type { LocalDate } from "@/tracker/types";
import type { CellEdit } from "../ops/table-ops";
import { isDateFormat } from "./ooxml/number-format";
import type { RowMove } from "./ooxml/refs";
import type { Sheet } from "./ooxml/sheet";

const DATE_FORMAT = "yyyy-mm-dd";
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A date goes in as its serial number; a cell the user formatted as a date keeps that format. */
export function setDate(
  sheet: Sheet,
  row: number,
  col: number,
  value: Cell,
): void {
  if (typeof value !== "string" || !LOCAL_DATE.test(value))
    return sheet.set(row, col, value);
  const dated = isDateFormat(sheet.formatOf(row, col));
  sheet.set(
    row,
    col,
    localDateToSerial(value as LocalDate),
    dated ? undefined : { numberFormat: DATE_FORMAT },
  );
}

export function applyCellEdits(sheet: Sheet, edits: readonly CellEdit[]): void {
  for (const e of edits) {
    if (e.isDate) setDate(sheet, e.rowIndex + 1, e.columnIndex, e.value);
    else sheet.set(e.rowIndex + 1, e.columnIndex, e.value);
  }
}

/** Writes the cells of `after` that differ from `before`; answers whether there were any. */
export function writeTable(
  sheet: Sheet,
  before: Cell[][],
  after: Cell[][],
): boolean {
  let changed = false;
  after.forEach((row, r) =>
    row.forEach((value, c) => {
      if (String(before[r]?.[c] ?? "") === String(value ?? "")) return;
      sheet.set(r + 1, c, value);
      changed = true;
    }),
  );
  return changed;
}

/**
 * The move that puts rows in `order` (as tracker/sort.ts gives it, new row
 * included at index 0 when `inserted`); null when nothing moves.
 */
export function rowMove(
  sheet: string,
  lastJob: number,
  order: readonly number[] | null,
  inserted: 0 | 1 = 0,
): RowMove | null {
  if (order === null && inserted === 0) return null;
  const position = new Map(order?.map((from, at) => [from, at]));
  return {
    sheet,
    lastJob,
    inserted,
    to: (row) => {
      const from = row - 2 + inserted;
      return (position.get(from) ?? from) + 2;
    },
  };
}
