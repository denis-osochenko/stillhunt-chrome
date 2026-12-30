/**
 * One row deleted or inserted (excel LLD §6.4): the row plan, and what it does to formulas that a
 * block of cells shares.
 */
import { references, shiftRefs } from "./formula";
import type { FormulaMover } from "./move-formulas";
import { MAX_ROW, type Area } from "./refs";
import {
  GONE,
  joinSpans,
  WHAT,
  type Gone,
  type Refusals,
  type RowPlan,
  type Span,
} from "./row-map";
import { unsupported } from "./error";

/** As `WHAT`, without the words about jobs: the tab can be any. */
const LINE_WHAT: Refusals = {
  ...WHAT,
  table: "a pivot table that the row runs through",
  fill: "a formula that fills several rows",
  control: "a scenario or form control tied to a row",
  unknown: "content that points at this tab in a way it doesn't know",
};

const whole = (s: Span): boolean => s.top <= 1 && s.bottom >= MAX_ROW;

export class LineMap implements RowPlan {
  readonly follows = true;
  readonly moves = true;
  readonly last = 0;
  readonly what = LINE_WHAT;

  private constructor(
    readonly row: number,
    readonly insert: boolean,
  ) {}

  static delete(row: number): LineMap {
    return new LineMap(row, false);
  }

  static insert(row: number): LineMap {
    return new LineMap(row, true);
  }

  gone(row: number): boolean {
    return !this.insert && row === this.row;
  }

  /** The new row of a cell; a deleted one is answered with the row that slides into its place. */
  mapRow(row: number): number {
    if (this.insert) return row >= this.row ? Math.min(MAX_ROW, row + 1) : row;
    return row > this.row ? row - 1 : row;
  }

  mapSpan(s: Span): Span | Gone {
    if (s.top === s.bottom && this.gone(s.top)) return GONE;
    // A range to the end of the sheet still ends there.
    const end = (): number => {
      if (this.insert) return this.mapRow(s.bottom);
      return s.bottom >= this.row ? s.bottom - 1 : s.bottom;
    };
    return {
      top: whole(s) ? s.top : this.mapRow(s.top),
      bottom: s.bottom >= MAX_ROW ? MAX_ROW : end(),
    };
  }

  /** Without its header a filter is no filter. */
  mapList(s: Span): Span | Gone {
    return this.gone(s.top) ? GONE : this.mapSpan(s);
  }

  mapSorted(s: Span): Span | Gone {
    return this.mapSpan(s);
  }

  splitSpan(s: Span): Span[] {
    const next = this.mapSpan(s);
    return next === GONE ? [] : [next];
  }

  mapAreas(areas: readonly Area[]): Area[] {
    return areas.flatMap((a) => this.splitSpan(a).map((s) => ({ ...a, ...s })));
  }

  asIs(areas: readonly Area[]): Area[] {
    return [...areas];
  }

  isData(): boolean {
    return false;
  }

  reaches(s: Span): boolean {
    return s.bottom >= this.row && !whole(s);
  }

  touches(s: Span): boolean {
    return this.reaches(s);
  }

  covers(): boolean {
    return false;
  }

  stays(s: Span): boolean {
    return !this.reaches(s);
  }

  cuts(s: Span): boolean {
    if (this.insert) return s.top < this.row && this.row <= s.bottom;
    return s.top < s.bottom && s.top <= this.row && this.row <= s.bottom;
  }

  rigid(s: Span): Span | null {
    const next = this.mapSpan(s);
    return this.cuts(s) || next === GONE ? null : next;
  }

  table(s: Span, headerRows: number, totalsRows: number): void {
    if (this.insert || this.row < s.top || this.row > s.bottom) return;
    if (this.row < s.top + headerRows) throw unsupported(this.what.header);
    if (this.row > s.bottom - totalsRows) throw unsupported(this.what.totals);
    if (s.bottom - s.top + 1 - headerRows - totalsRows === 1)
      throw unsupported(this.what.onlyRow);
  }
}

/** Cells that read the same formulas, each relative to the first of them. */
export interface Block {
  areas: Area[];
  formulas: string[];
}

/** The rows of an area in runs within which every cell changes its formulas in the same way. */
function runs(area: Area, cuts: readonly number[]): Span[] {
  const at = [
    area.top,
    ...cuts.filter((c) => c > area.top && c <= area.bottom),
    area.bottom + 1,
  ].sort((a, b) => a - b);
  return at.slice(1).flatMap((next, i) => {
    const top = at[i] as number;
    return top < next ? [{ top, bottom: next - 1 }] : [];
  });
}

/** The rows where a cell, or a cell it reads without `$`, is on another side of the line. */
function breakpoints(
  formulas: readonly string[],
  top: number,
  row: number,
): number[] {
  const out = [row, row + 1];
  for (const f of formulas)
    for (const ref of references(f))
      for (const end of ref.b ? [ref.a, ref.b] : [ref.a]) {
        if (end.row === 0 || end.rowAbs !== "") continue;
        // A reference above row 1 is written as one at the bottom of the sheet.
        for (const turn of [-MAX_ROW, 0, MAX_ROW]) {
          const at = turn - (end.row - top);
          out.push(at + row, at + row + 1, at + 1);
        }
      }
  return out;
}

/**
 * What a rule, a validation or a table column over `areas` becomes: each cell reads what it read
 * before, so cells on two sides of the line may no longer share a formula. `formulas` are written
 * for the top cell of the areas; `own`: the cells are on the tab of the line.
 */
export function followRows(
  map: LineMap,
  mover: FormulaMover,
  host: { title: string; own: boolean },
  areas: readonly Area[],
  formulas: readonly string[],
): Block[] {
  const top = topOf(areas);
  const left = leftOf(areas);
  const to = (row: number): number => (host.own ? map.mapRow(row) : row);
  const cuts = breakpoints(formulas, top, map.row);
  const pieces = areas.flatMap((area, index) =>
    runs(area, cuts)
      .filter((r) => !(host.own && map.gone(r.top)))
      .map((r) => ({
        index,
        from: r.top,
        area: {
          ...area,
          top: to(r.top),
          bottom: r.bottom >= MAX_ROW ? MAX_ROW : to(r.bottom),
        },
      })),
  );
  // The inserted row, in a block that grows around it.
  const added =
    host.own && map.insert
      ? areas.flatMap((area, index) =>
          map.cuts(area)
            ? [{ index, area: { ...area, top: map.row, bottom: map.row } }]
            : [],
        )
      : [];
  const first = Math.min(...[...pieces, ...added].map((p) => p.area.top));
  const blocks = new Map<string, { formulas: string[]; at: typeof added }>();
  const put = (piece: (typeof added)[number], read: string[]): void => {
    const key = read.join("\0");
    const block = blocks.get(key) ?? { formulas: read, at: [] };
    block.at.push(piece);
    blocks.set(key, block);
  };
  for (const p of pieces)
    put(
      p,
      formulas.map((f) =>
        shiftRefs(
          mover.absolute(
            shiftRefs(f, p.from - top, 0),
            host.title,
            map.what.unknown,
          ),
          first - p.area.top,
          0,
        ),
      ),
    );
  // A new cell reads as its neighbours did: the same offsets.
  for (const p of added)
    put(
      p,
      formulas.map((f) =>
        shiftRefs(
          mover.placed(f, host.title, map.what.unknown),
          first - top,
          0,
        ),
      ),
    );
  return [...blocks.values()]
    .map((b) => {
      const areas = joined(b.at);
      // Each copy's formulas are written for its own top row and leftmost column.
      const down = topOf(areas) - first;
      const right = leftOf(areas) - left;
      return {
        areas,
        formulas: b.formulas.map((f) => shiftRefs(f, down, right)),
      };
    })
    .sort((a, b) => topOf(a.areas) - topOf(b.areas));
}

const topOf = (areas: readonly Area[]): number =>
  Math.min(...areas.map((a) => a.top));

const leftOf = (areas: readonly Area[]): number =>
  Math.min(...areas.map((a) => a.left));

/** The pieces of each original area joined again. */
function joined(pieces: readonly { index: number; area: Area }[]): Area[] {
  const byArea = new Map<number, Area[]>();
  for (const p of pieces)
    byArea.set(p.index, [...(byArea.get(p.index) ?? []), p.area]);
  return [...byArea.entries()]
    .sort(([a], [b]) => a - b)
    .flatMap(([, list]) => {
      const { left, right } = list[0] as Area;
      return joinSpans(list).map((s) => ({ ...s, left, right }));
    });
}
