/**
 * References inside formula text (excel LLD §6.3). Texts, numbers, errors, names, structured
 * references in brackets are never touched; references to other files never move with the jobs.
 */
import { columnLetters, columnNumber, MAX_COL, MAX_ROW } from "./refs";

/** One end of a reference; a whole column has no row, a whole row no column. */
interface End {
  colAbs: string;
  col: string;
  rowAbs: string;
  row: number;
}

export interface RefToken {
  start: number;
  end: number;
  /** The tab as named in the formula, without quotes; null: the tab the formula stands in. */
  sheet: string | null;
  /** A reference over several tabs, `First:Last!A5`. */
  sheets?: [string, string];
  a: End;
  /** Absent for a single cell. */
  b?: End;
  /** One side of `:` is something else, such as `A2:INDEX(…)`. */
  open: boolean;
  /** In another file, as in `[1]Tab!A1`. */
  external: boolean;
}

/** Rows of a reference: 1 to the last row for whole columns. */
export interface Rows {
  top: number;
  bottom: number;
}

const CELL = /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})/y;
const COLS = /(\$?)([A-Za-z]{1,3})\s*:\s*(\$?)([A-Za-z]{1,3})/y;
const ROWS = /(\$?)(\d{1,7})\s*:\s*(\$?)(\d{1,7})/y;
const COLON = /\s*:\s*/y;
/** Texts, errors, and numbers with an exponent, which would look like references. */
const SKIP =
  /"(?:[^"]|"")*"?|#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!)|(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?/y;
const QUOTED = /'((?:[^']|'')+)'!/y;
// Letters of any script, as names and tab names may have them.
const WORD = /[\p{L}_\\][\p{L}\p{N}_.\\?]*/uy;
const UNQUOTED_TAB = /((?:[\p{L}\p{N}_.\\]+)(?::[\p{L}\p{N}_.\\]+)?)!/uy;
const isWordChar = (ch: string | undefined): boolean =>
  ch !== undefined && /[\p{L}\p{N}_.\\?$]/u.test(ch);

function at(re: RegExp, text: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(text);
}

/** The end of a bracket group that opens at `i`, with groups inside it; `'` escapes a bracket. */
function bracketEnd(text: string, i: number): number {
  let depth = 0;
  for (let k = i; k < text.length; k++) {
    const ch = text[k];
    if (ch === "'") k++;
    else if (ch === "[") depth++;
    else if (ch === "]" && --depth === 0) return k + 1;
  }
  return text.length;
}

function cellAt(text: string, i: number): { end: number; value: End } | null {
  const m = at(CELL, text, i);
  if (m === null) return null;
  const end = i + m[0].length;
  const next = text[end];
  if (isWordChar(next) || next === "(" || next === "!" || next === "[")
    return null;
  const row = Number(m[4]);
  const col = m[2] as string;
  if (row < 1 || row > MAX_ROW || columnNumber(col) > MAX_COL) return null;
  return {
    end,
    value: { colAbs: m[1] ?? "", col, rowAbs: m[3] ?? "", row },
  };
}

/** A reference at `i`, behind its tab name if it has one. */
function refAt(
  text: string,
  i: number,
): Pick<RefToken, "a" | "b" | "end"> | null {
  const cols = at(COLS, text, i);
  if (cols && !/[\p{L}\p{N}_.\\?($![]/u.test(text[i + cols[0].length] ?? "")) {
    const [, colAbs = "", col = "", colAbs2 = "", col2 = ""] = cols;
    if (columnNumber(col) <= MAX_COL && columnNumber(col2) <= MAX_COL)
      return {
        end: i + cols[0].length,
        a: { colAbs, col, rowAbs: "", row: 0 },
        b: { colAbs: colAbs2, col: col2, rowAbs: "", row: 0 },
      };
  }
  const rows = at(ROWS, text, i);
  if (rows && !/[\p{L}\p{N}_.($![]/u.test(text[i + rows[0].length] ?? "")) {
    const [, rowAbs = "", row = "", rowAbs2 = "", row2 = ""] = rows;
    return {
      end: i + rows[0].length,
      a: { colAbs: "", col: "", rowAbs, row: Number(row) },
      b: { colAbs: "", col: "", rowAbs: rowAbs2, row: Number(row2) },
    };
  }
  const first = cellAt(text, i);
  if (first === null) return null;
  const colon = at(COLON, text, first.end);
  if (colon) {
    const second = cellAt(text, first.end + colon[0].length);
    if (second) return { end: second.end, a: first.value, b: second.value };
  }
  return { end: first.end, a: first.value };
}

/** The references of a formula, in order, also those to other files. */
function allReferences(formula: string): RefToken[] {
  const out: RefToken[] = [];
  let i = 0;
  // Whether the text before `i` ends with a `:` that belongs to something else than a reference.
  let afterColon = false;
  const push = (
    start: number,
    tab: { external: boolean; names: string[] } | null,
    ref: Pick<RefToken, "a" | "b" | "end">,
  ): void => {
    const open = afterColon || at(COLON, formula, ref.end) !== null;
    const [first, last] = tab?.names ?? [];
    out.push({
      start,
      ...ref,
      sheet: first ?? null,
      ...(first !== undefined && last !== undefined
        ? { sheets: [first, last] }
        : {}),
      open,
      external: tab?.external ?? false,
    });
    i = ref.end;
  };
  while (i < formula.length) {
    const ch = formula[i] as string;
    if (ch === " " || ch === "\n" || ch === "\r" || ch === "\t") {
      i++;
      continue;
    }
    if (ch === ":") {
      afterColon = true;
      i++;
      continue;
    }
    if (ch === "[") {
      // `[1]Tab!A1` is another file; anything else is a structured reference.
      const end = bracketEnd(formula, i);
      const tab = at(UNQUOTED_TAB, formula, end);
      const start = i;
      i = end + (tab?.[0].length ?? 0);
      const ref = tab && refAt(formula, i);
      if (ref)
        push(
          start,
          { external: true, names: [formula.slice(start, i - 1)] },
          ref,
        );
      afterColon = false;
      continue;
    }
    const quoted = at(QUOTED, formula, i);
    const plain = quoted ? null : at(UNQUOTED_TAB, formula, i);
    const tab = quoted ?? plain;
    if (tab) {
      const written = (tab[1] as string).replaceAll("''", "'");
      const start = i;
      i += tab[0].length;
      const ref = refAt(formula, i);
      if (ref)
        push(
          start,
          {
            external: written.includes("["),
            names: written.includes(":") ? written.split(":") : [written],
          },
          ref,
        );
      afterColon = false;
      continue;
    }
    const ref = refAt(formula, i);
    if (ref) {
      push(i, null, ref);
      afterColon = false;
      continue;
    }
    afterColon = false;
    const skip = at(SKIP, formula, i) ?? at(WORD, formula, i);
    i += skip && skip[0].length > 0 ? skip[0].length : 1;
  }
  return out;
}

/** The references of a formula to tabs of its own file, in order. */
export const references = (formula: string): RefToken[] =>
  allReferences(formula).filter((ref) => !ref.external);

export function rowsOf(ref: RefToken): Rows {
  if (ref.a.row === 0) return { top: 1, bottom: MAX_ROW };
  const other = ref.b?.row ?? ref.a.row;
  return {
    top: Math.min(ref.a.row, other),
    bottom: Math.max(ref.a.row, other),
  };
}

const printEnd = (e: End): string =>
  `${e.colAbs}${e.col}${e.rowAbs}${e.row === 0 ? "" : e.row}`;

/** Writes the references again with other ends; everything else in the text stays as it is. */
function rewrite(
  formula: string,
  change: (ref: RefToken) => { a: End; b?: End } | "gone" | null,
): string {
  let out = "";
  let from = 0;
  for (const ref of allReferences(formula)) {
    const next = change(ref);
    if (next === null) continue;
    const text = formula.slice(ref.start, ref.end);
    // The tab name ends at the last `!`: the reference itself has none.
    const tab = text.slice(0, text.lastIndexOf("!") + 1);
    const rest =
      next === "gone"
        ? "#REF!"
        : printEnd(next.a) + (next.b ? `:${printEnd(next.b)}` : "");
    out += formula.slice(from, ref.start) + tab + rest;
    from = ref.end;
  }
  return out + formula.slice(from);
}

/** New rows for the two ends of a reference, each in its place. */
export type Ends = readonly [number, number];

/**
 * `fn` gives the new rows of a reference to this file, "gone" for one whose row was deleted, or
 * null to leave it as it is.
 */
export function mapRefs(
  formula: string,
  fn: (ref: RefToken, rows: Rows) => Rows | Ends | "gone" | null,
): string {
  return rewrite(formula, (ref) => {
    if (ref.external || ref.a.row === 0) return null;
    const rows = rowsOf(ref);
    const next = fn(ref, rows);
    if (next === "gone") return "gone";
    if (next !== null && "length" in next) {
      const [one, two] = next;
      return {
        a: { ...ref.a, row: one },
        ...(ref.b ? { b: { ...ref.b, row: two } } : {}),
      };
    }
    if (next === null || (next.top === rows.top && next.bottom === rows.bottom))
      return null;
    if (ref.b === undefined) return { a: { ...ref.a, row: next.top } };
    const down = ref.a.row <= ref.b.row;
    return {
      a: { ...ref.a, row: down ? next.top : next.bottom },
      b: { ...ref.b, row: down ? next.bottom : next.top },
    };
  });
}

const wrap = (n: number, max: number): number =>
  ((((n - 1) % max) + max) % max) + 1;

/**
 * The formula as it reads `rows` further down and `cols` to the right: parts without `$` move,
 * in references to other files too.
 */
export function shiftRefs(formula: string, rows: number, cols: number): string {
  if (rows === 0 && cols === 0) return formula;
  const move = (e: End): End => ({
    ...e,
    row: e.row === 0 || e.rowAbs !== "" ? e.row : wrap(e.row + rows, MAX_ROW),
    col:
      e.col === "" || e.colAbs !== "" || cols === 0
        ? e.col
        : columnLetters(wrap(columnNumber(e.col) + cols, MAX_COL)),
  });
  return rewrite(formula, (ref) => ({
    a: move(ref.a),
    ...(ref.b ? { b: move(ref.b) } : {}),
  }));
}
