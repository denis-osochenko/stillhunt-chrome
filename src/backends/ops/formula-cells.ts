import { columnNames } from "@/tracker/column-names";
import { mapHeader } from "@/tracker/columns";
import type { Cell } from "@/tracker/parse";
import type { TrackerRow } from "@/tracker/types";
import type { TrackerDocument } from "./table-ops";

/** Header names of the cells of `row` whose "rowIndex:columnIndex" key is in `marks`, in sheet order. */
function namesOf(
  doc: TrackerDocument,
  marks: ReadonlySet<string> | ReadonlyMap<string, string>,
  rows: TrackerRow[],
): (string[] | undefined)[] {
  // Sheet order, sorted once for all rows.
  const byIndex = [...columnNames(doc.tables.main[0] ?? [])]
    .map(([name, i]) => [i, name] as const)
    .sort((a, b) => a[0] - b[0]);
  return rows.map((row) => {
    const names: string[] = [];
    for (const [i, name] of byIndex)
      if (marks.has(`${row.ref.rowNumber - 1}:${i}`)) names.push(name);
    return names.length > 0 ? names : undefined;
  });
}

/** Rows with `formulas` set to the header names of their formula cells; absent when none (board HLD §8.3). */
export function withFormulas(
  doc: TrackerDocument,
  rows: TrackerRow[],
): TrackerRow[] {
  const formulas = doc.formulas;
  if (formulas === undefined || formulas.size === 0) return rows;
  const found = namesOf(doc, formulas, rows);
  return rows.map((row, n) => {
    const names = found[n];
    return names ? { ...row, formulas: names } : row;
  });
}

/**
 * "rowIndex:columnIndex" of the main tab's user-column cells (not a standard column) holding a number or boolean,
 * mapped to the text the sheet shows (`shown`, when it has it) or else the raw value as text; a date is a number
 * (board HLD §8.3). The tracker's own columns keep their parsing.
 */
export function typedCells(
  main: Cell[][],
  shown?: ReadonlyMap<string, string>,
): Map<string, string> {
  const header = main[0] ?? [];
  const standard = new Set(Object.values(mapHeader(header).columns));
  const userCols = [...columnNames(header).values()].filter(
    (i) => !standard.has(i),
  );
  const found = new Map<string, string>();
  main.forEach((row, r) => {
    if (r === 0) return;
    for (const c of userCols) {
      const v = row[c];
      if (typeof v === "number" || typeof v === "boolean")
        found.set(`${r}:${c}`, shown?.get(`${r}:${c}`) ?? String(v));
    }
  });
  return found;
}

/** Rows with `typed` set to the header names of their typed cells and `extra` holding their display text; absent when none (board HLD §8.3). */
export function withTyped(
  doc: TrackerDocument,
  rows: TrackerRow[],
): TrackerRow[] {
  const typed = doc.typed;
  if (typed === undefined || typed.size === 0) return rows;
  const found = namesOf(doc, typed, rows);
  const names = columnNames(doc.tables.main[0] ?? []);
  return rows.map((row, n) => {
    const headers = found[n];
    if (!headers) return row;
    // fromEntries defines own properties, so a "__proto__" header stays an ordinary key.
    const extra = Object.fromEntries([
      ...Object.entries(row.extra),
      ...headers.map((h): [string, string] => [
        h,
        (typed.get(`${row.ref.rowNumber - 1}:${names.get(h)}`) ?? "").trim(),
      ]),
    ]);
    return { ...row, extra, typed: headers };
  });
}
