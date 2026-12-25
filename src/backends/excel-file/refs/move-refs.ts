/**
 * Moves the job rows of the main tab through the whole workbook (excel HLD §4.1).
 * `checkRows` runs the same plan as `moveRows` with the identity map and writes
 * nothing, so a file that would be refused is refused before anything changes.
 */
import { RowMap } from "./row-map";
import { MAX_ROW } from "./a1";
import { unsupported } from "../errors";
import type { Workbook } from "../book/workbook";
import { makeCtx, mentions, type Ctx } from "./plan";
import { planFormulas } from "./shared-formulas";
import { planAreas, planRules, planTables } from "./sheet-ranges";
import { planLinks, planNotes } from "./links-and-comments";
import {
  planCalcChain,
  planCharts,
  planControls,
  planNames,
  planPivots,
} from "./names-and-charts";
import type { Sheet } from "../book/sheet";

/** The last job row: the last non-blank row of the main tab (row 1 when there are none). */
function lastJobRow(book: Workbook): number {
  return Math.max(1, book.main().table().length);
}

/** Refuses the file, with the reason, when a row move would lose or change a reference. */
export function checkRows(book: Workbook): void {
  planAll(book, new RowMap(lastJobRow(book)));
}

/** Moves the rows of the main tab and every reference that points at them. */
export function moveRows(book: Workbook, map: RowMap): void {
  const writes = planAll(book, map);
  if (map.identity) return;
  for (const write of writes) write();
  book.main().moveRows(map);
}

function planAll(book: Workbook, map: RowMap): (() => void)[] {
  // An insert would push the last row out of the grid: only an empty one may go.
  if (book.main().hasContentIn(MAX_ROW))
    throw unsupported("text in the last row of the sheet");
  const ctx = makeCtx(book, map);
  for (const sheet of book.sheets()) planSheet(ctx, sheet);
  const part = book.part;
  planNames(ctx, book.pkg, part);
  planCharts(ctx, book.pkg);
  planPivots(ctx, book.pkg);
  planNotes(ctx, book.pkg);
  planTables(ctx, book.pkg);
  planCalcChain(ctx, book.pkg, part);
  return ctx.writes;
}

/** A tab's cell formulas, rules, links and (for the main tab) areas; a tab without the main title has none of them. */
function planSheet(ctx: Ctx, sheet: Sheet): void {
  const isMain = sheet.part === ctx.main.part;
  if (isMain || mentions(ctx.book.pkg.text(sheet.part), ctx.main.title)) {
    planFormulas(ctx, sheet);
    planRules(ctx, sheet);
    planLinks(ctx, sheet);
    if (isMain) planAreas(ctx, sheet);
  }
  planControls(ctx, ctx.book.pkg, sheet);
}
