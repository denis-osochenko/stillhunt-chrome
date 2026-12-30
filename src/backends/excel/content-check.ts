/**
 * Refuses a file with content whose references to jobs could not be kept (excel LLD §7). Runs at
 * every read, before anything is written.
 */
import type { Book } from "./book";
import { unsupported } from "./ooxml/error";
import { checkStrays } from "./ooxml/line/strays";
import { RowMover } from "./ooxml/move-parts";
import { RowMap, WHAT } from "./ooxml/row-map";

/** Throws `OoxmlError` `unsupported` with what the file holds; changes nothing. */
export function checkContent(book: Book): void {
  const { wb, main } = book;
  if (wb.pkg.names().some((n) => /^_xmlsignatures\//i.test(n)))
    throw unsupported(WHAT.signature);
  book.checkSideNames();
  const map = RowMap.still(book.lastRow, book.totals);
  new RowMover(wb, main, map).run();
  checkStrays(wb, main, map);
}
