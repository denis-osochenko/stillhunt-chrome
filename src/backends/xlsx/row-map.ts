// Where each row of the main tab goes when jobs are sorted or added, and what that means for areas (Excel HLD §7).
import { MAX_ROW, runs, type Area } from "./a1";

export interface Rows {
  r1: number;
  r2: number;
}

/** The first row below the header. */
export const FIRST_JOB = 2;

export class RowMap {
  private readonly to = new Map<number, number>();
  /** The last job row afterwards. */
  readonly lastAfter: number;

  /**
   * `last`: the last job row now (1: no jobs). `order`: the job rows as they
   * will stand from row 2 on, "new" for an added one; empty: nothing moves.
   * `shift`: how far the rows below the jobs go down to make room.
   */
  constructor(
    readonly last: number,
    order: readonly (number | "new")[] = [],
    private readonly shift: 0 | 1 = 0,
  ) {
    order.forEach((from, i) => {
      if (from !== "new") this.to.set(from, FIRST_JOB + i);
    });
    this.lastAfter = Math.max(last, FIRST_JOB - 1 + order.length);
  }

  /** Whether any row changes its number or a job is added. */
  get moves(): boolean {
    return (
      this.shift !== 0 ||
      this.lastAfter !== this.last ||
      [...this.to].some(([from, to]) => from !== to)
    );
  }

  row(r: number): number {
    if (r > this.last) return Math.min(MAX_ROW, r + this.shift);
    return this.to.get(r) ?? r;
  }

  /**
   * Where rows r1 to r2 go. One row follows its job; an area over every job
   * keeps covering every job; "split" when it covers several but not all.
   */
  area(r1: number, r2: number): Rows | "split" {
    if (r1 === r2) return { r1: this.row(r1), r2: this.row(r1) };
    if (r2 < FIRST_JOB) return { r1, r2 };
    if (r1 > this.last) return { r1: this.row(r1), r2: this.end(r2) };
    if (r1 > FIRST_JOB || r2 < this.last) return "split";
    return { r1, r2: r2 === this.last ? this.lastAfter : this.end(r2) };
  }

  /** A last row below the jobs; one at the sheet's end stays there. */
  private end(r: number): number {
    return r === MAX_ROW ? r : this.row(r);
  }

  /** Areas that mean "these cells", such as a rule's: an area over some jobs is split into where they go. */
  cells(areas: readonly Area[]): Area[] {
    const out: Area[] = [];
    for (const a of areas) {
      const whole = this.area(a.r1, a.r2);
      if (whole !== "split") {
        out.push({ ...a, ...whole });
        continue;
      }
      const rows: number[] = [];
      for (let r = a.r1; r <= Math.min(a.r2, this.last); r++)
        rows.push(this.row(r));
      rows.sort((x, y) => x - y);
      const pieces = runs(rows);
      // The part below the jobs, as one piece: it can reach the sheet's end.
      if (a.r2 > this.last) {
        const from = this.row(this.last + 1);
        const tail = pieces.at(-1);
        if (tail && tail[1] + 1 >= from) tail[1] = this.end(a.r2);
        else pieces.push([from, this.end(a.r2)]);
      }
      for (const [r1, r2] of pieces) out.push({ ...a, r1, r2 });
    }
    // Rules read their formulas from the top left cell of the first area.
    return out.sort((x, y) => x.r1 - y.r1 || x.c1 - y.c1);
  }
}
