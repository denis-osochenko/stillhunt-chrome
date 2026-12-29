/** Cell references in formulas and range lists, kept on their rows (excel LLD §4, Rows). */
import {
  MAX_COL,
  MAX_ROW,
  cellEnd,
  columnIndex,
  columnLetters,
  tokenize,
  type RefEnd,
  type RefToken,
  type Sheet,
} from "./formula-tokens";

export { MAX_ROW };

/** Rows of one sheet changing places. Rows are 1-based; row 1 is the header and never moves. */
export interface RowMove {
  readonly sheet: string; // title of the sheet whose rows move
  readonly lastJob: number; // last job row before the move; 1 when there is none
  readonly inserted: number; // rows added to the job rows: 0 or 1
  readonly to: (row: number) => number; // where an old row is now; rows below lastJob go to row + inserted
}

interface Anchor {
  from: number;
  to: number;
}

/** 1-based rows, 0-based columns. */
export interface CellRange {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const clampRow = (row: number) => Math.min(MAX_ROW, row);

function followRow(row: number, move: RowMove): number {
  return row === 1 ? 1 : clampRow(move.to(row));
}

const coversAllJobs = (top: number, bottom: number, move: RowMove) =>
  top <= 2 && bottom >= move.lastJob;

/** The rows of a range after the move, in the order given; null when it holds some of the jobs. */
function rangeRows(
  a: number,
  b: number,
  move: RowMove,
): [number, number] | null {
  const top = Math.min(a, b);
  const bottom = Math.max(a, b);
  const grow = (row: number) => clampRow(row + move.inserted);
  if (bottom === 1) return [a, b];
  if (coversAllJobs(top, bottom, move))
    return a > b ? [grow(a), b] : [a, grow(b)];
  if (top > move.lastJob) return [grow(a), grow(b)];
  if (top === bottom) return [followRow(a, move), followRow(b, move)];
  return null;
}

/** A `$` row that bounds a range whose other end is relative, such as `$A$2:$A2`. */
function boundRow(row: number, upper: boolean, move: RowMove): number | null {
  const stays = upper ? row === 1 : row <= 2;
  if (stays) return row;
  const below = upper ? row >= move.lastJob : row > move.lastJob;
  return below ? clampRow(row + move.inserted) : null;
}

/** The new rows of a reference's ends; null when it cannot be kept. */
function newRows(
  ends: RefToken["ends"],
  moving: boolean,
  move: RowMove,
  anchor: Anchor | undefined,
): number[] | null {
  const [first, second] = ends;
  const a = first.row;
  if (!a) return [];
  const b = second?.row;
  // A relative row of a rule is an offset from the rule's top row, whatever sheet it points at.
  const relative = (row: number) => {
    const moved = row - (anchor as Anchor).from + (anchor as Anchor).to;
    return moved >= 1 && moved <= MAX_ROW ? moved : null;
  };
  const shifts = (abs: boolean) => anchor !== undefined && !abs;

  let rows: (number | null)[];
  if (!b) {
    if (shifts(a.abs)) rows = [relative(a.row)];
    else rows = [moving ? followRow(a.row, move) : a.row];
  } else if (shifts(a.abs) || shifts(b.abs)) {
    const one = (end: typeof a, other: typeof a, isSecond: boolean) => {
      if (shifts(end.abs)) return relative(end.row);
      if (!moving) return end.row;
      const upper = end.row > other.row || (end.row === other.row && isSecond);
      return boundRow(end.row, upper, move);
    };
    rows = [one(a, b, false), one(b, a, true)];
  } else {
    if (!moving) return [a.row, b.row];
    return rangeRows(a.row, b.row, move);
  }
  return rows.every((row) => row !== null) ? (rows as number[]) : null;
}

function writeEnd({ col, row }: RefEnd): string {
  return (
    (col ? `${col.abs ? "$" : ""}${col.letters}` : "") +
    (row ? `${row.abs ? "$" : ""}${row.row}` : "")
  );
}

function rewrite(
  formula: string,
  home: string,
  move: RowMove,
  anchor?: Anchor,
): string | null {
  const read = tokenize(formula);
  if (read.broken || read.spansSheets) return null;
  const isMoving = (sheet: Sheet) =>
    sheet.kind === "home"
      ? sameName(home, move.sheet)
      : sheet.kind === "local" && sameName(sheet.name, move.sheet);
  // Such a `:` may make a range over some of the jobs out of references that each look harmless.
  const touches =
    sameName(home, move.sheet) ||
    read.named.some((name) => sameName(name, move.sheet));
  if (read.strayColon && touches) return null;

  let out = "";
  for (const token of read.tokens) {
    if (token.kind === "text") {
      out += token.text;
      continue;
    }
    const rows = newRows(token.ends, isMoving(token.sheet), move, anchor);
    if (!rows) return null;
    const changed = rows.some((row, n) => row !== token.ends[n]?.row?.row);
    out += changed
      ? token.ends
          .map(({ col, row }, n) =>
            writeEnd({
              col,
              row: row && { abs: row.abs, row: rows[n] as number },
            }),
          )
          .join(":")
      : token.text;
  }
  return out;
}

/** The formula after the move; null when it holds a range over some of the jobs, or a reference it cannot follow. `home` is the sheet the formula is in. */
export function rewriteFormula(
  formula: string,
  home: string,
  move: RowMove,
): string | null {
  return rewrite(formula, home, move);
}

/** For colour rules and dropdowns whose address covers several rows: a relative row is relative to `anchor.from` (the top row of the address) and is moved with it to `anchor.to`; a `$` row follows its job. */
export function rewriteRuleFormula(
  formula: string,
  home: string,
  move: RowMove,
  anchor: { from: number; to: number },
): string | null {
  return rewrite(formula, home, move, anchor);
}

/** Whether rewriteFormula would return null for a move that changes nothing. */
export function coversSomeJobs(
  formula: string,
  home: string,
  sheet: string,
  lastJob: number,
): boolean {
  const still = { sheet, lastJob, inserted: 0, to: (row: number) => row };
  return rewrite(formula, home, still) === null;
}

/** The formula as Excel fills it `rows` down and `cols` right (shared formulas); a reference pushed off the sheet becomes #REF!. */
export function shiftFormula(
  formula: string,
  rows: number,
  cols: number,
): string {
  const shift = ({ col, row }: RefEnd): RefEnd | null => {
    let newCol = col;
    let newRow = row;
    if (col && !col.abs && cols !== 0) {
      const index = columnIndex(col.letters) + cols;
      if (index < 0 || index >= MAX_COL) return null;
      newCol = { abs: false, letters: columnLetters(index) };
    }
    if (row && !row.abs && rows !== 0) {
      const moved = row.row + rows;
      if (moved < 1 || moved > MAX_ROW) return null;
      newRow = { abs: false, row: moved };
    }
    return { col: newCol, row: newRow };
  };
  return tokenize(formula)
    .tokens.map((token) => {
      if (token.kind === "text") return token.text;
      const ends = token.ends.map(shift);
      return ends.every((end) => end !== null)
        ? ends.map((end) => writeEnd(end as RefEnd)).join(":")
        : "#REF!";
    })
    .join("");
}

/** "B3", "$A$1:C9"; null for whole rows and columns. */
export function parseRange(ref: string): CellRange | null {
  const parts = ref.split(":");
  if (parts.length > 2) return null;
  const [first, second = first] = parts.map(cellEnd);
  if (!first?.col || !first.row || !second?.col || !second.row) return null;
  const columns = [first.col, second.col].map((c) => columnIndex(c.letters));
  return {
    top: Math.min(first.row.row, second.row.row),
    left: Math.min(...columns),
    bottom: Math.max(first.row.row, second.row.row),
    right: Math.max(...columns),
  };
}

/** One cell without ":". */
export function formatRange(r: CellRange): string {
  const first = `${columnLetters(r.left)}${r.top}`;
  const last = `${columnLetters(r.right)}${r.bottom}`;
  return first === last ? first : `${first}:${last}`;
}

/** The runs of rows that the rows of `range` are on after the move. */
function movedRuns(
  range: CellRange,
  single: boolean,
  move: RowMove,
): [number, number][] {
  const { top, bottom } = range;
  if (single) return [[followRow(top, move), followRow(top, move)]];
  if (bottom === 1) return [[top, bottom]];
  if (coversAllJobs(top, bottom, move))
    return [[top, clampRow(bottom + move.inserted)]];
  const runs: [number, number][] = [];
  for (let row = top; row <= Math.min(bottom, move.lastJob); row++) {
    const moved = followRow(row, move);
    runs.push([moved, moved]);
  }
  if (bottom > move.lastJob)
    runs.push([
      clampRow(Math.max(top, move.lastJob + 1) + move.inserted),
      clampRow(bottom + move.inserted),
    ]);
  return runs;
}

/** A list of ranges after the move. A range over all jobs grows with them; one over some rows is split into the rows' new places, neighbours joined, sorted by top then left. */
export function moveSqref(sqref: string, move: RowMove): string {
  const moved: CellRange[] = [];
  const kept: string[] = []; // whole rows or columns, which are not split
  for (const part of sqref.split(/\s+/).filter(Boolean)) {
    const range = parseRange(part);
    if (!range) {
      kept.push(rewrite(part, move.sheet, move) ?? part);
      continue;
    }
    for (const [top, bottom] of movedRuns(range, !part.includes(":"), move))
      moved.push({ ...range, top, bottom });
  }
  // Ranges of the same columns are neighbours here, so one pass joins them.
  moved.sort((a, b) => a.left - b.left || a.right - b.right || a.top - b.top);
  const joined: CellRange[] = [];
  for (const range of moved) {
    const last = joined.at(-1);
    if (
      last &&
      last.left === range.left &&
      last.right === range.right &&
      range.top <= last.bottom + 1
    )
      last.bottom = Math.max(last.bottom, range.bottom);
    else joined.push(range);
  }
  joined.sort((a, b) => a.top - b.top || a.left - b.left);
  return [...joined.map(formatRange), ...kept].join(" ");
}
