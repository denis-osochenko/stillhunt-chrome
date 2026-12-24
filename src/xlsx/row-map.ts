/** How rows of the main tab move, and what that does to a reference (excel LLD §6.1). */
import { MAX_ROW } from "./cells";

export interface RowMap {
  /** A new row at row 2 before the permutation. */
  inserted: boolean;
  /** order[i] is the data row (0 = row 2, after the insert) that ends at row i + 2; null: no sort. */
  order: number[] | null;
  /** Last job row before the change. */
  jobEnd: number;
}

/** Rows `from`..`to`, inclusive. Null stands for whole columns. */
export interface RowSpan {
  from: number;
  to: number;
}

export type AreaClass =
  "columns" | "single" | "header" | "covering" | "below" | "partial";

export function classifyArea(area: RowSpan | null, jobEnd: number): AreaClass {
  if (area === null) return "columns";
  const { from, to } = area;
  if (from === to) return "single";
  if (to === 1) return "header";
  if (from <= 2 && to >= Math.max(jobEnd, 2)) return "covering";
  return from > jobEnd ? "below" : "partial";
}

export const isMoved = (map: RowMap): boolean =>
  map.inserted || map.order !== null;

/** Where each data row ends up: position[index after the insert] = row number. */
function positions(map: RowMap): Map<number, number> {
  const known = cache.get(map);
  if (known) return known;
  const made = new Map(map.order?.map((from, at) => [from, at + 2]) ?? []);
  cache.set(map, made);
  return made;
}
const cache = new WeakMap<RowMap, Map<number, number>>();

/** The new number of the row that was `row`. */
export function mapRow(row: number, map: RowMap): number {
  if (row <= 1) return row;
  const shifted = Math.min(row + (map.inserted ? 1 : 0), MAX_ROW);
  return positions(map).get(shifted - 2) ?? shifted;
}

/** The number the inserted row ends at. */
export const newRow = (map: RowMap): number => positions(map).get(0) ?? 2;

/** The span after the move; null when it cannot be kept right. */
export function mapArea(
  area: RowSpan | null,
  map: RowMap,
): RowSpan | null | undefined {
  const grow = (row: number): number =>
    Math.min(row + (map.inserted ? 1 : 0), MAX_ROW);
  switch (classifyArea(area, map.jobEnd)) {
    case "columns":
    case "header":
      return area;
    case "single": {
      const row = mapRow((area as RowSpan).from, map);
      return { from: row, to: row };
    }
    case "covering":
      return { from: (area as RowSpan).from, to: grow((area as RowSpan).to) };
    case "below":
      return {
        from: grow((area as RowSpan).from),
        to: grow((area as RowSpan).to),
      };
    case "partial":
      return undefined;
  }
}
