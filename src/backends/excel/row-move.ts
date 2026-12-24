/** Where the tracker tab's rows go in one save: an optional new row, then the sorted order. */
import { MAX_ROW, type Area, type Bounds } from "./refs";
import { cannotKeep } from "./problems";

/** Rows are 1-based sheet rows; row 1 is the header and never moves. */
export class RowMove {
  private readonly target: Uint32Array;
  /** The row a new job lands on, or null. */
  readonly inserted: number | null;
  /** 1 when a new row pushes everything below the jobs down. */
  readonly shift: 0 | 1;

  /**
   * @param last the last row that holds a job now (1 when there is none)
   * @param order the final order of the data rows (0 = row 2) after the insert, as `sortOrder` gives it; null keeps it
   * @param insert whether a new row goes in at row 2 before the sort
   */
  constructor(
    readonly last: number,
    order: readonly number[] | null,
    insert: boolean,
  ) {
    this.shift = insert ? 1 : 0;
    this.target = new Uint32Array(last + 1);
    let inserted = insert ? 2 : null;
    for (let row = 2; row <= last; row++) this.target[row] = row + this.shift;
    order?.forEach((from, position) => {
      const old = from + 2 - this.shift;
      if (old < 2) inserted = position + 2;
      else if (old <= last) this.target[old] = position + 2;
    });
    this.inserted = inserted;
  }

  /** The row's new place. */
  row(row: number): number {
    if (row < 2) return row;
    if (row <= this.last) return this.target[row] as number;
    return Math.min(row + this.shift, MAX_ROW);
  }

  /** Nothing moves at all. */
  get idle(): boolean {
    if (this.shift === 1) return false;
    for (let row = 2; row <= this.last; row++)
      if (this.target[row] !== row) return false;
    return true;
  }

  /** Whether the rows hold every job there is: such a range keeps holding them all, a new one included. */
  private whole(top: number, bottom: number): boolean {
    return top <= 2 && bottom >= this.last && bottom >= 2;
  }

  /**
   * The new place of a run of rows, or null when its jobs no longer stand
   * together (another job came between them).
   */
  span(top: number, bottom: number): [number, number] | null {
    if (top === bottom) return [this.row(top), this.row(top)];
    if (bottom < 2) return [top, bottom];
    if (this.whole(top, bottom))
      return [top, Math.min(bottom + this.shift, MAX_ROW)];
    if (top > this.last) return [this.row(top), this.row(bottom)];
    let min = this.row(top);
    let max = min;
    for (let r = top; r <= Math.min(bottom, this.last); r++) {
      min = Math.min(min, this.row(r));
      max = Math.max(max, this.row(r));
    }
    max = Math.max(max, this.row(bottom));
    const hole =
      this.inserted !== null && this.inserted > min && this.inserted < max
        ? 1
        : 0;
    return max - min === bottom - top + hole ? [min, max] : null;
  }

  /** Whether a run of rows holds some of the jobs but not all: a later sort may tear it apart. */
  partial(top: number, bottom: number): boolean {
    return (
      top !== bottom &&
      bottom >= 2 &&
      top <= this.last &&
      !this.whole(top, bottom)
    );
  }

  /** The areas of a list after the move, runs of rows joined again; never fails, since a list can always be split. */
  areas(list: Bounds[]): Bounds[] {
    const out: Bounds[] = [];
    for (const b of list) {
      const moved = this.span(b.top, b.bottom);
      if (moved !== null) {
        out.push({ ...b, top: moved[0], bottom: moved[1] });
        continue;
      }
      const rows: number[] = [];
      for (let r = b.top; r <= Math.min(b.bottom, this.last); r++)
        rows.push(this.row(r));
      rows.sort((x, y) => x - y);
      for (const r of rows) {
        const run = out[out.length - 1];
        if (
          run !== undefined &&
          run.bottom === r - 1 &&
          run.left === b.left &&
          run.right === b.right
        )
          run.bottom = r;
        else out.push({ ...b, top: r, bottom: r });
      }
      if (b.bottom > this.last)
        out.push({
          ...b,
          top: this.row(this.last + 1),
          bottom: this.row(b.bottom),
        });
    }
    return out;
  }

  /** A formula's reference to the tracker tab after the move. Throws, naming `what` holds it, when it cannot be kept right. */
  area(a: Area, what: string): Area {
    if (a.kind === "columns") return a;
    const { from, to } = a;
    if (to === undefined) {
      const row = this.row(from.row);
      return row === from.row ? a : { ...a, from: { ...from, row } };
    }
    const [top, bottom] =
      from.row <= to.row ? [from.row, to.row] : [to.row, from.row];
    const moved = this.span(top, bottom);
    if (moved === null) throw cannotKeep(what);
    if (moved[0] === top && moved[1] === bottom) return a;
    const [f, t] = from.row <= to.row ? moved : [moved[1], moved[0]];
    return { ...a, from: { ...from, row: f }, to: { ...to, row: t } };
  }
}

/** Nothing moves; a reference that a later sort could tear apart is refused already. Used when a file is chosen. */
export class SteadyRows extends RowMove {
  constructor(last: number) {
    super(last, null, false);
  }

  override span(top: number, bottom: number): [number, number] | null {
    return this.partial(top, bottom) ? null : [top, bottom];
  }

  override areas(list: Bounds[]): Bounds[] {
    return list;
  }
}
