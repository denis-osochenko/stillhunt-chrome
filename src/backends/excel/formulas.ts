/** Finds and rewrites the cell references inside an Excel formula. */
import { colName, colIndexOf, MAX_COL, MAX_ROW } from "./refs";

export interface End {
  row?: number;
  col?: number;
  rowAbs?: boolean;
  colAbs?: boolean;
}

export interface FormulaRef {
  /** The sheet named before "!", unquoted; null without one. "A:B" for a 3-D reference. */
  sheet: string | null;
  external: boolean;
  /** One end for a cell; two for a range, whole columns or whole rows. */
  ends: [End] | [End, End];
  /** A range operator joins this reference to something that is not part of it. */
  joined: boolean;
}

const CELL = String.raw`\$?[A-Za-z]{1,3}\$?\d{1,7}`;
const REF = new RegExp(
  String.raw`(?:${CELL}(?::${CELL})?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?\d{1,7}:\$?\d{1,7})(?![\p{L}\p{N}_.(!\[])`,
  "uy",
);
const BARE_SHEET = String.raw`[\p{L}\p{N}_.]+`;
const PREFIX = new RegExp(
  String.raw`(?:'((?:[^']|'')+)'|((?:\[\d+\])?${BARE_SHEET}(?::${BARE_SHEET})?))!`,
  "uy",
);
const WORD = /[\p{L}\p{N}_.\\?]+/uy;

function parseEnd(s: string): End {
  const m = /^(\$?)([A-Za-z]*)(\$?)(\d*)$/.exec(s) as RegExpExecArray;
  const [, d1, letters, d2, digits] = m as unknown as string[];
  const end: End = {};
  if (letters) {
    end.col = colIndexOf(letters);
    if (d1) end.colAbs = true;
    if (digits) {
      end.row = Number(digits);
      if (d2) end.rowAbs = true;
    }
  } else {
    end.row = Number(digits);
    if (d1 || d2) end.rowAbs = true;
  }
  return end;
}

const endName = (e: End): string =>
  (e.col === undefined ? "" : (e.colAbs ? "$" : "") + colName(e.col)) +
  (e.row === undefined ? "" : (e.rowAbs ? "$" : "") + e.row);

const valid = (e: End): boolean =>
  (e.col === undefined || e.col <= MAX_COL) &&
  (e.row === undefined || (e.row >= 1 && e.row <= MAX_ROW));

/**
 * Calls `change` for every reference. Returning null keeps the source text;
 * returning ends rewrites the reference (the sheet prefix is kept as written).
 */
export function mapRefs(
  formula: string,
  change: (ref: FormulaRef) => End[] | null,
): string {
  let out = "";
  let copied = 0;
  let at = 0;
  const n = formula.length;
  while (at < n) {
    const ch = formula[at] as string;
    if (ch === '"') {
      // A string literal; "" is an escaped quote and simply restarts it.
      const i = formula.indexOf('"', at + 1);
      at = i < 0 ? n : i + 1;
      continue;
    }
    if (ch === "[" && !/^\[\d+\][\p{L}\p{N}_.]*!/u.test(formula.slice(at))) {
      // Structured table reference: nothing inside it moves.
      let depth = 0;
      while (at < n) {
        if (formula[at] === "'") at++;
        else if (formula[at] === "[") depth++;
        else if (formula[at] === "]" && --depth === 0) break;
        at++;
      }
      at++;
      continue;
    }
    PREFIX.lastIndex = at;
    const prefix = PREFIX.exec(formula);
    const start = prefix ? PREFIX.lastIndex : at;
    REF.lastIndex = start;
    const found = REF.exec(formula);
    if (found) {
      const ends = found[0].split(":").map(parseEnd) as FormulaRef["ends"];
      if (ends.every(valid)) {
        const name = prefix?.[1]?.replace(/''/g, "'") ?? prefix?.[2] ?? null;
        const external = name !== null && name.startsWith("[");
        const changed = change({
          sheet: name,
          external,
          ends,
          joined: formula[REF.lastIndex] === ":" || formula[at - 1] === ":",
        });
        if (changed) {
          out += formula.slice(copied, start) + changed.map(endName).join(":");
          copied = REF.lastIndex;
        }
        at = REF.lastIndex;
        continue;
      }
    }
    if (prefix) {
      at = start;
      continue;
    }
    if (ch === "'") {
      const i = formula.indexOf("'", at + 1);
      at = i < 0 ? n : i + 1;
      continue;
    }
    WORD.lastIndex = at;
    at = WORD.exec(formula) ? WORD.lastIndex : at + 1;
  }
  return out + formula.slice(copied);
}

/** A copy of a formula `rows` down and `cols` right: relative references follow. */
export function shiftFormula(
  formula: string,
  rows: number,
  cols: number,
): string {
  if (rows === 0 && cols === 0) return formula;
  const wrap = (v: number, size: number) => ((v % size) + size) % size;
  return mapRefs(formula, (ref) =>
    ref.ends.map((e) => {
      const next = { ...e };
      if (e.row !== undefined && !e.rowAbs)
        next.row = wrap(e.row - 1 + rows, MAX_ROW) + 1;
      if (e.col !== undefined && !e.colAbs)
        next.col = wrap(e.col + cols, MAX_COL + 1);
      return next;
    }),
  );
}
