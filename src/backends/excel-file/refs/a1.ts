/** A1 cell and range text. Rows are 1-based, columns 0-based (A = 0). */

/** The last row of the grid (excel HLD §4.1). */
export const MAX_ROW = 1_048_576;
/** Column index of XFD, the last column of the grid. */
export const MAX_COL = 16_383;

export interface CellRef {
  row: number;
  col: number;
}

export interface Range {
  from: CellRef;
  to: CellRef;
}

const CELL = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]{0,6})$/;

/** Column letters to a 0-based index: A = 0, XFD = 16383 (not checked against the grid). */
export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** A 0-based column index to its letters: 0 = A. */
export function colLetters(col: number): string {
  let s = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  }
  return s;
}

/** Reads "B3" or "$B$3"; null when it is not a cell of the grid. */
export function parseCell(a1: string): CellRef | null {
  const m = CELL.exec(a1);
  if (!m) return null;
  const col = colIndex(m[2] ?? "");
  const row = Number(m[4]);
  if (col > MAX_COL || row > MAX_ROW) return null;
  return { row, col };
}

export function formatCell(c: CellRef): string {
  return `${colLetters(c.col)}${c.row}`;
}

/** Reads "B3" or "A1:H9" (marks allowed); the ends come out ordered. */
export function parseRange(a1: string): Range | null {
  const parts = a1.split(":");
  if (parts.length > 2) return null;
  const a = parseCell(parts[0] ?? "");
  const b = parseCell(parts[parts.length - 1] ?? "");
  if (!a || !b) return null;
  return {
    from: { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) },
    to: { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) },
  };
}

export function formatRange(r: Range): string {
  const from = formatCell(r.from);
  const same = r.from.row === r.to.row && r.from.col === r.to.col;
  return same ? from : `${from}:${formatCell(r.to)}`;
}

/** Reads a space separated sqref. A part that is not a cell range throws: a silent drop would lose a rule. */
export function parseRanges(sqref: string): Range[] {
  const parts = sqref.split(/\s+/).filter((p) => p !== "");
  return parts.map((p) => {
    const r = parseRange(p);
    if (!r) throw new Error(`not a cell range: ${p}`);
    return r;
  });
}
