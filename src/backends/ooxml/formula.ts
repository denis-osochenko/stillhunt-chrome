// The references of a formula (excel LLD §3.2). The formula is read token by
// token, so string literals, names and functions are never taken for cells.
import { cellText, parseCell, type CellRef } from "./a1";

export interface Reference {
  /** The tab it names, or the formula's own. */
  sheet: string;
  /** The last tab of a reference over several tabs. */
  sheetTo?: string;
  /** `Sheet!` as written; "" without a tab name. */
  prefix: string;
  from: CellRef;
  to?: CellRef;
  /**
   * A `:` beside it joins it to something this reference does not hold, as in
   * `A2:INDEX(…)`: it is one end of a range, not a cell.
   */
  open?: true;
  text: string;
}

const NAME = "[A-Za-z_\\u0080-\\uFFFF][\\w.\\u0080-\\uFFFF]*";
const QUOTED = "'(?:[^']|'')*'";
// A sheet ends at column XFD and row 1048576: `YTD2024` is a name, not a cell.
const COLUMN =
  "(?:[Xx][Ff][A-Da-d]|[Xx][A-Ea-e][A-Za-z]|[A-Wa-w][A-Za-z]{2}|[A-Za-z]{1,2})";
const ROW =
  "(?:104857[0-6]|10485[0-6]\\d|1048[0-4]\\d\\d|104[0-7]\\d{3}|10[0-3]\\d{4}|[1-9]\\d{0,5})";
const CELL = `\\$?${COLUMN}\\$?${ROW}`;
const BODY = `(?:${CELL}(?::${CELL})?|\\$?${COLUMN}:\\$?${COLUMN}|\\$?\\d+:\\$?\\d+)`;
const AFTER = "(?![\\w.(!\\u0080-\\uFFFF])";

const TOKEN = new RegExp(
  [
    `"(?:[^"]|"")*"`,
    // A reference to another workbook is not ours.
    `\\[\\d+\\](?:${NAME})?(?::${NAME})?!${BODY}`,
    `'\\[(?:[^']|'')*'!${BODY}`,
    // Structured references, nested brackets included.
    `\\[(?:[^\\[\\]']|'.|\\[(?:[^\\[\\]']|'.)*\\])*\\]`,
    `((?:${QUOTED}|${NAME}(?::${NAME})?)!)?(${BODY})${AFTER}`,
    `${QUOTED}`,
    `#REF!`,
    // Names, functions and numbers, whole, so no cell is found inside one.
    `\\$?[\\w.\\u0080-\\uFFFF]+`,
    `[\\s\\S]`,
  ].join("|"),
  "g",
);

const unquote = (s: string): string =>
  s.startsWith("'") ? s.slice(1, -1).replace(/''/g, "'") : s;

function reference(
  text: string,
  prefix: string,
  body: string,
  home: string,
): Reference {
  const [a = "", b] = body.split(":");
  const out: Reference = {
    sheet: home,
    prefix,
    from: parseCell(a),
    text,
  };
  if (b !== undefined) out.to = parseCell(b);
  if (prefix !== "") {
    const [first = "", second] = unquote(prefix.slice(0, -1)).split(":");
    out.sheet = first;
    if (second !== undefined) out.sheetTo = second;
  }
  return out;
}

/** `fn` returns the new text of a reference, or null to keep it. */
export function mapReferences(
  formula: string,
  home: string,
  fn: (r: Reference) => string | null,
): string {
  return formula.replace(
    TOKEN,
    (all, prefix: string | undefined, body: string | undefined, at: number) => {
      if (body === undefined) return all;
      const found = reference(all, prefix ?? "", body, home);
      if (joined(formula, at, at + all.length)) found.open = true;
      return fn(found) ?? all;
    },
  );
}

/** Whether a range operator stands before `start` or at `end`. */
function joined(formula: string, start: number, end: number): boolean {
  let before = start - 1;
  while (formula[before] === " ") before--;
  let after = end;
  while (formula[after] === " ") after++;
  return formula[before] === ":" || formula[after] === ":";
}

export function referencesOf(formula: string, home: string): Reference[] {
  const out: Reference[] = [];
  mapReferences(formula, home, (r) => {
    out.push(r);
    return null;
  });
  return out;
}

export const referenceText = (
  prefix: string,
  from: CellRef,
  to?: CellRef,
): string =>
  `${prefix}${cellText(from)}${to === undefined ? "" : `:${cellText(to)}`}`;

/** The formula as a copy `rows` down and `cols` right holds it: relative parts move. */
export function shiftFormula(
  formula: string,
  rows: number,
  cols: number,
): string {
  const shift = (c: CellRef): CellRef => ({
    ...c,
    row: c.row === null || c.rowAbs ? c.row : Math.max(1, c.row + rows),
    col: c.col === null || c.colAbs ? c.col : Math.max(0, c.col + cols),
  });
  return mapReferences(formula, "", (r) =>
    referenceText(r.prefix, shift(r.from), r.to && shift(r.to)),
  );
}
