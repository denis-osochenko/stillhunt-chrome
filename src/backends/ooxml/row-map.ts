// Where every row of the main tab goes in one change (excel LLD §5). Rows are
// 1-based sheet rows; row 1 is the header.

export const MAX_ROW = 1048576;

export interface RowMap {
  /** The last job row before the change; 1 when there are no jobs. */
  last: number;
  /** order[i] is the old row that lands on row i + 2; null is the new row. */
  order: readonly (number | null)[];
}

export type RangeResult = { rows: [number, number] } | "split";

export const inserted = (map: RowMap): number =>
  map.order.includes(null) ? 1 : 0;

const positions = new WeakMap<RowMap, Map<number, number>>();
function newRows(map: RowMap): Map<number, number> {
  let found = positions.get(map);
  if (!found) {
    found = new Map();
    for (const [i, old] of map.order.entries())
      if (old !== null) found.set(old, i + 2);
    positions.set(map, found);
  }
  return found;
}

/** The new position of one row. */
export function mapRow(map: RowMap, row: number): number {
  if (row === 1) return 1;
  if (row <= map.last) return newRows(map).get(row) ?? row;
  return Math.min(row + inserted(map), MAX_ROW);
}

/** The rows `first` to `last` as one range; the first line of the table that fits wins. */
export function mapRange(
  map: RowMap,
  first: number,
  last: number,
): RangeResult {
  const n = inserted(map);
  const down = (r: number) => Math.min(r + n, MAX_ROW);
  if (last === 1) return { rows: [first, last] };
  if (first === last && first >= 2 && first <= map.last) {
    const to = mapRow(map, first);
    return { rows: [to, to] };
  }
  if (first <= 2 && last >= map.last) return { rows: [first, down(last)] };
  if (first > map.last) return { rows: [down(first), down(last)] };
  return "split";
}

/** The new rows of `first` to `last` as sorted ranges, for what can be split. */
export function splitRanges(
  map: RowMap,
  first: number,
  last: number,
): [number, number][] {
  const rows: number[] = [];
  for (let r = first; r <= Math.min(last, map.last); r++)
    rows.push(mapRow(map, r));
  rows.sort((a, b) => a - b);
  const out: [number, number][] = [];
  const add = (from: number, to: number) => {
    const tail = out[out.length - 1];
    if (tail && from <= tail[1] + 1) tail[1] = Math.max(tail[1], to);
    else out.push([from, to]);
  };
  for (const r of rows) add(r, r);
  if (last > map.last) {
    const n = inserted(map);
    add(Math.max(first, map.last + 1) + n, Math.min(last + n, MAX_ROW));
  }
  return out;
}
