/** Where each job's row goes, and what that does to an area (excel LLD §6.1, §6.2). */
import { MAX_ROW, type Area } from "./refs";

export interface Span {
  top: number;
  bottom: number;
}

export class RowMap {
  /** The last data row after the operation. */
  readonly newLast: number;
  private readonly to: number[] = [];
  /** Whether any row moves or is added. */
  readonly moves: boolean;
  /** How far the rows below the jobs go down: a new job must not eat the gap above totals. */
  private readonly push: number;

  /**
   * `last`: the last data row now (1: no jobs). `order`: for each data position the index of the
   * present data row that ends there (0 is row 2), or "new" for the added job. `totals`: whether
   * a block of totals stands below the jobs, behind a blank row.
   */
  constructor(
    readonly last: number,
    readonly order: readonly (number | "new")[],
    readonly totals = false,
  ) {
    this.push = totals && order.includes("new") ? 1 : 0;
    order.forEach((from, i) => {
      if (from !== "new") this.to[from + 2] = i + 2;
    });
    this.newLast = order.length + 1;
    this.moves = order.some((from, i) => from !== i);
  }

  /** The map that moves nothing: it only finds out what could not be kept. */
  static still(last: number, totals = false): RowMap {
    return new RowMap(
      last,
      Array.from({ length: Math.max(0, last - 1) }, (_, i) => i),
      totals,
    );
  }

  isData(row: number): boolean {
    return row >= 2 && row <= this.last;
  }

  mapRow(row: number): number {
    return this.to[row] ?? (row > this.last ? this.down(row) : row);
  }

  private down(row: number): number {
    return Math.min(MAX_ROW, row + this.push);
  }

  /** Whether the area holds a job. */
  touches(s: Span): boolean {
    return s.bottom >= 2 && s.top <= this.last;
  }

  /** Whether the area holds a job now or may hold one after some adds. */
  reaches(s: Span): boolean {
    return s.bottom >= 2 && (s.top <= this.last || !this.totals);
  }

  /**
   * Whether later jobs would grow into a part of the area: it starts below the jobs and has
   * several rows. Totals are pushed down instead.
   */
  grows(s: Span): boolean {
    return !this.totals && s.top < s.bottom && s.top > Math.max(2, this.last);
  }

  /** Whether the area holds all jobs and rows below them: no add or sort changes it. */
  covers(s: Span): boolean {
    return s.top <= 2 && s.bottom > this.last;
  }

  /** Whether the area reads the same whatever happens to the rows. */
  stays(s: Span): boolean {
    return !this.grows(s) && (!this.touches(s) || this.covers(s));
  }

  /**
   * The new rows of a list: a table, a filter, a sort. It holds all jobs, also when there is
   * only one or none yet; null when it holds some. `stretch`: a list that starts at the top and
   * ends early is taken for all jobs, which is how a filter looks after rows were typed under it.
   */
  mapList(s: Span, stretch: boolean): Span | null {
    if (s.top <= 2 && (stretch || s.bottom >= this.last)) {
      if (s.bottom > this.last)
        return { top: s.top, bottom: this.down(s.bottom) };
      return { top: s.top, bottom: this.moves ? this.newLast : s.bottom };
    }
    return this.touches(s) ? null : this.mapSpan(s);
  }

  /**
   * The new rows of an area; null when it covers some jobs, not one and not all, or will once
   * more jobs are added: there is no right answer after a sort.
   */
  mapSpan(s: Span): Span | null {
    if (s.bottom < 2) return s;
    if (s.top > this.last)
      return this.grows(s)
        ? null
        : { top: this.down(s.top), bottom: this.down(s.bottom) };
    if (s.top === s.bottom) {
      const row = this.mapRow(s.top);
      return { top: row, bottom: row };
    }
    if (s.top <= 2 && s.bottom >= this.last)
      return {
        top: s.top,
        bottom: s.bottom === this.last ? this.newLast : this.down(s.bottom),
      };
    return null;
  }

  /**
   * As `mapSpan`, but some jobs become the rows they moved to, neighbours joined.
   * `grows: false`: an area over all jobs does not take in a new one.
   */
  splitSpan(s: Span, grows = true): Span[] {
    const whole = this.mapSpan(s);
    if (whole !== null && (grows || whole.bottom === s.bottom)) return [whole];
    const spans: Span[] = [];
    if (s.top < 2) spans.push({ top: s.top, bottom: 1 });
    const rows: number[] = [];
    for (let r = Math.max(2, s.top); r <= Math.min(s.bottom, this.last); r++)
      rows.push(this.mapRow(r));
    for (const r of rows.sort((a, b) => a - b))
      spans.push({ top: r, bottom: r });
    if (s.bottom > this.last)
      spans.push({
        top: this.down(Math.max(s.top, this.last + 1)),
        bottom: this.down(s.bottom),
      });
    return joinSpans(spans);
  }
}

/** Sorted spans with neighbours and overlaps joined. */
function joinSpans(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.top - b.top)) {
    const last = out[out.length - 1];
    if (last && s.top <= last.bottom + 1)
      last.bottom = Math.max(last.bottom, s.bottom);
    else out.push({ ...s });
  }
  return out;
}

/** The areas of an `sqref` list at their jobs' new rows, from top to bottom. */
export function mapAreas(areas: readonly Area[], map: RowMap): Area[] {
  // Areas over the same columns are taken together: two halves of the jobs are all jobs.
  const byColumns = new Map<string, Area[]>();
  for (const a of areas) {
    const key = `${a.left}:${a.right}`;
    byColumns.set(key, [...(byColumns.get(key) ?? []), a]);
  }
  const out: Area[] = [];
  for (const group of byColumns.values()) {
    const { left, right } = group[0] as Area;
    const spans = joinSpans(joinSpans(group).flatMap((s) => map.splitSpan(s)));
    for (const s of spans)
      out.push({ top: s.top, bottom: s.bottom, left, right });
  }
  return out.sort((a, b) => a.top - b.top || a.left - b.left);
}
