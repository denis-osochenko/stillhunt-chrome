/**
 * Everything on one row as a text, and back onto a blank row: what Undo of a removed row keeps
 * (excel LLD §6).
 */
import { cellRef } from "../refs";
import type { Workbook } from "../workbook";
import { cellElement, cellsOf, readCells, readLook, writeLook } from "./cells";
import { readNotes, readThreads, writeNotes, writeThreads } from "./comments";
import { readLine, type Line, type Note } from "./line-data";
import { readLinks, readMerges, writeLinks, writeMerges } from "./links";
import type { StyleDef } from "./style-node";

/** JSON that holds no number of this file, so it stays true when another program saves it. */
export function copyLine(
  wb: Workbook,
  tab: { path: string },
  row: number,
): string {
  const sheet = wb.sheet(tab.path);
  const styles: StyleDef[] = [];
  const seen = new Map<string, number>();
  const style = (own: number): number => {
    const def = wb.styles.describe(own);
    const key = JSON.stringify(def);
    let index = seen.get(key);
    if (index === undefined) {
      index = styles.push(def) - 1;
      seen.set(key, index);
    }
    return index;
  };
  const line: Line = {
    v: 1,
    row,
    styles,
    look: readLook(sheet, row, style),
    cells: readCells(wb, sheet, row, style),
    merges: readMerges(sheet, row),
    links: readLinks(wb, tab.path, sheet, row),
    notes: readNotes(wb, tab.path, sheet, row),
    threads: readThreads(wb, tab.path, row),
  };
  return JSON.stringify(line);
}

/** A thread's note names it by id, in its author. */
const renameIn = (note: Note, renamed: ReadonlyMap<string, string>): Note => ({
  ...note,
  author: note.author.replace(/^tc=(\{[^}]*\})$/, (all, id: string) =>
    renamed.has(id) ? `tc=${renamed.get(id)}` : all,
  ),
});

/**
 * Writes a copy onto the blank row `row`. False when `data` is not a copy this version can read;
 * then nothing is changed.
 */
export function pasteLine(
  wb: Workbook,
  tab: { path: string },
  row: number,
  data: string,
): boolean {
  const line = readLine(data);
  if (line === null) return false;
  const sheet = wb.sheet(tab.path);
  const styles = line.styles.map((def) => wb.styles.styleLike(def));
  const rowStyle =
    line.look.style === undefined ? undefined : styles[line.look.style];
  writeLook(sheet, row, line.look, rowStyle);
  const kept = new Set(line.cells.map((c) => c.col));
  // A cell the blank row has and the copy does not looks like no cell again.
  for (const { col } of [...cellsOf(sheet, row)]) {
    if (kept.has(col)) continue;
    const s = rowStyle ?? sheet.columnStyle(col);
    sheet.setCell(
      row,
      col,
      `<${sheet.prefix}c r="${cellRef(row, col)}"${s > 0 ? ` s="${s}"` : ""}/>`,
    );
  }
  for (const cell of line.cells)
    sheet.setCell(
      row,
      cell.col,
      cellElement(
        sheet.prefix,
        cell,
        styles[cell.style] as number,
        row,
        line.row,
      ),
    );
  writeMerges(sheet, row, line.merges);
  writeLinks(wb, tab.path, sheet, row, line.links, line.row);
  // A note that is there keeps its cell: a thread needs its own note.
  const noted = new Set(readNotes(wb, tab.path, sheet, row).map((n) => n.col));
  const threads = line.threads.filter((t) => !noted.has(t.col));
  const renamed = writeThreads(wb, tab.path, row, threads);
  writeNotes(
    wb,
    tab.path,
    sheet,
    row,
    line.notes.map((n) => renameIn(n, renamed)),
  );
  return true;
}
