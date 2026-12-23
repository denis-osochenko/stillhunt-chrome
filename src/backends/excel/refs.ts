/** A1 references, `sqref` lists, and how they follow rows that move. */

export const MAX_ROW = 1048576;
export const MAX_COL = 16383;

export function colIndexOf(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

export { columnLetter as colName } from "@/tracker/formulas";
import { columnLetter as colName } from "@/tracker/formulas";

/** A rectangle: rows 1-based, columns 0-based, both ends included. */
export interface Area {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

/** "B3" or "$B$3" to { row, col }; null for anything else. */
export function parseCell(ref: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(ref);
  return m ? { row: Number(m[2]), col: colIndexOf(m[1] as string) } : null;
}

export const cellName = (row: number, col: number): string =>
  `${colName(col)}${row}`;

/** A cell, a range, whole columns ("A:C") or whole rows ("2:5"). */
export function parseArea(ref: string): Area | null {
  const parts = ref.replace(/\$/g, "").split(":");
  if (parts.length > 2) return null;
  const [a, b = a] = parts as [string, string?];
  if (parts.length === 2 && /^[A-Za-z]+$/.test(a) && /^[A-Za-z]+$/.test(b))
    return { r1: 1, r2: MAX_ROW, c1: colIndexOf(a), c2: colIndexOf(b) };
  if (parts.length === 2 && /^\d+$/.test(a) && /^\d+$/.test(b))
    return { r1: Number(a), r2: Number(b), c1: 0, c2: MAX_COL };
  const from = parseCell(a);
  const to = parseCell(b);
  if (!from || !to) return null;
  return {
    r1: Math.min(from.row, to.row),
    c1: Math.min(from.col, to.col),
    r2: Math.max(from.row, to.row),
    c2: Math.max(from.col, to.col),
  };
}

export function areaName(a: Area): string {
  const from = cellName(a.r1, a.c1);
  return a.r1 === a.r2 && a.c1 === a.c2
    ? from
    : `${from}:${cellName(a.r2, a.c2)}`;
}

export function parseSqref(sqref: string): Area[] {
  return sqref
    .split(/\s+/)
    .filter((s) => s !== "")
    .map(parseArea)
    .filter((a): a is Area => a !== null);
}

export const sqrefName = (areas: readonly Area[]): string =>
  areas.map(areaName).join(" ");

/**
 * How rows of the main tab move. `insert` puts one new row at row 2.
 * `permute` reorders rows: `to.get(old)` is the new number of a row that moves.
 * `last` is the last row holding a job, before the move (1 when there is none).
 */
export type RowMove =
  | { kind: "insert"; last: number }
  | { kind: "permute"; to: ReadonlyMap<number, number>; last: number };

/** The new number of one row. */
export function mapRow(move: RowMove, row: number): number {
  if (move.kind === "permute") return move.to.get(row) ?? row;
  return row >= 2 ? Math.min(row + 1, MAX_ROW) : row;
}

/** Whether a block of rows takes in every job, so reordering cannot change what it covers. */
export const coversJobs = (r1: number, r2: number, last: number): boolean =>
  r1 <= 2 && r2 >= Math.max(last, 2);

/**
 * Whether a formula, chart or name can keep pointing at rows r1..r2: one row,
 * every job, only the header, or only rows below the jobs.
 */
export const keepable = (r1: number, r2: number, last: number): boolean =>
  r1 === r2 || coversJobs(r1, r2, last) || r2 < 2 || r1 > Math.max(last, 1);

/** Rows of a keepable block after the move. A block over every job grows with an insert. */
export function mapSpan(
  move: RowMove,
  r1: number,
  r2: number,
): [number, number] {
  if (r1 === r2) {
    const r = mapRow(move, r1);
    return [r, r];
  }
  if (move.kind === "permute") return [r1, r2];
  if (r2 < 2) return [r1, r2];
  return [r1 > 2 ? mapRow(move, r1) : r1, mapRow(move, r2)];
}

/**
 * The cells of an area after the move, as areas. Unlike a formula range, a
 * format or validation list can be split, so any block follows its rows exactly.
 */
export function mapArea(move: RowMove, a: Area): Area[] {
  const { r1, r2 } = a;
  if (move.kind === "insert" || r1 === r2 || coversJobs(r1, r2, move.last)) {
    const [from, to] = mapSpan(move, r1, r2);
    return [{ ...a, r1: from, r2: to }];
  }
  const moving = Math.min(r2, move.last);
  const rows: number[] = [];
  for (let r = r1; r <= moving; r++) rows.push(mapRow(move, r));
  rows.sort((x, y) => x - y);
  const out: Area[] = [];
  const add = (from: number, to: number) => {
    const prev = out[out.length - 1];
    if (prev && prev.r2 + 1 >= from) prev.r2 = Math.max(prev.r2, to);
    else out.push({ ...a, r1: from, r2: to });
  };
  for (const r of rows) add(r, r);
  if (r2 > moving) add(Math.max(r1, moving + 1), r2);
  return out;
}
