// Finds and rewrites the cell references of a stored formula (Excel HLD §7). One
// scan: whatever is not surely a reference stays as written, because a wrong
// rewrite damages the user's file.

/** 1-based; null rows: whole columns ("B:C"); null columns: whole rows ("3:5"). r1 <= r2, c1 <= c2. */
export interface RefArea {
  r1: number | null;
  c1: number | null;
  r2: number | null;
  c2: number | null;
}
export interface FormulaRef {
  /** Sheet name unquoted, or null for the formula's own sheet. */
  sheet: string | null;
  /** "3d": Sheet1:Sheet3!A1; "external": [1]Sheet1!A1 or 'C:\\[Book.xlsx]Sheet1'!A1. */
  kind: "area" | "3d" | "external";
  area: RefArea;
  /** Whether the area's row numbers are written with "$"; false for whole columns. */
  fixed: { r1: boolean; r2: boolean };
  /** Written with two ends ("C2:C2"), even when both name the same row. */
  range: boolean;
  /**
   * A single cell that means a place, not its content: one end of a range the
   * formula works out ("C2:INDEX(…)", "OFFSET(C2,…)") or the cell of "ROW(C2)".
   */
  anchor: "range" | "row" | null;
}

const MAX_ROW = 1048576;
const MAX_COL = 16384;

/** A row or column number and where its digits or letters are written. */
interface Coord {
  value: number;
  fixed: boolean;
  start: number;
  end: number;
}
/** One side of a reference. */
interface Point {
  row: Coord | null;
  col: Coord | null;
  end: number;
}
interface Found {
  ref: FormulaRef;
  /** The span after the sheet name. */
  start: number;
  end: number;
  points: Point[];
}
interface Prefix {
  sheet: string;
  kind: FormulaRef["kind"];
  end: number;
}

// Anything beyond ASCII counts: sheet and defined names may be in any script.
const WORD = /[A-Za-z0-9_.\\$?\u0080-\uffff]*/y;
const POINT = /^(\$?)([A-Za-z]{0,3})(\$?)([0-9]*)$/;
const ERROR =
  /#(?:REF!|N\/A|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|SPILL!|CALC!|FIELD!|BLOCKED!|CONNECT!|BUSY!|UNKNOWN!|GETTING_DATA)/y;

function wordEnd(f: string, at: number): number {
  WORD.lastIndex = at;
  WORD.test(f);
  return WORD.lastIndex;
}

/** The index after the closing quote; a doubled quote stands for itself. */
function quotedEnd(f: string, at: number): number {
  const quote = f.charAt(at);
  let i = f.indexOf(quote, at + 1);
  while (i !== -1 && f[i + 1] === quote) i = f.indexOf(quote, i + 2);
  return i === -1 ? f.length : i + 1;
}

/** The index after the matching "]"; in structured references ' escapes a character. */
function bracketEnd(f: string, at: number): number {
  let depth = 0;
  for (let i = at; i < f.length; i++) {
    if (f[i] === "'") i++;
    else if (f[i] === "[") depth++;
    else if (f[i] === "]" && --depth === 0) return i + 1;
  }
  return f.length;
}

function braceEnd(f: string, at: number): number {
  let i = at + 1;
  while (i < f.length && f[i] !== "}")
    i = f[i] === '"' ? quotedEnd(f, i) : i + 1;
  return i + 1;
}

function columnNumber(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n;
}

function columnLetters(n: number): string {
  let out = "";
  for (let i = n; i > 0; i = Math.floor((i - 1) / 26))
    out = String.fromCharCode(65 + ((i - 1) % 26)) + out;
  return out;
}

/** A cell, a column or a row written as one whole word. */
function pointAt(f: string, at: number): Point | null {
  const end = wordEnd(f, at);
  // "(" makes the word a function (LOG10), "!" a sheet (AB12).
  if (end === at || f[end] === "(" || f[end] === "!") return null;
  const m = POINT.exec(f.slice(at, end));
  if (!m) return null;
  const [, first = "", letters = "", second = "", digits = ""] = m;
  // Without letters the only "$" lands in the first group and belongs to the row.
  if (letters ? second && !digits : second) return null;
  let col: Coord | null = null;
  let row: Coord | null = null;
  if (letters) {
    const start = at + first.length;
    const value = columnNumber(letters);
    if (value > MAX_COL) return null;
    col = { value, fixed: !!first, start, end: start + letters.length };
  }
  if (digits) {
    const value = Number(digits);
    if (value < 1 || value > MAX_ROW) return null;
    const fixed = !!(letters ? second : first);
    row = { value, fixed, start: end - digits.length, end };
  }
  return col || row ? { row, col, end } : null;
}

const isCell = (p: Point): boolean => !!p.row && !!p.col;
const reversedRows = (a: Point, b: Point): boolean =>
  !!a.row && !!b.row && a.row.value > b.row.value;
const sameShape = (a: Point, b: Point): boolean =>
  !a.row === !b.row && !a.col === !b.col;

function sheetPrefix(name: string, end: number): Prefix {
  // No sheet name holds [ \ / or ":", so these tell the kinds apart.
  const kind = /[[\\/]/.test(name)
    ? "external"
    : name.includes(":")
      ? "3d"
      : "area";
  return { sheet: name, kind, end };
}

/** "Sheet!", "'My sheet'!" or "First:Last!" starting at `at`. */
function prefixAt(f: string, at: number): Prefix | null {
  if (f[at] === "'") {
    const end = quotedEnd(f, at);
    if (f[end] !== "!") return null;
    return sheetPrefix(f.slice(at + 1, end - 1).replaceAll("''", "'"), end + 1);
  }
  let end = wordEnd(f, at);
  if (end === at) return null;
  if (f[end] === ":") end = wordEnd(f, end + 1);
  if (f[end] !== "!") return null;
  const name = f.slice(at, end);
  return name.includes("$") ? null : sheetPrefix(name, end + 1);
}

const span = (
  a: number | null,
  b: number | null,
): [number, number] | [null, null] =>
  a === null || b === null ? [null, null] : [Math.min(a, b), Math.max(a, b)];

function skipSpaces(f: string, at: number): number {
  let i = at;
  while (f[i] === " " || f[i] === "\n") i++;
  return i;
}

/** How the formula uses the single cell written from `start` to `end`. */
function anchorOf(f: string, start: number, end: number): FormulaRef["anchor"] {
  let i = start - 1;
  while (f[i] === " " || f[i] === "\n") i--;
  if (f[i] === ":" || f[skipSpaces(f, end)] === ":") return "range";
  if (f[i] !== "(") return null;
  const name = /(?:^|[^A-Za-z0-9_.])(OFFSET|ROW)$/i.exec(
    f.slice(Math.max(0, i - 7), i),
  )?.[1];
  if (name === undefined) return null;
  return name.toUpperCase() === "ROW" ? "row" : "range";
}

/** The reference whose first side starts at `at`, on the sheet of `prefix`; `from`: where the prefix starts. */
function refAt(
  f: string,
  at: number,
  prefix: Prefix | null,
  from = at,
): Found | null {
  const first = pointAt(f, at);
  if (!first) return null;
  let second: Point | null = null;
  const colon = skipSpaces(f, first.end);
  if (f[colon] === ":") {
    let next = skipSpaces(f, colon + 1);
    // "Sheet1!A1:Sheet1!B2" is one range.
    const again = prefix && prefixAt(f, next);
    if (again && again.sheet.toLowerCase() === prefix.sheet.toLowerCase())
      next = again.end;
    second = pointAt(f, next);
    if (second && !sameShape(first, second)) second = null;
  }
  // A lone column or row is a name or a number.
  if (!second && !isCell(first)) return null;
  const last = second ?? first;
  const [r1, r2] = span(first.row?.value ?? null, last.row?.value ?? null);
  // Each "$" goes with its row when a reversed range is turned round.
  const [top, bottom] = reversedRows(first, last)
    ? [last, first]
    : [first, last];
  const [c1, c2] = span(first.col?.value ?? null, last.col?.value ?? null);
  return {
    ref: {
      sheet: prefix?.sheet ?? null,
      kind: prefix?.kind ?? "area",
      area: { r1, c1, r2, c2 },
      fixed: { r1: !!top.row?.fixed, r2: !!bottom.row?.fixed },
      range: second !== null,
      anchor: second ? null : anchorOf(f, from, first.end),
    },
    start: at,
    end: last.end,
    points: second ? [first, second] : [first],
  };
}

function scan(f: string): Found[] {
  const refs: Found[] = [];
  let i = 0;
  /** Reads what may be a reference at `at`; returns where to go on. */
  const take = (at: number, prefix: Prefix | null, from = at): number => {
    const found = refAt(f, at, prefix, from);
    if (found) {
      refs.push(found);
      return found.end;
    }
    return wordEnd(f, at);
  };
  while (i < f.length) {
    const ch = f.charAt(i);
    if (ch === '"') i = quotedEnd(f, i);
    else if (ch === "{") i = braceEnd(f, i);
    else if (ch === "[") {
      // "[1]Sheet1!A1" is another workbook; anything else in brackets is a table's.
      const end = bracketEnd(f, i);
      const sheet = prefixAt(f, end);
      i = sheet
        ? take(sheet.end, {
            sheet: f.slice(i, end) + sheet.sheet,
            kind: "external",
            end: sheet.end,
          })
        : end;
    } else if (ch === "#") {
      ERROR.lastIndex = i;
      const error = ERROR.exec(f)?.[0];
      i += error?.length ?? 1;
      // "#REF!A1" was on a deleted sheet: not a cell of this one.
      if (error === "#REF!") i = refAt(f, i, null)?.end ?? i;
    } else {
      const prefix = prefixAt(f, i);
      if (prefix) i = take(prefix.end, prefix, i);
      else if (ch === "'") i = quotedEnd(f, i);
      else if (wordEnd(f, i) > i) i = take(i, null);
      else i++;
    }
  }
  return refs;
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

/** Applies edits given in the order of the formula. */
function rewrite(f: string, edits: Edit[]): string {
  let out = "";
  let done = 0;
  for (const e of edits) {
    out += f.slice(done, e.start) + e.text;
    done = e.end;
  }
  return out + f.slice(done);
}

/** Every cell, range, whole-row and whole-column reference in the formula, in order. The formula has no leading "=" (one is allowed). */
export function formulaRefs(formula: string): FormulaRef[] {
  return scan(formula).map((f) => f.ref);
}

/**
 * The words that can name something: a defined name, or a table with what is in
 * its brackets (`spec`). Cells and numbers are among them; functions and tabs are not.
 */
export function nameRefs(
  formula: string,
): { name: string; spec: string | null }[] {
  const out: { name: string; spec: string | null }[] = [];
  let i = 0;
  while (i < formula.length) {
    const ch = formula.charAt(i);
    const end = wordEnd(formula, i);
    if (ch === '"' || ch === "'") i = quotedEnd(formula, i);
    else if (ch === "{") i = braceEnd(formula, i);
    else if (ch === "[") {
      // "[1]!Rate" and "[1]Sheet1!Rate" are names of another workbook.
      const after = bracketEnd(formula, i);
      const tab = prefixAt(formula, after)?.end;
      i = formula[after] === "!" ? after + 1 : (tab ?? after);
      if (i > after) i = wordEnd(formula, i);
    } else if (end === i) i++;
    else {
      const name = formula.slice(i, end);
      const next = formula.charAt(end);
      i = next === "[" ? bracketEnd(formula, end) : end;
      if (next === "[") out.push({ name, spec: formula.slice(end, i) });
      else if (next !== "(" && next !== "!") out.push({ name, spec: null });
    }
  }
  return out;
}

/** Rewrites only the row numbers of "area" references: `map` returns the new rows, or null to leave the reference. Everything else, `$` marks and spacing included, stays as written. */
export function mapRefRows(
  formula: string,
  map: (ref: FormulaRef) => { r1: number; r2: number } | null,
): string {
  const edits: Edit[] = [];
  for (const { ref, points } of scan(formula)) {
    if (ref.kind !== "area" || ref.area.r1 === null) continue;
    const rows = map(ref);
    if (!rows) continue;
    const [a, b] = points;
    if (!a?.row) continue;
    if (!b?.row && rows.r1 !== rows.r2)
      throw new Error("A single cell cannot take two rows.");
    // A reversed range keeps its order.
    const reversed = !!b && reversedRows(a, b);
    const set = (at: Coord, value: number): void => {
      if (value !== at.value)
        edits.push({ start: at.start, end: at.end, text: String(value) });
    };
    set(a.row, reversed ? rows.r2 : rows.r1);
    if (b?.row) set(b.row, reversed ? rows.r1 : rows.r2);
  }
  return rewrite(formula, edits);
}

/** The formula as it reads `rows` down and `cols` right: relative parts move, `$` parts stay; off the sheet becomes #REF!. For shared formulas and rule areas. */
export function shiftFormula(
  formula: string,
  rows: number,
  cols: number,
): string {
  const edits: Edit[] = [];
  for (const { start, end, points } of scan(formula)) {
    const moved: Edit[] = [];
    let off = false;
    const move = (
      at: Coord | null,
      by: number,
      max: number,
      write: (n: number) => string,
    ): void => {
      if (!at || at.fixed || by === 0) return;
      const value = at.value + by;
      if (value < 1 || value > max) off = true;
      moved.push({ start: at.start, end: at.end, text: write(value) });
    };
    for (const p of points) {
      // Column letters come before the row number.
      move(p.col, cols, MAX_COL, columnLetters);
      move(p.row, rows, MAX_ROW, String);
    }
    if (off) edits.push({ start, end, text: "#REF!" });
    else edits.push(...moved);
  }
  return rewrite(formula, edits);
}
