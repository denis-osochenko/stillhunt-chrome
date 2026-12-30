/** The sort order of a tracker document, shared by the backends (PRD §5.5). */
import { sortOrder } from "@/tracker/sort";
import { parseDocument, withSeedTabs, type TrackerDocument } from "./table-ops";

/** Sort order of a table, null when already sorted. */
export function orderOf(doc: TrackerDocument): number[] | null {
  // Blank Statuses/Categories tabs follow the seed, like the colour rules.
  const { schema } = parseDocument(withSeedTabs(doc));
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

export function applyOrder<T>(
  rows: readonly T[],
  order: readonly number[],
): T[] {
  const result: T[] = [];
  for (const i of order) {
    if (!(i in rows)) {
      throw new Error(
        `applyOrder: index ${i} out of range for ${rows.length} rows`,
      );
    }
    result.push(rows[i] as T);
  }
  return result;
}

/**
 * `doc` with its data rows in `order`; formula and typed cells keep their rows' new positions.
 * Rows below the ordered ones are not part of the result: they are blank.
 */
export function sortedDocument(
  doc: TrackerDocument,
  order: readonly number[],
): TrackerDocument {
  const main = [
    doc.tables.main[0] ?? [],
    ...applyOrder(doc.tables.main.slice(1), order),
  ];
  const next: TrackerDocument = { ...doc, tables: { ...doc.tables, main } };
  const positions = new Map(order.map((from, to) => [from, to]));
  const rekey = (key: string): string => {
    const [r, c] = key.split(":");
    const pos = positions.get(Number(r) - 1);
    return pos === undefined ? key : `${pos + 1}:${c}`;
  };
  if (doc.formulas) next.formulas = new Set([...doc.formulas].map(rekey));
  if (doc.typed)
    next.typed = new Map([...doc.typed].map(([k, v]) => [rekey(k), v]));
  return next;
}
