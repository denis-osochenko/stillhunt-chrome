/**
 * A formula tokenizer and reference rewriter (excel LLD §6.2). Only real
 * references are found: not text in strings, function names or structured
 * references.
 */
import { columnIndex, columnName, MAX_COLUMN, MAX_ROW } from "./cells";
import type { RowSpan } from "./row-map";

export interface Point {
  col?: number;
  row?: number;
  absCol: boolean;
  absRow: boolean;
}

export interface Ref {
  /** The sheet prefix as written, "!" included; "" without one. */
  prefix: string;
  sheet?: string;
  /** The last sheet of a 3-D span. */
  sheetEnd?: string;
  /** Points into another workbook. */
  external: boolean;
  from: Point;
  to?: Point;
}

export type Token =
  | { type: "ref"; text: string; ref: Ref }
  | {
      type: "text" | "func" | "name" | "string" | "space" | "op" | "struct";
      text: string;
    };

const SPACE = /\s+/y;
const STRING = /"(?:[^"]|"")*"?/y;
const ERROR =
  /#(?:REF!|N\/A|DIV\/0!|VALUE!|NAME\?|NUM!|NULL!|SPILL!|CALC!|GETTING_DATA)/y;
const QUOTED = /'(?:[^']|'')*'!/y;
const PLAIN_NAME = "[^\\s'\"!:,;()\\[\\]{}+\\-*\\/^&=<>%#]+";
const PLAIN = new RegExp(
  `(?:\\[\\d+\\])?(?:${PLAIN_NAME}(?::${PLAIN_NAME})?)?!`,
  "y",
);
const CELL = "\\$?[A-Za-z]{1,3}\\$?\\d{1,7}";
const END = "(?![\\p{L}\\p{N}_.(\\[!])";
const REF = new RegExp(
  `(?:${CELL}(?::${CELL})?|\\$?[A-Za-z]{1,3}:\\$?[A-Za-z]{1,3}|\\$?\\d{1,7}:\\$?\\d{1,7})${END}`,
  "uy",
);
const NAME = /[\p{L}_\\][\p{L}\p{N}_.\\?]*/uy;
const NUMBER = /\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const POINT = /^(\$?)([A-Za-z]*)(\$?)(\d*)$/;

function match(re: RegExp, text: string, at: number): string | null {
  re.lastIndex = at;
  return re.exec(text)?.[0] ?? null;
}

function point(text: string): Point | null {
  const m = POINT.exec(text) as RegExpExecArray;
  const [, d1, letters, d2, digits] = m as unknown as string[];
  const out: Point = {
    absCol: letters ? d1 === "$" : false,
    absRow: digits ? (letters ? d2 === "$" : d1 === "$" || d2 === "$") : false,
  };
  if (letters) out.col = columnIndex(letters);
  if (digits) out.row = Number(digits);
  if (out.col !== undefined && out.col >= MAX_COLUMN) return null;
  if (out.row !== undefined && (out.row < 1 || out.row > MAX_ROW)) return null;
  return out;
}

function makeRef(prefix: string, area: string): Ref | null {
  const [a = "", b] = area.split(":");
  const from = point(a);
  const to = b === undefined ? undefined : point(b);
  if (from === null || to === null) return null;
  const ref: Ref = { prefix, external: false, from, ...(to ? { to } : {}) };
  if (prefix !== "") {
    let name = prefix.slice(0, -1);
    if (name.startsWith("'")) name = name.slice(1, -1).replace(/''/g, "'");
    ref.external = name.includes("[") || name === "";
    const [first = "", last] = name.split(":");
    ref.sheet = first;
    if (last !== undefined) ref.sheetEnd = last;
  }
  return ref;
}

/** The end of the bracketed part opening at `at`; `'` escapes the next character. */
function bracketed(text: string, at: number): number {
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    if (c === "'") i++;
    else if (c === "[") depth++;
    else if (c === "]" && --depth === 0) return i + 1;
  }
  return text.length;
}

export function tokenize(formula: string): Token[] {
  const out: Token[] = [];
  let at = 0;
  const push = (type: Exclude<Token["type"], "ref">, text: string): void => {
    out.push({ type, text });
    at += text.length;
  };
  const pushRef = (prefix: string): boolean => {
    const area = match(REF, formula, at + prefix.length);
    const ref = area === null ? null : makeRef(prefix, area);
    if (ref === null) return false;
    const text = prefix + (area as string);
    out.push({ type: "ref", text, ref });
    at += text.length;
    return true;
  };
  while (at < formula.length) {
    let found: string | null;
    if ((found = match(SPACE, formula, at))) push("space", found);
    else if ((found = match(STRING, formula, at))) push("string", found);
    else if ((found = match(ERROR, formula, at))) push("text", found);
    else if (
      (found = match(QUOTED, formula, at) ?? match(PLAIN, formula, at))
    ) {
      // A prefix before a name or #REF! stays as written.
      if (!pushRef(found)) push("text", found);
    } else if (pushRef("")) continue;
    else if (formula[at] === "[")
      push("struct", formula.slice(at, bracketed(formula, at)));
    else if ((found = match(NAME, formula, at))) {
      const next = formula[at + found.length];
      if (next === "[")
        push(
          "struct",
          formula.slice(at, bracketed(formula, at + found.length)),
        );
      else push(next === "(" ? "func" : "name", found);
    } else if ((found = match(NUMBER, formula, at))) push("text", found);
    else push("op", formula[at] as string);
  }
  return joinSheetRanges(out);
}

/** `Tracker!A2:Tracker!A6` names one area. */
function joinSheetRanges(tokens: Token[]): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const a = tokens[i] as Token;
    const b = tokens[i + 2];
    if (
      a.type === "ref" &&
      tokens[i + 1]?.text === ":" &&
      b?.type === "ref" &&
      a.ref.prefix !== "" &&
      a.ref.sheet === b.ref.sheet &&
      !a.ref.to &&
      !b.ref.to
    ) {
      out.push({
        type: "ref",
        text: `${a.text}:${b.text}`,
        ref: { ...a.ref, to: b.ref.from },
      });
      i += 2;
    } else out.push(a);
  }
  return out;
}

export function refsOf(formula: string): Ref[] {
  return tokenize(formula).flatMap((t) => (t.type === "ref" ? [t.ref] : []));
}

/** The rows a reference covers; null for whole columns. */
export function rowsOf(ref: Ref): RowSpan | null {
  const a = ref.from.row;
  if (a === undefined) return null;
  const b = ref.to?.row ?? a;
  return { from: Math.min(a, b), to: Math.max(a, b) };
}

/** The reference with its rows replaced, keeping which end is which. */
export function withRows(ref: Ref, rows: RowSpan): Ref {
  if (ref.from.row === undefined) return ref;
  const flipped = ref.from.row > (ref.to?.row ?? ref.from.row);
  return {
    ...ref,
    from: { ...ref.from, row: flipped ? rows.to : rows.from },
    ...(ref.to
      ? { to: { ...ref.to, row: flipped ? rows.from : rows.to } }
      : {}),
  };
}

function renderPoint(p: Point): string {
  const col =
    p.col === undefined ? "" : (p.absCol ? "$" : "") + columnName(p.col);
  const row = p.row === undefined ? "" : (p.absRow ? "$" : "") + String(p.row);
  return col + row;
}

export const renderArea = (ref: Ref): string =>
  renderPoint(ref.from) + (ref.to ? `:${renderPoint(ref.to)}` : "");

export const renderRef = (ref: Ref): string => ref.prefix + renderArea(ref);

/**
 * The formula with each reference `change` returns another one for rewritten;
 * an unchanged formula comes back as written.
 */
export function rewriteRefs(
  formula: string,
  change: (ref: Ref) => Ref | null,
): string {
  return tokenize(formula)
    .map((t) => {
      if (t.type !== "ref") return t.text;
      const next = change(t.ref);
      if (next === null) return "#REF!";
      return renderRef(next) === renderRef(t.ref) ? t.text : renderRef(next);
    })
    .join("");
}

/** `rows` down and `cols` right: what a copy of the formula would say there. */
export function translateFormula(
  formula: string,
  rows: number,
  cols: number,
): string {
  const move = (p: Point): Point | null => {
    const out = { ...p };
    if (out.row !== undefined && !out.absRow) out.row += rows;
    if (out.col !== undefined && !out.absCol) out.col += cols;
    const inside =
      (out.row === undefined || (out.row >= 1 && out.row <= MAX_ROW)) &&
      (out.col === undefined || (out.col >= 0 && out.col < MAX_COLUMN));
    return inside ? out : null;
  };
  return rewriteRefs(formula, (ref) => {
    const from = move(ref.from);
    const to = ref.to ? move(ref.to) : undefined;
    if (from === null || to === null) return null;
    return { ...ref, from, ...(to ? { to } : {}) };
  });
}

/** Whether a `:` joins the reference at `at` to something computed (`A2:INDEX(…)`). */
export function isDynamicRange(tokens: readonly Token[], at: number): boolean {
  const next = (from: number, step: number): Token | undefined => {
    let i = from + step;
    while (tokens[i]?.type === "space") i += step;
    return tokens[i];
  };
  for (const step of [1, -1]) {
    let i = at + step;
    while (tokens[i]?.type === "space") i += step;
    if (tokens[i]?.text === ":" && next(i, step) !== undefined) return true;
  }
  return false;
}
