/**
 * The tracker document of an Excel workbook (excel HLD §5): the tables with
 * dates as serial numbers of the 1900 system, the formula cells, and the typed
 * cells with the text the file shows.
 */
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import type { Cell } from "@/tracker/parse";
import { SETTINGS_TITLE, STATUSES_TITLE } from "@/tracker/tabs";
import { typedCells } from "../ops/formula-cells";
import { DATE_COLUMNS, type TrackerDocument } from "../ops/table-ops";
import type { Sheet } from "./book/sheet";
import type { Workbook } from "./book/workbook";
import { formatNumber } from "./format/number-format";

/** Days between the 1904 and the 1900 date systems (excel HLD §5). */
export const DATE_1904_OFFSET = 1462;

function tableOf(book: Workbook, title: string): Cell[][] {
  return book.tab(title)?.table() ?? [];
}

/** Categories column B holds each row's fill as "#RRGGBB" ("" for none); the cell text is never read. */
function categoriesOf(book: Workbook): Cell[][] {
  const sheet = book.tab(CATEGORIES_TITLE);
  if (!sheet) return [];
  const table = sheet.table();
  for (let r = 1; r < table.length; r++) {
    const row = (table[r] ??= []);
    while (row.length < 2) row.push(null);
    row[1] = book.styles.fillHex(sheet.styleAt(r, 1)) ?? "";
  }
  return table;
}

/**
 * The date cells as the table reads them: a 1904-system serial moves to the 1900
 * system by DATE_1904_OFFSET, and a text date keeps its day without the time that
 * Strict OOXML writes after it (`2026-12-01T00:00:00`).
 */
function readDates(book: Workbook, table: Cell[][]): void {
  const { columns } = mapHeader(table[0] ?? []);
  const dateCols = DATE_COLUMNS.map((c) => columns[c]).filter(
    (i): i is number => i !== undefined,
  );
  for (const row of table.slice(1))
    for (const c of dateCols) {
      const v = row[c];
      if (typeof v === "number" && book.date1904) row[c] = v + DATE_1904_OFFSET;
      else if (typeof v === "string")
        row[c] = v.replace(/^(\d{4}-\d{2}-\d{2})T.*$/, "$1");
    }
}

/** The text each typed cell shows: its number in its format, or TRUE / FALSE. */
function typedText(
  book: Workbook,
  main: Sheet,
  table: Cell[][],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const key of typedCells(table).keys()) {
    const [r = 0, c = 0] = key.split(":").map(Number);
    const v = table[r]?.[c];
    const shown =
      typeof v === "number"
        ? formatNumber(
            v,
            book.styles.formatCode(main.styleAt(r, c)),
            book.date1904,
          )
        : v === true
          ? "TRUE"
          : "FALSE";
    out.set(key, shown);
  }
  return out;
}

/** The tracker's tables of an open workbook, as the table operations read them. */
export function readDocument(book: Workbook): TrackerDocument {
  const main = book.main();
  const table = main.table();
  readDates(book, table);
  return {
    tables: {
      main: table,
      statuses: tableOf(book, STATUSES_TITLE),
      settings: tableOf(book, SETTINGS_TITLE),
      categories: categoriesOf(book),
    },
    rules: [],
    formulas: main.formulas(),
    typed: typedText(book, main, table),
  };
}
