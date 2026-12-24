// How one reference, list of cells or formula changes under a row map
// (excel LLD §5). Pure: the walk over the parts is in references.ts.
import { areaText, parseArea, type Area, type CellRef } from "./a1";
import { mapReferences, referenceText, type Reference } from "./formula";
import { mapRange, mapRow, splitRanges, type RowMap } from "./row-map";

export interface Target {
  map: RowMap;
  /** The tab whose rows move. */
  main: string;
  /** Whether a reference over `first:last` tabs takes in the main one. */
  spans(first: string, last: string): boolean;
}

export type Problem = "split" | "tabs";

export const sameTab = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase();

const relative = (r: Reference): boolean =>
  !r.from.rowAbs && !(r.to?.rowAbs ?? false);

export interface Context {
  /** The tab the formula lives in. */
  home: string;
  /**
   * How relative rows are read. `cell`: they point at their rows like any
   * other. `stay`: a name's, relative to whoever uses it. `anchor`: a rule's,
   * relative to the first cell of its list, which `by` rows move and `height`
   * rows use.
   */
  relative: "cell" | "stay" | { by: number; height: number };
}

export function mapFormula(
  formula: string,
  target: Target,
  context: Context,
): { text: string; problem?: Problem } {
  const { map, main } = target;
  let problem: Problem | undefined;
  const text = mapReferences(formula, context.home, (r) => {
    if (r.sheetTo !== undefined) {
      if (target.spans(r.sheet, r.sheetTo)) problem ??= "tabs";
      return null;
    }
    if (!sameTab(r.sheet, main)) return null;
    const { from, to } = r;
    // Whole columns cover whatever rows there are.
    if (from.row === null) return null;
    const moved = (c: CellRef, row: number): CellRef => ({ ...c, row });
    const write = (a: number, b?: number) =>
      referenceText(
        r.prefix,
        moved(from, a),
        to && b !== undefined ? moved(to, b) : undefined,
      );
    const rule = context.relative;
    if (rule !== "cell" && relative(r)) {
      if (rule === "stay") return null;
      if (sameTab(context.home, main)) {
        const by = (row: number) => Math.max(1, row + rule.by);
        return write(by(from.row), to?.row == null ? undefined : by(to.row));
      }
      // Seen from another tab the rows used are a range as tall as the list.
      const end = (to?.row ?? from.row) + rule.height - 1;
      const range = mapRange(map, from.row, end);
      if (range === "split") {
        problem ??= "split";
        return null;
      }
      const by = range.rows[0] - from.row;
      return write(from.row + by, to?.row == null ? undefined : to.row + by);
    }
    if (!to || to.row === null) return write(mapRow(map, from.row));
    const reversed = from.row > to.row;
    const range = mapRange(
      map,
      Math.min(from.row, to.row),
      Math.max(from.row, to.row),
    );
    if (range === "split") {
      problem ??= "split";
      return null;
    }
    const [a, b] = range.rows;
    return reversed ? write(b, a) : write(a, b);
  });
  return problem ? { text, problem } : { text };
}

const topOf = (areas: Area[]): number =>
  Math.min(...areas.map((a) => a.rows[0]));
const leftOf = (areas: Area[]): number =>
  Math.min(...areas.map((a) => a.cols[0]));

export interface Sqref {
  text: string;
  /** Each range of the new list by itself, as a hyperlink needs. */
  areas: string[];
  /** The first cell of the old list, and how far the new one is below it. */
  anchor: { row: number; col: number };
  by: number;
  height: number;
}

/** The cells of the main tab a list covers, at the new rows of their jobs. */
export function mapSqref(sqref: string, map: RowMap): Sqref {
  const old = sqref.trim().split(/\s+/).map(parseArea);
  let split = false;
  const next = old.flatMap((area, i): Area[] => {
    const [first, last] = area.rows;
    const single = !(sqref.trim().split(/\s+/)[i] as string).includes(":");
    if (single) {
      const row = mapRow(map, first);
      return [{ ...area, rows: [row, row] }];
    }
    const range = mapRange(map, first, last);
    if (range !== "split") return [{ ...area, rows: range.rows }];
    split = true;
    return splitRanges(map, first, last).map((rows) => ({ ...area, rows }));
  });
  if (split) next.sort((a, b) => a.rows[0] - b.rows[0]);
  const areas = next.map(areaText);
  return {
    text: areas.join(" "),
    areas,
    anchor: { row: topOf(old), col: leftOf(old) },
    by: topOf(next) - topOf(old),
    height: Math.max(...old.map((a) => a.rows[1])) - topOf(old) + 1,
  };
}
