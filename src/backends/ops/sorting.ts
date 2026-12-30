import { sortOrder } from "@/tracker/sort";
import * as ops from "./table-ops";
import type { TrackerDocument } from "./table-ops";

/** Sort order of a table, null when already sorted. */
export function orderOf(doc: TrackerDocument): number[] | null {
  // Blank Statuses/Categories tabs follow the seed, like the colour rules.
  const { schema } = ops.parseDocument(ops.withSeedTabs(doc));
  return sortOrder(
    doc.tables.main,
    schema.columns,
    schema.labels,
    schema.categories,
  );
}

/** The row's number after `order` is applied (rows of the sheet are 1-based, data starts at 2). */
export function finalRowNumber(
  rowNumber: number,
  order: number[] | null,
): number {
  if (order === null) return rowNumber;
  const pos = order.indexOf(rowNumber - 2);
  return pos === -1 ? rowNumber : pos + 2;
}
