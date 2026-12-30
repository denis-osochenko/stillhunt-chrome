/**
 * A1 references: reading them, finding them inside formulas and moving the
 * rows they point to. Rows and columns are 1-based and 0-based respectively,
 * as in `C5` = row 5, column 2.
 */
import { columnLetter } from "@/tracker/formulas";

export const MAX_ROW = 1_048_576;
export const MAX_COLUMN = 16_384;

export interface Range {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

export const cellRef = (row: number, col: number): string =>
  `${columnLetter(col)}${row}`;

export function parseCell(ref: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(ref);
  if (m === null) return null;
  const row = Number(m[2]);
  const col = columnIndex(m[1] as string);
  return row < 1 || row > MAX_ROW || col >= MAX_COLUMN ? null : { row, col };
}

/** One range of an `sqref` or `ref` attribute; whole rows and columns are filled in. */
export function parseRange(ref: string): Range | null {
  const [a = "", b = a] = ref.split(":");
  const from = parseCell(a);
  const to = parseCell(b);
  if (from !== null && to !== null)
    return {
      r1: Math.min(from.row, to.row),
      c1: Math.min(from.col, to.col),
      r2: Math.max(from.row, to.row),
      c2: Math.max(from.col, to.col),
    };
  const cols = /^\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})$/.exec(ref);
  if (cols !== null)
    return {
      r1: 1,
      c1: columnIndex(cols[1] as string),
      r2: MAX_ROW,
      c2: columnIndex(cols[2] as string),
    };
  const rows = /^\$?(\d{1,7}):\$?(\d{1,7})$/.exec(ref);
  if (rows !== null)
    return {
      r1: Number(rows[1]),
      c1: 0,
      r2: Number(rows[2]),
      c2: MAX_COLUMN - 1,
    };
  return null;
}

export const parseSqref = (sqref: string): Range[] =>
  sqref
    .trim()
    .split(/\s+/)
    .map(parseRange)
    .filter((r): r is Range => r !== null);

export function formatRange(r: Range): string {
  const a = cellRef(r.r1, r.c1);
  const b = cellRef(r.r2, r.c2);
  return a === b ? a : `${a}:${b}`;
}

export const formatSqref = (ranges: readonly Range[]): string =>
  ranges.map(formatRange).join(" ");

/** Excel's spelling of a sheet name inside a formula. */
export const quoteSheet = (title: string): string =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(title) && parseCell(title) === null
    ? title
    : `'${title.replace(/'/g, "''")}'`;

/** A reference inside a formula. */
export interface FormulaRef {
  /** The sheet named before "!", null for the formula's own sheet. */
  sheet: string | null;
  /** The last sheet of a 3-D reference such as `Jan:Mar!A1`. */
  lastSheet?: string;
  r1: number;
  r2: number;
  c1: number;
  c2: number;
  /** Written with a colon. */
  isRange: boolean;
  /** The row marks as written. */
  abs1: boolean;
  abs2: boolean;
  /** Whole columns: there are no row numbers to change. */
  wholeColumns: boolean;
  /** Joined by ":" to something that is not a plain reference, as in `A2:INDEX(…)`. */
  openEnded: boolean;
  /** The starting point of an OFFSET. */
  isOffset: boolean;
}

const CELL = String.raw`\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6}`;
const COLUMNS = String.raw`\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}`;
const ROWS = String.raw`\$?[1-9]\d{0,6}:\$?[1-9]\d{0,6}`;
const SHEET = String.raw`(?:'(?:[^']|'')+'|[^\s'"!(){}\[\],;:&=<>+\-*/^%#@$]+(?::[^\s'"!(){}\[\],;:&=<>+\-*/^%#@$]+)?)!`;
const AFTER = String.raw`(?![\w.(!\\\[\u0001])`;
/** Strings, structured references and external links first, so nothing inside them counts. */
const TOKEN = new RegExp(
  [
    String.raw`"(?:[^"]|"")*"`,
    String.raw`(?:'(?:[^']|'')*\[(?:[^']|'')*'|\[\d+\][^\s'"!(){}\[\],;:&=<>+\-*/^%]*)![$A-Za-z0-9:]*`,
    String.raw`(${SHEET})?(${CELL}(?::${CELL})?|${COLUMNS}|${ROWS})${AFTER}`,
    String.raw`'(?:[^']|'')*'!?`,
    String.raw`\d+(?:\.\d+)?(?:[eE][+-]?\d+)?`,
    String.raw`[A-Za-z_\\\u0080-\uffff][\w.\\?\u0080-\uffff]*!?`,
  ].join("|"),
  "gu",
);

const STRUCTURED = /\[/;

/** Replaces `[...]` groups of structured references by same-length filler, so their column names never look like cells. */
function maskStructured(formula: string): string {
  if (!STRUCTURED.test(formula)) return formula;
  let out = "";
  let depth = 0;
  let quote = "";
  for (let i = 0; i < formula.length; i++) {
    const ch = formula[i] as string;
    if (depth === 0 && quote !== "") {
      if (ch === quote) quote = "";
      out += ch;
    } else if (depth === 0 && (ch === '"' || ch === "'")) {
      quote = ch;
      out += ch;
    } else if (depth === 0 && ch === "[" && /^\[\d+\]/.test(formula.slice(i))) {
      const end = formula.indexOf("]", i);
      out += formula.slice(i, end + 1);
      i = end;
    } else if (ch === "'" && depth > 0) {
      // The escape character inside a structured reference.
      out += "\u0001\u0001".slice(0, Math.min(2, formula.length - i));
      i++;
    } else if (ch === "[") {
      depth++;
      out += "\u0001";
    } else if (ch === "]" && depth > 0) {
      depth--;
      out += "\u0001";
    } else out += depth > 0 ? "\u0001" : ch;
  }
  return out;
}

const unquote = (s: string): string =>
  s.startsWith("'") ? s.slice(1, -1).replace(/''/g, "'") : s;

function toRef(sheet: string | undefined, text: string): FormulaRef | null {
  const [a = "", b = a] = text.split(":");
  const range = parseRange(text);
  if (range === null) return null;
  const wholeColumns = !/\d/.test(text);
  const rowAbs = (s: string): boolean => /\$\d+$/.test(s);
  const row = (s: string): number => Number(/\d+$/.exec(s)?.[0] ?? 0);
  const names = sheet === undefined ? null : unquote(sheet.slice(0, -1));
  const [first = null, lastSheet] = names === null ? [] : names.split(":");
  return {
    sheet: first,
    ...(lastSheet !== undefined ? { lastSheet } : {}),
    c1: range.c1,
    c2: range.c2,
    r1: wholeColumns ? range.r1 : row(a),
    r2: wholeColumns ? range.r2 : row(b),
    isRange: text.includes(":"),
    abs1: rowAbs(a),
    abs2: rowAbs(b),
    wholeColumns,
    openEnded: false,
    isOffset: false,
  };
}

/** Rewrites the plain references of `formula`; `replace` gets the area as written and returns its new text, or null to keep it. */
function rewrite(
  formula: string,
  replace: (
    area: string,
    sheet: string | undefined,
    context: Pick<FormulaRef, "openEnded" | "isOffset">,
  ) => string | null,
): string {
  const masked = maskStructured(formula);
  let out = "";
  let at = 0;
  for (const m of masked.matchAll(TOKEN)) {
    const [token, sheet, area] = m;
    if (area === undefined) continue;
    const before = masked[m.index - 1] ?? "";
    // The tail of a longer name, such as `x.A1`, or the cell part of `#REF!A1`.
    if (/[\w.\\\u0001]/.test(before) || (sheet === undefined && before === "!"))
      continue;
    const end = m.index + token.length;
    const text = replace(area, sheet, {
      openEnded: before === ":" || masked[end] === ":",
      isOffset: /\bOFFSET\(\s*$/i.test(masked.slice(0, m.index)),
    });
    if (text === null) continue;
    out += formula.slice(at, m.index) + (sheet ?? "") + text;
    at = end;
  }
  return out + formula.slice(at);
}

/**
 * Calls `move` for every reference in `formula` that has row numbers and
 * writes the rows it returns; null keeps the reference as it is.
 */
export function mapFormula(
  formula: string,
  move: (ref: FormulaRef) => { r1: number; r2: number } | null,
): string {
  return rewrite(formula, (area, sheet, context) => {
    const ref = toRef(sheet, area);
    if (ref === null || ref.wholeColumns) return null;
    // `A10:A2` is legal: `move` gets the rows in order, and they are written back as they stood.
    const flipped = ref.r1 > ref.r2;
    const rows = move({
      ...ref,
      ...(flipped ? { r1: ref.r2, r2: ref.r1 } : {}),
      ...context,
    });
    if (rows === null) return null;
    const [first, second] = flipped ? [rows.r2, rows.r1] : [rows.r1, rows.r2];
    let n = 0;
    return area.replace(/\d+/g, () => String(n++ === 0 ? first : second));
  });
}

const wrap = (n: number, size: number): number => ((n % size) + size) % size;

/** The formula of a cell `rows` down and `cols` right of the one it was written for: relative parts move along. */
export function shiftFormula(
  formula: string,
  rows: number,
  cols: number,
): string {
  if (rows === 0 && cols === 0) return formula;
  const shiftPart = (part: string): string => {
    const [, mark = "", col = "", inner = "", row = ""] =
      /^(\$?)([A-Za-z]*)(\$?)(\d*)$/.exec(part) ?? [];
    // The mark of a whole row, `$5`, is caught as the column's.
    const colMark = col === "" ? "" : mark;
    const rowMark = col === "" ? mark : inner;
    const newCol =
      col === "" || colMark !== ""
        ? col
        : columnLetter(wrap(columnIndex(col) + cols, MAX_COLUMN));
    const newRow =
      row === "" || rowMark !== ""
        ? row
        : String(wrap(Number(row) - 1 + rows, MAX_ROW) + 1);
    return colMark + newCol + rowMark + newRow;
  };
  return rewrite(formula, (area) => area.split(":").map(shiftPart).join(":"));
}
