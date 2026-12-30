/** Where the rows of the main tab go in one save: a sort, a new job, or both (excel-storage HLD §4). */
import { MAX_ROW } from "./ooxml/refs";

export interface Rows {
  r1: number;
  r2: number;
}

/**
 * The job rows are rows 2 to `last`. They may change places among
 * themselves; rows below them stay, or move down by one when a new job needs
 * the space.
 */
export class RowMove {
  private readonly to: ReadonlyMap<number, number>;

  private constructor(
    /** The last job row before the move; 1 when there are no jobs. */
    readonly last: number,
    order: readonly number[] | null,
    /** A row is added under the last job before the rows are ordered. */
    readonly added: boolean,
    /** Rows under the jobs move down to make room for it. */
    readonly shift: 0 | 1,
    /** The last row that counts as a job row for `hits`. */
    private readonly reach = last >= 2 ? last : 0,
  ) {
    // order[i] is the data row (0 = row 2) that ends at place i.
    this.to = new Map((order ?? []).map((from, i) => [from + 2, i + 2]));
  }

  /**
   * Nothing moves: used to check a file without changing it. `reach` is the
   * last row jobs can grow into without moving the rows below them. What lies
   * on those rows counts as lying on jobs already, and so does what goes from
   * the header down: the first job lands in it.
   */
  static check(last: number, reach: number): RowMove {
    return new RowMove(last, null, false, 0, reach);
  }

  static sort(last: number, order: readonly number[]): RowMove {
    return new RowMove(last, order, false, 0);
  }

  /** A new job in row `last + 1`, then `order` over the rows including it. */
  static add(
    last: number,
    order: readonly number[] | null,
    makeRoom: boolean,
  ): RowMove {
    return new RowMove(last, order, true, makeRoom ? 1 : 0);
  }

  get isNone(): boolean {
    return this.to.size === 0 && !this.added;
  }

  /** The last job row after the move. */
  get newLast(): number {
    return this.last + (this.added ? 1 : 0);
  }

  /** Where the new job ends up. */
  get newRow(): number {
    return this.to.get(this.last + 1) ?? this.last + 1;
  }

  /** The new number of a row that is in the file. */
  row(r: number): number {
    if (r > this.last && this.shift === 1) return Math.min(r + 1, MAX_ROW);
    return this.to.get(r) ?? r;
  }

  /** The new row of what lies over the tab and belongs to no job: only rows pushed down take it along. */
  floating(r: number): number {
    return r > this.last ? this.tail(r) : r;
  }

  /** Whether the rows include a job row; in a check, one of now or later. */
  hits(r1: number, r2: number): boolean {
    return r1 <= this.reach && r2 >= 2;
  }

  /**
   * The new rows of a reference, or null when it covers only some of the job
   * rows: such a range would stop pointing at the same jobs. A range over all
   * of them stays, and takes the new job in when it ended at the last one.
   */
  range(r1: number, r2: number, isRange = r1 !== r2): Rows | null {
    const hits = this.hits(r1, r2);
    if (isRange && hits && r1 <= 2 && r2 >= this.last)
      return { r1, r2: this.end(r2) };
    if (r1 === r2) return { r1: this.row(r1), r2: this.row(r1) };
    if (hits) return null;
    return {
      r1: r1 > this.last ? this.tail(r1) : r1,
      r2: r2 > this.last ? this.tail(r2) : r2,
    };
  }

  /** The end of a range that covers all job rows. */
  private end(r2: number): number {
    if (r2 === this.last) return this.newLast;
    return this.tail(r2);
  }

  private tail(r: number): number {
    return Math.min(r + this.shift, MAX_ROW);
  }

  /** The new rows of an area that may be split up: every job row takes its part along. */
  split(r1: number, r2: number): Rows[] {
    const whole = this.range(r1, r2);
    if (whole !== null) return [whole];
    const rows: number[] = [];
    for (let r = Math.max(r1, 2); r <= Math.min(r2, this.last); r++)
      rows.push(this.row(r));
    rows.sort((a, b) => a - b);
    const out: Rows[] = [];
    if (r1 < 2) out.push({ r1, r2: 1 });
    for (const r of rows) {
      const prev = out[out.length - 1];
      if (prev !== undefined && prev.r2 === r - 1) prev.r2 = r;
      else out.push({ r1: r, r2: r });
    }
    if (r2 > this.last) {
      const from = this.tail(Math.max(r1, this.last + 1));
      const prev = out[out.length - 1];
      if (prev !== undefined && prev.r2 === from - 1) prev.r2 = this.tail(r2);
      else out.push({ r1: from, r2: this.tail(r2) });
    }
    return out;
  }
}
