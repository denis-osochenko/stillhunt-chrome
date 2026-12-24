/** Cell references inside formulas and `sqref` lists: find them, and rewrite the ones that point at rows that moved. */
import { columnLetter } from "@/tracker/formulas";

export const MAX_ROW = 1048576;
export const MAX_COLUMN = 16384;

/** One corner of a reference; `row` and `col` are 1-based. */
export interface Corner {
  col: number;
  colAbs: boolean;
  row: number;
  rowAbs: boolean;
}

/** An area of a sheet: a cell, a range, whole columns (rows 1 to the last) or whole rows. */
export interface Area {
  kind: "cells" | "columns" | "rows";
  from: Corner;
  /** Absent for a single cell. */
  to?: Corner;
}

export interface FormulaRef extends Area {
  /** The sheet named in front of it; undefined for the formula's own sheet. */
  sheet: string | undefined;
  /** The sheet prefix as written, with its `!`; "" without one. */
  prefix: string;
  /** Names several sheets (`Jan:Mar!A1`). */
  spans: boolean;
  /** An end of a range built by a function or a second prefixed reference (`A2:INDEX(…)`). */
  open: boolean;
  /** The single cell `OFFSET` counts from. */
  anchor: boolean;
}

export function columnNumber(letters: string): number {
  let n = 0;
  for (const c of letters.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64;
  return n;
}

const PREFIX =
  /(?:'((?:[^']|'')+)'|((?:\[\d+\])?[\p{L}_\\][\p{L}\p{N}_.\\?]*(?::[\p{L}_\\][\p{L}\p{N}_.\\?]*)?))!/uy;
const CELLS =
  /(\$?)([A-Z]{1,3})(\$?)([1-9]\d{0,6})(?::(\$?)([A-Z]{1,3})(\$?)([1-9]\d{0,6}))?(?![\p{L}\p{N}_.(!])/iuy;
const COLUMNS = /(\$?)([A-Z]{1,3}):(\$?)([A-Z]{1,3})(?![\p{L}\p{N}_.(!])/iuy;
const ROWS = /(\$?)([1-9]\d{0,6}):(\$?)([1-9]\d{0,6})(?![\p{L}\p{N}_.(!])/uy;
/** Text that never holds a reference: strings, error values, names, functions, numbers. */
const OTHER =
  /"(?:[^"]|"")*"|#[A-Z/0-9]+[!?]?|[\p{L}_\\][\p{L}\p{N}_.\\?]*|\d+(?:\.\d*)?(?:E[+-]?\d+)?|\.\d+/iuy;

/** What stands before the first argument of `OFFSET`. */
const ANCHOR = /(?<![\p{L}\p{N}_.])OFFSET\(\s*$/iu;

function match(re: RegExp, s: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(s);
}

function areaAt(s: string, at: number): { area: Area; end: number } | null {
  const c = match(CELLS, s, at);
  if (c !== null) {
    const corner = (i: number): Corner => ({
      colAbs: c[i] === "$",
      col: columnNumber(c[i + 1] as string),
      rowAbs: c[i + 2] === "$",
      row: Number(c[i + 3]),
    });
    const from = corner(1);
    const to = c[6] === undefined ? undefined : corner(5);
    // Letters past XFD are a name (`XLS2026`), not a cell.
    const real = (k: Corner): boolean =>
      k.col <= MAX_COLUMN && k.row <= MAX_ROW;
    if (real(from) && (to === undefined || real(to)))
      return {
        area: { kind: "cells", from, ...(to ? { to } : {}) },
        end: CELLS.lastIndex,
      };
    return null;
  }
  const w = match(COLUMNS, s, at);
  if (w !== null)
    return {
      area: {
        kind: "columns",
        from: {
          colAbs: w[1] === "$",
          col: columnNumber(w[2] as string),
          rowAbs: true,
          row: 1,
        },
        to: {
          colAbs: w[3] === "$",
          col: columnNumber(w[4] as string),
          rowAbs: true,
          row: MAX_ROW,
        },
      },
      end: COLUMNS.lastIndex,
    };
  const r = match(ROWS, s, at);
  if (r !== null)
    return {
      area: {
        kind: "rows",
        from: { colAbs: true, col: 1, rowAbs: r[1] === "$", row: Number(r[2]) },
        to: {
          colAbs: true,
          col: MAX_COLUMN,
          rowAbs: r[3] === "$",
          row: Number(r[4]),
        },
      },
      end: ROWS.lastIndex,
    };
  return null;
}

/** Skips a `[...]` part: a structured reference such as `Jobs[[#Data],[Company]]`. */
function skipBrackets(s: string, at: number): number {
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    if (s[i] === "'") i++;
    else if (s[i] === "[") depth++;
    else if (s[i] === "]" && --depth === 0) return i + 1;
  }
  return s.length;
}

const cornerText = (c: Corner, kind: Area["kind"]): string =>
  (kind === "rows" ? "" : (c.colAbs ? "$" : "") + columnLetter(c.col - 1)) +
  (kind === "columns" ? "" : (c.rowAbs ? "$" : "") + String(c.row));

export const areaText = (a: Area): string =>
  cornerText(a.from, a.kind) +
  (a.to === undefined ? "" : ":" + cornerText(a.to, a.kind));

/**
 * The formula with every reference replaced by what `fn` returns for it (an
 * area, or null for `#REF!`). The rest of the text is kept as written. A
 * reference into another workbook is not passed on.
 */
export function mapRefs(
  formula: string,
  fn: (ref: FormulaRef) => Area | null,
): string {
  let out = "";
  let at = 0;
  while (at < formula.length) {
    const ch = formula[at] as string;
    if (ch === "[") {
      const end = skipBrackets(formula, at);
      // `[1]Sheet!A1`: the workbook number belongs to the prefix below.
      if (match(PREFIX, formula, at) === null) {
        out += formula.slice(at, end);
        at = end;
        continue;
      }
    }
    const p = ch === '"' || ch === "#" ? null : match(PREFIX, formula, at);
    const start = p === null ? at : PREFIX.lastIndex;
    const found = ch === '"' || ch === "#" ? null : areaAt(formula, start);
    if (found !== null) {
      const name = p === null ? undefined : (p[1]?.replace(/''/g, "'") ?? p[2]);
      const { area, end } = found;
      const ref: FormulaRef = {
        ...area,
        sheet: name,
        prefix: p?.[0] ?? "",
        spans: name?.includes(":") ?? false,
        open: formula[at - 1] === ":" || formula[end] === ":",
        anchor:
          area.to === undefined &&
          ANCHOR.test(formula.slice(Math.max(0, at - 16), at)),
      };
      if (name?.includes("[")) out += formula.slice(at, end);
      else {
        const next = fn(ref);
        out +=
          next === null
            ? "#REF!"
            : next === ref
              ? formula.slice(at, end)
              : ref.prefix + areaText(next);
      }
      at = end;
      continue;
    }
    if (p !== null) {
      // A name on another sheet, or `Sheet!#REF!`.
      out += p[0];
      at = start;
      continue;
    }
    const other = match(OTHER, formula, at);
    const end = other === null ? at + 1 : OTHER.lastIndex;
    out += formula.slice(at, end);
    at = end;
  }
  return out;
}

/** A row or column moved past the edge of the sheet comes in at the other side, as in Excel. */
export const wrap = (n: number, max: number): number =>
  ((((n - 1) % max) + max) % max) + 1;

/** The formula of a shared-formula cell: relative references moved by the distance from the master cell. */
export function shiftFormula(
  formula: string,
  rows: number,
  columns: number,
): string {
  if (rows === 0 && columns === 0) return formula;
  return mapRefs(formula, (ref) => {
    const move = (c: Corner): Corner => ({
      ...c,
      row: c.rowAbs ? c.row : wrap(c.row + rows, MAX_ROW),
      col: c.colAbs ? c.col : wrap(c.col + columns, MAX_COLUMN),
    });
    return {
      kind: ref.kind,
      from: move(ref.from),
      ...(ref.to ? { to: move(ref.to) } : {}),
    };
  });
}

/** 1-based inclusive bounds of a plain `A1` or `A1:B2` reference (dollars allowed), as in `ref` and `sqref` attributes. */
export interface Bounds {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export function parseBounds(ref: string): Bounds | null {
  const found = areaAt(ref, 0);
  if (found === null || found.end !== ref.length) return null;
  const { from, to = from } = found.area;
  return {
    top: Math.min(from.row, to.row),
    bottom: Math.max(from.row, to.row),
    left: Math.min(from.col, to.col),
    right: Math.max(from.col, to.col),
  };
}

export function boundsText(b: Bounds): string {
  const from = columnLetter(b.left - 1) + b.top;
  const to = columnLetter(b.right - 1) + b.bottom;
  return from === to ? from : `${from}:${to}`;
}

/** The areas of a space-separated `sqref`; one that cannot be read is left out. */
export const parseSqref = (sqref: string): Bounds[] =>
  sqref
    .split(/\s+/)
    .map(parseBounds)
    .filter((b): b is Bounds => b !== null);

export const sqrefText = (areas: Bounds[]): string =>
  areas.map(boundsText).join(" ");
