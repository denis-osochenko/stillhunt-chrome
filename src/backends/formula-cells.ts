import { columnNames } from "../tracker/column-names";
import type { TrackerRow } from "../tracker/types";
import type { TrackerDocument } from "./table-ops";

/** Rows with `formulas` set to the header names of their formula cells; absent when none (board HLD §8.3). */
export function withFormulas(
  doc: TrackerDocument,
  rows: TrackerRow[],
): TrackerRow[] {
  const formulas = doc.formulas;
  if (formulas === undefined || formulas.size === 0) return rows;
  // Sheet order, sorted once for all rows.
  const byIndex = [...columnNames(doc.tables.main[0] ?? [])]
    .map(([name, i]) => [i, name] as const)
    .sort((a, b) => a[0] - b[0]);
  return rows.map((row) => {
    const names: string[] = [];
    for (const [i, name] of byIndex)
      if (formulas.has(`${row.ref.rowNumber - 1}:${i}`)) names.push(name);
    return names.length > 0 ? { ...row, formulas: names } : row;
  });
}
