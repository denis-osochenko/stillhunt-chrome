/** A1 references, on their own and inside formulas. Rows and columns are 1-based, as the file writes them. */

/** One corner's row or column; `fixed` when it has a `$`. */
export interface Bound {
  at: number;
  fixed: boolean;
}

/** A cell or range as written. Without `rows` it is whole columns, without `cols` whole rows. */
export interface Area {
  cols: [Bound, Bound] | null;
  rows: [Bound, Bound] | null;
  /** Written as `A1`, not `A1:B2`. */
  single: boolean;
}

export function columnNumber(letters: string): number {
  let n = 0;
  for (const c of letters.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64;
  return n;
}

export function columnName(n: number): string {
  let out = "";
  for (let i = n; i > 0; i = Math.floor((i - 1) / 26))
    out = String.fromCharCode(65 + ((i - 1) % 26)) + out;
  return out;
}

export const MAX_ROW = 1_048_576;
export const MAX_COLUMN = 16_384;

const CELL = /^(\$?)([A-Z]{1,3})(\$?)(\d{1,7})$/i;
const COLUMN = /^(\$?)([A-Z]{1,3})$/i;
const ROW = /^(\$?)(\d{1,7})$/;

interface Corner {
  col: Bound | null;
  row: Bound | null;
}

function corner(s: string): Corner | null {
  const cell = CELL.exec(s);
  const colText = cell ? cell[2] : COLUMN.exec(s)?.[2];
  const rowText = cell ? cell[4] : ROW.exec(s)?.[2];
  const col = colText ? columnNumber(colText) : null;
  const row = rowText ? Number(rowText) : null;
  if (col === null && row === null) return null;
  if (col !== null && col > MAX_COLUMN) return null;
  if (row !== null && (row < 1 || row > MAX_ROW)) return null;
  return {
    col: col === null ? null : { at: col, fixed: s.startsWith("$") },
    row:
      row === null
        ? null
        : { at: row, fixed: cell ? cell[3] === "$" : s.startsWith("$") },
  };
}

/** Parses `A1`, `$A$1:B2`, `A:C` or `1:3`; null for anything else. */
export function parseArea(s: string): Area | null {
  const [first = "", second, more] = s.split(":");
  if (more !== undefined) return null;
  const a = corner(first);
  if (a === null) return null;
  if (second === undefined)
    return a.col && a.row
      ? { cols: [a.col, a.col], rows: [a.row, a.row], single: true }
      : null;
  const b = corner(second);
  if (b === null || !a.col !== !b.col || !a.row !== !b.row) return null;
  return {
    cols: a.col && b.col ? [a.col, b.col] : null,
    rows: a.row && b.row ? [a.row, b.row] : null,
    single: false,
  };
}

const bound = (b: Bound | undefined, name: (n: number) => string): string =>
  b === undefined ? "" : (b.fixed ? "$" : "") + name(b.at);

export function writeArea(a: Area): string {
  const at = (i: 0 | 1): string =>
    bound(a.cols?.[i], columnName) + bound(a.rows?.[i], String);
  return a.single ? at(0) : `${at(0)}:${at(1)}`;
}

/** Plain numbers of an area in a `ref` or `sqref`, corners in order. */
export interface Box {
  c1: number;
  r1: number;
  c2: number;
  r2: number;
}

export function parseBox(s: string): Box | null {
  const a = parseArea(s);
  if (a === null) return null;
  const [c1, c2] = a.cols ? [a.cols[0].at, a.cols[1].at] : [1, MAX_COLUMN];
  const [r1, r2] = a.rows ? [a.rows[0].at, a.rows[1].at] : [1, MAX_ROW];
  return {
    c1: Math.min(c1, c2),
    r1: Math.min(r1, r2),
    c2: Math.max(c1, c2),
    r2: Math.max(r1, r2),
  };
}

export const cellName = (row: number, col: number): string =>
  columnName(col) + row;

export function writeBox(b: Box): string {
  const from = cellName(b.r1, b.c1);
  return b.r1 === b.r2 && b.c1 === b.c2
    ? from
    : `${from}:${cellName(b.r2, b.c2)}`;
}

export const parseBoxes = (sqref: string): Box[] =>
  sqref
    .split(/\s+/)
    .map(parseBox)
    .filter((b) => b !== null);

/** A tab name as a formula takes it: in quotes, unless it is a plain word that cannot be read as anything else. */
export const quoteSheet = (title: string): string =>
  /^(?!true$|false$)[a-z]{4,}$/i.test(title)
    ? title
    : `'${title.replace(/'/g, "''")}'`;

/** A reference inside a formula. */
export interface FormulaRef {
  /** The sheet it names; null for the formula's own sheet. */
  sheet: string | null;
  /** The last sheet of a 3-D reference (`Jan:Mar!A1`). */
  lastSheet: string | null;
  area: Area;
  /** One end of a range the formula works out: `$A$2:INDEX(…)`, `OFFSET($A$2, …)`. */
  open: boolean;
}

const NAME = "[\\p{L}\\p{N}_.\\\\?]+";
const PREFIX = `(?:'(?:[^']|'')*'|(?:\\[\\d+\\])?${NAME}(?::${NAME})?)!`;
const CORNER =
  "(?:\\$?[A-Za-z]{1,3}\\$?\\d{1,7}|\\$?[A-Za-z]{1,3}|\\$?\\d{1,7})";
/**
 * In order: a string, a bracketed part (a table column or another workbook), a reference with its sheet
 * and an optional second corner, any other word, any other character.
 */
const TOKEN = new RegExp(
  `("(?:[^"]|"")*")|(\\[(?:[^\\[\\]']|'.|\\[(?:[^\\[\\]']|'.)*\\])*\\](?!\\w*!))|(${PREFIX})?(${CORNER}(?::(?:${PREFIX})?${CORNER})?)(?![\\p{L}\\p{N}_.(!\\[])|${PREFIX}|\\$?${NAME}|[^]`,
  "gu",
);

function sheetsOf(prefix: string): [string, string | null] | null {
  let s = prefix.slice(0, -1);
  if (s.startsWith("'")) s = s.slice(1, -1).replace(/''/g, "'");
  if (s.includes("[")) return null; // another workbook
  const colon = s.indexOf(":"); // no sheet name may hold one
  return colon < 0 ? [s, null] : [s.slice(0, colon), s.slice(colon + 1)];
}

const isOpen = (formula: string, at: number, length: number): boolean =>
  formula[at + length] === ":" ||
  formula[at - 1] === ":" ||
  /(?<![\p{L}\p{N}_.])OFFSET\(\s*$/iu.test(formula.slice(0, at));

/**
 * Calls `change` for every reference of a formula (without its `=`) and puts the returned area in its place; null
 * keeps the text. Strings, names, functions, table columns and other workbooks are left alone.
 */
export function mapFormula(
  formula: string,
  change: (ref: FormulaRef) => Area | null,
): string {
  let out = "";
  let done = 0;
  for (const m of formula.matchAll(TOKEN)) {
    const [all, , , prefix = "", body] = m;
    if (body === undefined) continue;
    const sheets = prefix === "" ? [null, null] : sheetsOf(prefix);
    // `Jobs!A1:Jobs!B2` names the same sheet twice.
    const second = /:(.*!)/su.exec(body)?.[1] ?? "";
    if (sheets === null || (second !== "" && second !== prefix)) continue;
    const area = parseArea(second === "" ? body : body.split(second).join(""));
    if (area === null) continue;
    const next = change({
      sheet: sheets[0] ?? null,
      lastSheet: sheets[1] ?? null,
      area,
      open: isOpen(formula, m.index, all.length),
    });
    if (next === null || writeArea(next) === writeArea(area)) continue;
    out +=
      formula.slice(done, m.index) +
      prefix +
      writeArea(next).split(":").join(`:${second}`);
    done = m.index + all.length;
  }
  return out + formula.slice(done);
}

/** The formula as it reads `rows` further down and `cols` further right: how a shared formula is meant. */
export function shiftFormula(
  formula: string,
  rows: number,
  cols: number,
): string {
  if (rows === 0 && cols === 0) return formula;
  const move = (b: Bound, by: number, max: number): Bound =>
    b.fixed ? b : { ...b, at: ((b.at + by - 1 + max) % max) + 1 };
  return mapFormula(formula, ({ area }) => ({
    ...area,
    cols: area.cols && [
      move(area.cols[0], cols, MAX_COLUMN),
      move(area.cols[1], cols, MAX_COLUMN),
    ],
    rows: area.rows && [
      move(area.rows[0], rows, MAX_ROW),
      move(area.rows[1], rows, MAX_ROW),
    ],
  }));
}
