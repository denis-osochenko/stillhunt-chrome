/**
 * PRD §5: formulas, charts and names keep pointing to the same jobs when rows
 * move. One walk over everything that names rows, run twice: to refuse a file
 * that cannot be kept right, and to rewrite it when rows move.
 */
import { mapHeader } from "@/tracker/columns";
import { cellFormulas } from "./formula-refs";
import type { Context, Pass } from "./formula-refs";
import { partReferences } from "./part-refs";
import type { RowMove } from "./refs";
import { sheetReferences } from "./sheet-refs";
import type { Workbook } from "./workbook";

/** The last row holding a company or title (1 when there is none). */
export function lastJobRow(book: Workbook): number {
  const table = book.table(book.main);
  const { columns } = mapHeader(table[0] ?? []);
  const cols = [columns.Company, columns.Title].filter((c) => c !== undefined);
  for (let i = table.length - 1; i > 0; i--)
    if (cols.some((c) => String(table[i]?.[c] ?? "").trim() !== ""))
      return i + 1;
  return 1;
}

async function walk(book: Workbook, pass: Pass): Promise<void> {
  const main = book.main;
  const c: Context = {
    pass,
    main: main.name.toLowerCase(),
    tabs: book.sheets.map((s) => s.name.toLowerCase()),
  };
  for (const entry of book.worksheets()) {
    const sheet = book.sheet(entry);
    cellFormulas(c, sheet, entry === main);
    sheetReferences(c, sheet, entry === main);
  }
  await partReferences(c, book);
}

/** Refuses, with a FileError, content that a save could not keep. Changes nothing. */
export const checkKeepable = (book: Workbook): Promise<void> =>
  walk(book, { last: lastJobRow(book) });

/** Moves rows of the main tab and everything that names them. */
export async function moveRows(book: Workbook, move: RowMove): Promise<void> {
  await walk(book, { last: move.last, move });
  book.sheet(book.main).move(move);
}
