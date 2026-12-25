import { MAX_ROW } from "./a1";

/**
 * Where the job rows of the tracker tab go when rows are inserted or reordered
 * (excel HLD §4.1). Job rows are 2..last; row 1 never moves.
 */
export class RowMap {
  /** The last job row before the change; 1 means there are no jobs. */
  readonly last: number;
  /** The last job row after the change. */
  readonly newLast: number;
  /** The inserted row's final row number, or null when nothing was inserted. */
  readonly insertedRow: number | null;
  /** True only when no row moves at all. */
  readonly identity: boolean;

  private readonly ins: number;
  /** Source index (0 = row 2 before the change) to final position (0 = row 2 after). */
  private readonly place: number[];

  constructor(last: number, inserted = false, order: number[] | null = null) {
    if (!Number.isInteger(last) || last < 1 || last > MAX_ROW) {
      throw new RangeError(`last job row ${last} is outside the grid`);
    }
    if (inserted && last >= MAX_ROW) {
      throw new RangeError("no room below the last row for an inserted row");
    }
    this.last = last;
    this.ins = inserted ? 1 : 0;
    this.newLast = last + this.ins;

    // Sources: the old job rows, plus the new row (index 0) when inserted.
    const perm = order ?? [];
    const seen = new Array<boolean>(perm.length).fill(false);
    for (const s of perm) {
      if (!Number.isInteger(s) || s < 0 || s >= perm.length || seen[s]) {
        throw new RangeError(
          "order must be a permutation of its first indices",
        );
      }
      seen[s] = true;
    }
    const count = this.newLast - 1;
    if (perm.length > count)
      throw new RangeError("order is longer than the rows");

    // order[i] is the source that ends at position i; the rest keep their place.
    this.place = Array.from({ length: count }, (_, s) => s);
    perm.forEach((s, i) => {
      this.place[s] = i;
    });

    this.insertedRow = inserted ? (this.place[0] ?? 0) + 2 : null;
    this.identity = !inserted && perm.every((s, i) => s === i);
  }

  row(r: number): number {
    if (!Number.isInteger(r) || r < 1 || r > MAX_ROW) {
      throw new RangeError(`row ${r} is outside the grid`);
    }
    if (r === 1) return 1;
    if (r > this.last) return Math.min(r + this.ins, MAX_ROW);
    return (this.place[r - 2 + this.ins] ?? 0) + 2;
  }

  /**
   * Whether an insert pushes row r past the grid. Such a row holds nothing (checkRows
   * refuses a value there), so the move drops its element (excel HLD §4.1).
   */
  drops(r: number): boolean {
    return r > this.last && r + this.ins > MAX_ROW;
  }

  /** A span of rows that starts in the header or covers every job row; null when it covers only some. */
  span(a: number, b: number): { from: number; to: number } | null {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (lo === 1 && hi === 1) return { from: 1, to: 1 };
    if (lo > this.last && lo > 2) {
      return { from: this.row(lo), to: this.row(hi) };
    }
    if (lo <= 2 && hi >= Math.max(this.last, 2)) {
      return { from: lo, to: Math.min(hi + this.ins, MAX_ROW) };
    }
    return null;
  }

  /** An autofilter range: from the header to the last job row when it starts at the header. */
  filterSpan(a: number, b: number): { from: number; to: number } {
    if (a <= 2) {
      return { from: a, to: Math.min(Math.max(this.newLast, a), MAX_ROW) };
    }
    return { from: a, to: b };
  }

  /** The new places of rows a..b as ascending runs of consecutive rows. */
  spans(a: number, b: number): { from: number; to: number }[] {
    const whole = this.span(a, b);
    if (whole) return [whole];
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const pieces: { from: number; to: number }[] = [];
    for (let r = lo; r <= Math.min(hi, this.last); r++) {
      const n = this.row(r);
      pieces.push({ from: n, to: n });
    }
    if (hi > this.last) {
      const start = Math.max(lo, this.last + 1);
      pieces.push({ from: this.row(start), to: this.row(hi) });
    }
    pieces.sort((x, y) => x.from - y.from);
    const runs: { from: number; to: number }[] = [];
    for (const p of pieces) {
      const cur = runs[runs.length - 1];
      if (cur && p.from <= cur.to + 1) cur.to = Math.max(cur.to, p.to);
      else runs.push({ ...p });
    }
    return runs;
  }
}
