import { MAX_COL, MAX_ROW, colIndex, colLetters } from "./a1";
import type { RowMap } from "./row-map";
import {
  CELL_SHAPE,
  isOp,
  skipWs,
  sheetPrefix,
  tokenise,
  type Tok,
} from "./formula-tokens";

/** A reference that cannot be kept right when rows move (excel HLD §4.1). */
export class PartialRefError extends Error {
  constructor(readonly why: "partial" | "tabs" | "relative") {
    super(`reference cannot be kept right: ${why}`);
    this.name = "PartialRefError";
  }
}

export interface RefScope {
  /** The tracker tab. */
  main: string;
  /** The tab the formula sits on; unnamed references point here. */
  home: string;
  /** Every tab of the workbook, in tab order. */
  tabs: readonly string[];
  /** The 1-based row of the formula's own cell; set only for a cell or sparkline on the main tab. */
  row?: number;
}

// ---- words and ends -------------------------------------------------------

interface Shape {
  kind: "cell" | "col" | "row";
  colAbs: boolean;
  letters: string;
  col: number;
  rowAbs: boolean;
  row: number;
}

/** One end of a reference. `sheet` is the tab named in front of it, null for the formula's own tab. */
interface RefEnd extends Shape {
  token: number;
  sheet: string | null;
  /** The open end of `A2:A`: a column with no row, read as running to the bottom. */
  open: boolean;
}

const WORD_CELL = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]*)$/;
const WORD_COL = /^(\$?)([A-Za-z]{1,3})$/;
const WORD_ROW = /^(\$?)([1-9][0-9]*)$/;

/** Reads a word as a cell, a whole column or a whole row; null when it is none of them or lies outside the grid. */
function classify(w: string): Shape | null {
  let m = WORD_CELL.exec(w);
  if (m) {
    const col = colIndex(m[2] ?? "");
    const row = Number(m[4]);
    if (col > MAX_COL || row > MAX_ROW) return null;
    return {
      kind: "cell",
      colAbs: m[1] === "$",
      letters: m[2] ?? "",
      col,
      rowAbs: m[3] === "$",
      row,
    };
  }
  m = WORD_COL.exec(w);
  if (m) {
    const col = colIndex(m[2] ?? "");
    if (col > MAX_COL) return null;
    return {
      kind: "col",
      colAbs: m[1] === "$",
      letters: m[2] ?? "",
      col,
      rowAbs: false,
      row: 0,
    };
  }
  m = WORD_ROW.exec(w);
  if (m) {
    const row = Number(m[2]);
    if (row > MAX_ROW) return null;
    return {
      kind: "row",
      colAbs: false,
      letters: "",
      col: 0,
      rowAbs: m[1] === "$",
      row,
    };
  }
  return null;
}

/** The end at token `p`; null when the word is not a reference, or is a function or structured reference. */
function endAt(t: Tok[], p: number, sheet: string | null): RefEnd | null {
  const tok = t[p];
  if (!tok || tok.kind !== "word") return null;
  const next = t[p + 1];
  if (next && (isOp(next, "(") || next.kind === "bracket")) return null;
  const shape = classify(tok.raw);
  return shape ? { ...shape, token: p, sheet, open: false } : null;
}

// ---- references -------------------------------------------------------------

interface Ref {
  /** The first token of the first end (after any sheet prefix). */
  body: number;
  /** Exclusive: the token after the reference, including a spill mark. */
  stop: number;
  external: boolean;
  /** Set for `First:Last!` over several tabs. */
  span3d: [string, string] | null;
  /** The ends, in order; empty when the tokens are a prefix that does not lead to a reference. */
  ends: RefEnd[];
  /** A range that could not be read whole (another end missing, or more than two ends). */
  broken: boolean;
}

/** One end after a colon, with its own optional tab name. */
function nextEnd(
  t: Tok[],
  q: number,
  sheet: string | null,
): { end: RefEnd; external: boolean } | null {
  const pre = sheetPrefix(t, q);
  if (pre && pre.names.length === 2) return null;
  const end = pre
    ? endAt(t, pre.next, pre.names[0] ?? null)
    : endAt(t, q, sheet);
  return end ? { end, external: pre?.external ?? false } : null;
}

/** The reference that starts at token `i`, or null when no reference starts there. */
function parseRefAt(t: Tok[], i: number): Ref | null {
  const kind = t[i]?.kind;
  if (kind !== "word" && kind !== "quoted" && kind !== "bracket") return null;
  const pre = sheetPrefix(t, i);
  if (!pre && kind !== "word") return null;
  const p0 = pre ? pre.next : i;
  const sheet = pre && pre.names.length === 1 ? (pre.names[0] ?? null) : null;
  const span3d =
    pre && pre.names.length === 2 ? (pre.names as [string, string]) : null;
  const external = pre?.external ?? false;
  const prefixOnly = (): Ref => ({
    body: p0,
    stop: p0,
    external,
    span3d,
    ends: [],
    broken: false,
  });

  const first = endAt(t, p0, sheet);
  if (!first) return pre ? prefixOnly() : null;
  let k = skipWs(t, p0 + 1);
  if (!isOp(t[k], ":") && first.kind !== "cell")
    return pre ? prefixOnly() : null;

  const ref: Ref = {
    body: p0,
    stop: p0 + 1,
    external,
    span3d,
    ends: [first],
    broken: false,
  };
  while (isOp(t[k], ":")) {
    const got = nextEnd(t, skipWs(t, k + 1), sheet);
    if (!got) {
      ref.broken = true;
      break;
    }
    ref.ends.push(got.end);
    ref.external = ref.external || got.external;
    ref.stop = got.end.token + 1;
    k = skipWs(t, ref.stop);
  }
  if (ref.ends.length > 2) ref.broken = true;
  if (ref.ends.length === 2) {
    const [a, b] = ref.ends as [RefEnd, RefEnd];
    if (a.kind === "cell" && b.kind === "col") b.open = true;
    else if (a.kind !== b.kind) ref.broken = true;
  }
  if (t[ref.stop]?.kind === "hash") ref.stop++;
  return ref;
}

/** A cell-shaped word that is not on the grid, followed by a colon: refused rather than read as two cells. */
function unreadableRange(t: Tok[], i: number): boolean {
  return (
    t[i]?.kind === "word" &&
    CELL_SHAPE.test(t[i]?.raw ?? "") &&
    isOp(t[skipWs(t, i + 1)], ":")
  );
}

function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Whether the main tab lies between the two named tabs, ends included, in tab order. */
function tabsBetween([a, b]: [string, string], scope: RefScope): boolean {
  if (same(a, scope.main) || same(b, scope.main)) return true;
  const index = (n: string) => scope.tabs.findIndex((x) => same(x, n));
  const ia = index(a);
  const ib = index(b);
  if (ia < 0 || ib < 0) return true;
  const im = index(scope.main);
  return im >= 0 && Math.min(ia, ib) <= im && im <= Math.max(ia, ib);
}

/** Writes an end with its `$` marks; the column keeps its spelling unless it moved. */
function render(e: RefEnd, col: number, row: number): string {
  const letters = col === e.col ? e.letters : colLetters(col);
  const colPart = e.kind === "row" ? "" : `${e.colAbs ? "$" : ""}${letters}`;
  const rowPart = e.kind === "col" ? "" : `${e.rowAbs ? "$" : ""}${row}`;
  return colPart + rowPart;
}

// ---- mapping ----------------------------------------------------------------

/**
 * How a reference to the job rows follows a change: a span (refused when it covers
 * only some rows), the filter range (from the header to the last job row), or kept
 * as it is when it covers only some rows (print areas, excel HLD §4.1).
 */
export type Follow = "span" | "filter" | "keep";

/** Whether a formula has a reference that reads as a cell on the main tab. */
export function touches(formula: string, scope: RefScope): boolean {
  const t = tokenise(formula);
  for (let i = 0; i < t.length; i++) {
    const ref = parseRefAt(t, i);
    if (!ref || ref.external) continue;
    i = ref.stop - 1;
    if (ref.span3d) {
      if (tabsBetween(ref.span3d, scope)) return true;
    } else if (ref.ends.some((e) => same(e.sheet ?? scope.home, scope.main))) {
      return true;
    }
  }
  return false;
}

type Replacements = Map<number, string>;

function moveRow(e: RefEnd, row: number, out: Replacements): void {
  if (row !== e.row) out.set(e.token, render(e, e.col, row));
}

/** Rows read as the job rows move: a cell by `row`, a range by `span`. */
function mapRows(
  ends: RefEnd[],
  map: RowMap,
  out: Replacements,
  follow: Follow = "span",
  own?: number,
): void {
  if (ends.length === 1) {
    const [e] = ends as [RefEnd];
    if (e.kind === "cell") moveRow(e, map.row(e.row), out);
    return;
  }
  const [x, y] = ends as [RefEnd, RefEnd];
  if (x.kind === "col") return;
  const rowOf = (e: RefEnd) => (e.open ? MAX_ROW : e.row);
  const a = rowOf(x);
  const b = rowOf(y);
  // A range inside one job row follows that row (excel HLD §4.1). With one job row it
  // is that row only when the formula sits in it; otherwise it is the whole list.
  if (
    follow !== "filter" &&
    a === b &&
    a >= 2 &&
    a <= map.last &&
    (map.last > 2 || own === a)
  ) {
    moveRow(x, map.row(a), out);
    moveRow(y, map.row(a), out);
    return;
  }
  const s = follow === "filter" ? map.filterSpan(a, b) : map.span(a, b);
  if (!s) {
    if (follow === "keep") return;
    throw new PartialRefError("partial");
  }
  const xLow = a <= b;
  moveRow(x, xLow ? s.from : s.to, out);
  if (!y.open) moveRow(y, xLow ? s.to : s.from, out);
}

/** A colour rule or validation: relative rows move by the area's own change, absolute ones map as usual. */
function mapRelative(
  ends: RefEnd[],
  delta: number,
  map: RowMap,
  out: Replacements,
  follow: Follow,
  own?: number,
): void {
  const moved = (e: RefEnd): number => {
    const n = e.row + delta;
    if (n < 1 || n > MAX_ROW) throw new PartialRefError("partial");
    return n;
  };
  if (ends.length === 1) {
    const [e] = ends as [RefEnd];
    if (e.kind === "cell")
      moveRow(e, e.rowAbs ? map.row(e.row) : moved(e), out);
    return;
  }
  const [x, y] = ends as [RefEnd, RefEnd];
  if (x.kind === "col") return;
  if (y.open) {
    if (x.rowAbs) mapRows(ends, map, out, follow, own);
    else moveRow(x, moved(x), out);
    return;
  }
  if (!x.rowAbs && !y.rowAbs) {
    moveRow(x, moved(x), out);
    moveRow(y, moved(y), out);
  } else if (x.rowAbs && y.rowAbs) {
    mapRows(ends, map, out, follow, own);
  } else {
    // One absolute end must be row 1 or 2 (the header), or the rule cannot be kept.
    const abs = x.rowAbs ? x : y;
    const rel = x.rowAbs ? y : x;
    if (abs.row !== 1 && abs.row !== 2) throw new PartialRefError("partial");
    moveRow(rel, moved(rel), out);
  }
}

/** Rewrites every reference to a row of `scope.main` in one formula; the rest of the text stays as it is. */
export function mapFormula(
  formula: string,
  scope: RefScope,
  map: RowMap,
  base?: { from: number; to: number } | "name",
  follow: Follow = "span",
): string {
  const t = tokenise(formula);
  const out: string[] = [];
  let i = 0;
  while (i < t.length) {
    const ref = parseRefAt(t, i);
    if (!ref) {
      if (unreadableRange(t, i)) throw new PartialRefError("partial");
      out.push(t[i]?.raw ?? "");
      i++;
      continue;
    }
    const repl: Replacements = new Map();
    mapRef(ref, scope, map, base, repl, follow);
    for (let k = i; k < ref.stop; k++) out.push(repl.get(k) ?? t[k]?.raw ?? "");
    i = ref.stop;
  }
  return out.join("");
}

function mapRef(
  ref: Ref,
  scope: RefScope,
  map: RowMap,
  base: { from: number; to: number } | "name" | undefined,
  out: Replacements,
  follow: Follow,
): void {
  if (ref.external || ref.ends.length === 0) return;
  if (ref.span3d) {
    if (tabsBetween(ref.span3d, scope)) throw new PartialRefError("tabs");
    return;
  }
  const onMain = ref.ends.map((e) => same(e.sheet ?? scope.home, scope.main));
  if (!onMain.some(Boolean)) return;
  if (!onMain.every(Boolean)) throw new PartialRefError("tabs");
  if (ref.broken) throw new PartialRefError("partial");
  // A colour rule or validation (a base) on another tab cannot say which row a relative mark means.
  const relativeUnsafe =
    base === "name" ||
    (typeof base === "object" && !same(scope.home, scope.main));
  if (relativeUnsafe && ref.ends.some((e) => e.kind !== "col" && !e.rowAbs)) {
    throw new PartialRefError("relative");
  }
  if (typeof base === "object" && same(scope.home, scope.main)) {
    mapRelative(ref.ends, base.to - base.from, map, out, follow, scope.row);
  } else {
    mapRows(ref.ends, map, out, follow, scope.row);
  }
}

// ---- shifting ---------------------------------------------------------------

/** Moves the relative parts of a reference by a number of rows and columns; the whole reference becomes #REF! when it leaves the grid. */
export function shiftFormula(
  formula: string,
  dRow: number,
  dCol: number,
): string {
  const t = tokenise(formula);
  const out: string[] = [];
  let i = 0;
  while (i < t.length) {
    const ref = parseRefAt(t, i);
    const stop = ref ? ref.stop : i + 1;
    if (!ref || ref.external || ref.ends.length === 0) {
      for (let k = i; k < stop; k++) out.push(t[k]?.raw ?? "");
      i = stop;
      continue;
    }
    const moved = ref.ends.map((e) => shiftEnd(e, dRow, dCol));
    if (moved.some((m) => m === null)) {
      for (let k = i; k < ref.body; k++) out.push(t[k]?.raw ?? "");
      out.push("#REF!");
    } else {
      const repl: Replacements = new Map();
      ref.ends.forEach((e, n) => {
        const m = moved[n];
        if (m) repl.set(e.token, render(e, m.col, m.row));
      });
      for (let k = i; k < stop; k++) out.push(repl.get(k) ?? t[k]?.raw ?? "");
    }
    i = stop;
  }
  return out.join("");
}

function shiftEnd(
  e: RefEnd,
  dRow: number,
  dCol: number,
): { col: number; row: number } | null {
  const col = e.kind === "row" || e.colAbs ? e.col : e.col + dCol;
  const row = e.kind === "col" || e.rowAbs ? e.row : e.row + dRow;
  if (e.kind !== "row" && (col < 0 || col > MAX_COL)) return null;
  if (e.kind !== "col" && (row < 1 || row > MAX_ROW)) return null;
  return { col, row };
}
