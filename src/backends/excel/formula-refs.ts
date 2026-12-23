/** References to the main tab in formulas, cell formulas included: can each keep its job, and what it reads after a move. */
import { unsupported } from "./file";
import { mapRefs, shiftFormula, type End, type FormulaRef } from "./formulas";
import {
  areaName,
  keepable,
  mapArea,
  mapSpan,
  MAX_ROW,
  parseArea,
  parseCell,
  type RowMove,
} from "./refs";
import type { Worksheet } from "./sheet";
import {
  child,
  getAttr,
  removeAttr,
  setAttr,
  setText,
  textContent,
  type XElement,
} from "./xml";

/** Checking changes nothing and refuses what a move could break; moving rewrites. */
export type Pass = { last: number; move?: RowMove };

export interface Context {
  pass: Pass;
  /** The main tab's name, lower case. */
  main: string;
  /** Tab names in order, lower case (for 3-D references). */
  tabs: readonly string[];
}

export interface FormulaPlace {
  /** The formula sits on the main tab, so a reference without a tab means it. */
  onMain: boolean;
  /** "a formula", "a chart"… for the refusal. */
  what: string;
  /** A format or validation rule: rows without "$" are offsets from the range, not references. */
  offsets?: boolean;
}

export const blockRefusal = (what: string) =>
  unsupported(`${what} that points to a block of rows`);

function spansMain(c: Context, range: string): boolean {
  const [from, to] = range
    .toLowerCase()
    .split(":")
    .map((n) => c.tabs.indexOf(n)) as [number, number];
  const at = c.tabs.indexOf(c.main);
  return at >= Math.min(from, to) && at <= Math.max(from, to);
}

export const isMainRef = (
  c: Context,
  ref: FormulaRef,
  onMain: boolean,
): boolean =>
  !ref.external &&
  (ref.sheet === null ? onMain : ref.sheet.toLowerCase() === c.main);

/** The formula as it reads after the pass (unchanged when only checking). */
export function mapFormula(
  c: Context,
  formula: string,
  place: FormulaPlace,
): string {
  return mapRefs(formula, (ref) => {
    if (!ref.external && ref.sheet?.includes(":")) {
      if (spansMain(c, ref.sheet))
        throw unsupported("a formula across several tabs");
      return null;
    }
    if (!isMainRef(c, ref, place.onMain)) return null;
    const [a, b = a] = ref.ends;
    // Whole columns take in every row whatever its order.
    if (a.row === undefined || b.row === undefined) return null;
    if (place.offsets) {
      // On another tab the offsets cannot follow jobs that move one by one.
      if (!place.onMain && !(a.rowAbs && b.rowAbs))
        throw unsupported("a formatting rule that points to single rows");
      if (!a.rowAbs || !b.rowAbs) return null;
    }
    if (ref.joined) throw blockRefusal(place.what);
    const r1 = Math.min(a.row, b.row);
    const r2 = Math.max(a.row, b.row);
    const { move, last } = c.pass;
    if (!keepable(r1, r2, last)) throw blockRefusal(place.what);
    if (!move) return null;
    const [x, y] = mapSpan(move, r1, r2);
    if (x === r1 && y === r2) return null;
    const at = (e: End, other: End): End => ({
      ...e,
      row: (e.row as number) < (other.row as number) ? x : y,
    });
    if (ref.ends.length === 1) return [{ ...a, row: x }];
    return r1 === r2
      ? [
          { ...a, row: x },
          { ...b, row: x },
        ]
      : [at(a, b), at(b, a)];
  });
}

/** Whether a formula names the main tab, directly or inside a range of tabs. */
function namesMain(c: Context, formula: string): boolean {
  let found = false;
  mapRefs(formula, (ref) => {
    if (!ref.external && ref.sheet !== null)
      found ||= ref.sheet.includes(":")
        ? spansMain(c, ref.sheet)
        : ref.sheet.toLowerCase() === c.main;
    return null;
  });
  return found;
}

/** Shifts the offset rows of a rule on the main tab after its range's first row moved by `by`. */
export function shiftOffsets(c: Context, formula: string, by: number): string {
  if (by === 0) return formula;
  return mapRefs(formula, (ref) => {
    if (!isMainRef(c, ref, true)) return null;
    // Offsets wrap round the sheet, as Excel reads them.
    const wrap = (row: number) =>
      ((((row - 1 + by) % MAX_ROW) + MAX_ROW) % MAX_ROW) + 1;
    return ref.ends.map((e) =>
      e.row === undefined || e.rowAbs ? e : { ...e, row: wrap(e.row) },
    );
  });
}

interface Formula {
  el: XElement;
  text: string;
  shared: boolean;
}

/** Every cell formula of a tab, each shared child written out in full. */
function formulasOf(sheet: Worksheet): Formula[] {
  const masters = new Map<string, { text: string; r: number; c: number }>();
  const found: Formula[] = [];
  const children: { el: XElement; si: string; r: number; c: number }[] = [];
  for (const r of sheet.rowNumbers())
    for (const [c, cell] of sheet.cellsOf(r)) {
      const el = child(cell, "f");
      if (!el) continue;
      const shared = getAttr(el, "t") === "shared";
      const si = getAttr(el, "si") ?? "";
      const text = textContent(el);
      if (shared && text === "") {
        children.push({ el, si, r, c });
        continue;
      }
      if (shared) {
        // The master's address is where its text was written.
        const at = parseCell(getAttr(cell, "r") ?? "") ?? { row: r, col: c };
        masters.set(si, { text, r: at.row, c: at.col });
      }
      found.push({ el, text, shared });
    }
  for (const { el, si, r, c } of children) {
    const m = masters.get(si);
    if (!m) throw unsupported("a broken shared formula");
    found.push({
      el,
      text: shiftFormula(m.text, r - m.r, c - m.c),
      shared: true,
    });
  }
  return found;
}

function store(f: Formula, text: string): void {
  if (f.shared) for (const a of ["t", "si", "ref"]) removeAttr(f.el, a);
  setText(f.el, text);
}

/**
 * Checks or moves a tab's cell formulas. On the main tab shared formulas are
 * written out, because their cells move apart; elsewhere only if the tab points
 * at rows that move.
 */
export function cellFormulas(
  c: Context,
  sheet: Worksheet,
  onMain: boolean,
): void {
  const formulas = formulasOf(sheet);
  if (!onMain && !formulas.some((f) => namesMain(c, f.text))) return;
  const next = formulas.map((f) => {
    const type = getAttr(f.el, "t");
    if (onMain && type === "dataTable") throw unsupported("a data table");
    if (onMain && type === "array") {
      const area = parseArea(getAttr(f.el, "ref") ?? "");
      if (area && area.r1 < area.r2 && area.r2 >= 2 && area.r1 <= c.pass.last)
        throw unsupported("an array formula that spans several rows");
      if (area && c.pass.move)
        setAttr(f.el, "ref", areaName(mapArea(c.pass.move, area)[0] ?? area));
    }
    return mapFormula(c, f.text, { onMain, what: "a formula" });
  });
  if (!c.pass.move) return;
  const changed = next.some((t, i) => t !== formulas[i]?.text);
  if (!onMain && !changed) return;
  formulas.forEach((f, i) => store(f, next[i] as string));
  sheet.touch();
}
