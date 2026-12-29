import { fold } from "./keys";
import { toLocalDate } from "./dates";
import { findLabel } from "./labels";
import type { Cell } from "./parse";
import { splitStatus } from "./status";
import type { CategoryDef, LabelDef, StandardColumn } from "./types";

const isBlank = (row: Cell[]): boolean =>
  row.every((c) => String(c ?? "").trim() === "");

const text = (v: Cell | undefined): string => String(v ?? "").trim();

/**
 * Desired row order of the Tracker sheet: order[i] is the current data-row
 * index (0 = main[1]) that must end at position i. Rank 1 is the row's
 * category (order of `categories`), rank 2 is "Updated on" descending;
 * ties keep the current relative order. Null when the order is unchanged.
 */
export function sortOrder(
  main: Cell[][],
  columns: Partial<Record<StandardColumn, number>>,
  labels: readonly LabelDef[],
  categories: readonly CategoryDef[],
): number[] | null {
  const rows = main.slice(1);
  let last = -1;
  rows.forEach((row, i) => {
    if (!isBlank(row)) last = i;
  });
  if (last < 0) return null;
  const data = rows.slice(0, last + 1);

  const inProgress = categories.findIndex(
    (c) => fold(c.name) === "in progress",
  );
  const fallbackRank = inProgress === -1 ? categories.length : inProgress;

  const statusCol = columns.Status;
  const categoryRank = (row: Cell[]): number => {
    const items = splitStatus(
      text(statusCol === undefined ? null : row[statusCol]),
    );
    const lastItem = items[items.length - 1];
    if (lastItem === undefined) return categories.length + 1;
    const def = findLabel(lastItem, labels);
    if (def !== undefined && def.category !== "") {
      const wanted = fold(def.category);
      const idx = categories.findIndex((c) => fold(c.name) === wanted);
      if (idx !== -1) return idx;
    }
    return fallbackRank;
  };

  const updatedCol = columns["Updated on"];
  const updatedOn = (row: Cell[]): string | undefined =>
    updatedCol === undefined ? undefined : toLocalDate(row[updatedCol] ?? null);

  // Once per row: a comparison is made many times for each.
  const ranks = data.map(categoryRank);
  const dates = data.map(updatedOn);
  const rank = (i: number): number => ranks[i] ?? 0;

  const order = data
    .map((_, i) => i)
    .sort((a, b) => {
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      if (updatedCol !== undefined) {
        const da = dates[a];
        const db = dates[b];
        if (da !== db) {
          if (da === undefined) return 1; // undated rows go last
          if (db === undefined) return -1;
          return da < db ? 1 : -1; // newest first
        }
      }
      return a - b; // stable: ties keep the current order
    });

  return order.every((v, i) => v === i) ? null : order;
}
