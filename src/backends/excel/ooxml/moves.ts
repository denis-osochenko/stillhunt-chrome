/** Rows of the tracker tab change places, and every reference follows (excel LLD §4). */
import { columnLetters, columnIndex, tokenize } from "./formula-tokens";
import { partReferences } from "./part-references";
import { parseRange, type RowMove } from "./refs";
import { Rewriting } from "./rewriting";
import { expandShared, expandSharedFormulas } from "./shared-formulas";
import { sheetReferences } from "./sheet-references";
import type { Sheet } from "./sheet";
import { attr, child, childrenOf, setAttr, type XmlElement } from "./xml";
import type { Workbook } from "./workbook";

/** Every reference of the package: rewritten, or with a dry `r` only looked at. */
export function walkReferences(r: Rewriting): void {
  for (const sheet of r.wb.sheets) sheetReferences(r, sheet);
  partReferences(r);
}

/** The place of each old job row, and of the new row when there is one. */
function places(move: RowMove): { old: Map<number, number>; fresh: number } {
  const old = new Map<number, number>();
  const free = new Set<number>();
  for (let row = 2; row <= move.lastJob + move.inserted; row++) free.add(row);
  for (let row = 2; row <= move.lastJob; row++) {
    const to = move.to(row);
    if (!free.delete(to))
      throw new RangeError("Two rows cannot move to one place.");
    old.set(row, to);
  }
  return { old, fresh: [...free][0] ?? 0 };
}

function reorder(sheet: Sheet, move: RowMove): void {
  const { old, fresh } = places(move);
  if (move.inserted) sheet.insertRow(2, 2);
  const data = child(sheet.peek(), "sheetData");
  if (!data) return;
  const rows = data.children as XmlElement[];
  let moved = false;
  for (const row of rows) {
    const now = Number(attr(row, "r"));
    const to =
      move.inserted && now === 2 ? fresh : old.get(now - move.inserted);
    if (to === undefined || to === now) continue;
    moved = true;
    setAttr(row, "r", String(to));
    setAttr(row, "spans", null);
    for (const cell of childrenOf(row, "c")) {
      const letters = /^[A-Za-z]+/.exec(attr(cell, "r") ?? "")?.[0] ?? "A";
      setAttr(cell, "r", `${columnLetters(columnIndex(letters))}${to}`);
    }
  }
  if (!moved) return;
  sheet.root();
  rows.sort((a, b) => Number(attr(a, "r")) - Number(attr(b, "r")));
}

/** Whether a shared formula of another tab points at rows of the moving one. */
const reaches = (text: string, moving: string) =>
  tokenize(text).tokens.some(
    (t) =>
      t.kind === "ref" &&
      t.sheet.kind === "local" &&
      t.sheet.name.toLowerCase() === moving.toLowerCase() &&
      t.ends[0].row !== undefined,
  );

/** Moves whole rows of `sheet` (cells, styles, heights) and rewrites every reference to them in the package. */
export function moveRows(wb: Workbook, sheet: Sheet, move: RowMove): void {
  let still = move.inserted === 0;
  for (let row = 2; still && row <= move.lastJob; row++)
    still = move.to(row) === row;
  if (still) return;
  // A first pass that writes nothing, so that a refusal leaves the workbook as it was.
  walkReferences(new Rewriting(wb, move, true));
  for (const other of wb.sheets)
    if (other.path === sheet.path) expandSharedFormulas(other);
    else expandShared(other, (text) => reaches(text, move.sheet));
  walkReferences(new Rewriting(wb, move, false));
  reorder(sheet, new Rewriting(wb, move, false).move);
}

/** Stretches a filter on the header that stops short of the last job, with its sort state and hidden name; answers whether it did. */
export function stretchFilter(
  wb: Workbook,
  sheet: Sheet,
  lastJob: number,
): boolean {
  const filter = child(sheet.peek(), "autoFilter");
  const range = filter && parseRange(attr(filter, "ref") ?? "");
  if (!range || range.top !== 1 || range.bottom >= lastJob) return false;
  const still = {
    sheet: sheet.title,
    lastJob,
    inserted: 0 as const,
    to: (row: number) => row,
  };
  walkReferences(new Rewriting(wb, still, false));
  return true;
}
