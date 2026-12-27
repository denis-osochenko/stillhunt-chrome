/** Where rows of the job list go, and what that means for a reference to them (Excel storage HLD §5). */
import { parseBoxes, writeBox, type Area, type Box } from "./xlsx/refs";

export interface RowMove {
  /** False only for `stay`. */
  moves: boolean;
  /** The last row of the job list now; 1 when it is empty. The first job is in row 2. */
  last: number;
  /** The last row afterwards: one more when a job is added. */
  newLast: number;
  /** The last row that may move; those below stay. */
  end: number;
  /** The new place of a row. */
  to: (row: number) => number;
}

export const FIRST = 2;
/** The answer for a reference that cannot stay right. */
export const PARTIAL = "partial";

/** A move that changes nothing: used to look for references that no move could keep right. */
export const stay = (last: number): RowMove => ({
  moves: false,
  last,
  newLast: last,
  end: last,
  to: (r) => r,
});

/** The rows a reference means afterwards. */
export function mapRows(
  r1: number,
  r2: number,
  m: RowMove,
): [number, number] | typeof PARTIAL {
  if (r1 === r2) {
    const r = m.to(r1);
    return [r, r];
  }
  if (r1 <= FIRST && r2 >= m.last) return [r1, Math.max(r2, m.newLast)];
  return r2 < FIRST || r1 > m.last ? [r1, r2] : PARTIAL;
}

/** An area of the job tab after the move, in whatever order its corners are written. */
export function mapArea(a: Area, m: RowMove): Area | typeof PARTIAL {
  if (a.rows === null) return a;
  const [p, q] = a.rows;
  const flipped = p.at > q.at;
  const [low, high] = flipped ? [q, p] : [p, q];
  const rows = mapRows(low.at, high.at, m);
  if (rows === PARTIAL) return PARTIAL;
  const next = [
    { ...low, at: rows[0] },
    { ...high, at: rows[1] },
  ] as const;
  return { ...a, rows: flipped ? [next[1], next[0]] : [next[0], next[1]] };
}

/** Boxes that together cover the same cells, rows that follow each other joined. */
function join(boxes: readonly Box[]): Box[] {
  const sorted = [...boxes].sort(
    (a, b) => a.c1 - b.c1 || a.c2 - b.c2 || a.r1 - b.r1,
  );
  const out: Box[] = [];
  for (const b of sorted) {
    const prev = out.at(-1);
    if (prev && prev.c1 === b.c1 && prev.c2 === b.c2 && b.r1 <= prev.r2 + 1)
      prev.r2 = Math.max(prev.r2, b.r2);
    else out.push({ ...b });
  }
  return out.sort((a, b) => a.r1 - b.r1 || a.c1 - b.c1);
}

/** Where the cells of `boxes` are afterwards. A box over some of the jobs is taken apart: each row keeps what it had. */
export function mapBoxes(boxes: readonly Box[], m: RowMove): Box[] {
  const kept: Box[] = [];
  const apart: Box[] = [];
  for (const b of boxes) {
    const rows = mapRows(b.r1, b.r2, m);
    if (rows !== PARTIAL) kept.push({ ...b, r1: rows[0], r2: rows[1] });
    else {
      for (let r = b.r1; r <= Math.min(b.r2, m.end); r++)
        apart.push({ ...b, r1: m.to(r), r2: m.to(r) });
      if (b.r2 > m.end) apart.push({ ...b, r1: Math.max(b.r1, m.end + 1) });
    }
  }
  return apart.length === 0 ? kept : join([...kept, ...apart]);
}

/** `mapBoxes` for an attribute; the text comes back untouched when nothing moved. */
export function mapSqref(sqref: string, m: RowMove): string {
  const boxes = parseBoxes(sqref);
  const next = mapBoxes(boxes, m);
  const same =
    next.length === boxes.length &&
    next.every((b, i) => writeBox(b) === writeBox(boxes[i] as Box));
  if (same) return sqref;
  // The formula of a rule is written for the first cell: its column stays the first, and there the topmost piece.
  const aside = (b: Box): number => Number(b.c1 !== boxes[0]?.c1);
  next.sort((a, b) => aside(a) - aside(b) || a.r1 - b.r1 || a.c1 - b.c1);
  return next.map(writeBox).join(" ");
}
