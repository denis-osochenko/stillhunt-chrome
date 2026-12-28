import type { Cell } from "@/tracker/parse";

/** One cell of a table that has to be written, 0-based with the header at row 0. */
export interface CellDiff {
  rowIndex: number;
  columnIndex: number;
  value: Cell;
}

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** Each cell of `after` whose trimmed text differs from `before`; rows beyond `after` are not looked at. */
export function tableDiff(before: Cell[][], after: Cell[][]): CellDiff[] {
  const out: CellDiff[] = [];
  after.forEach((row, rowIndex) => {
    const old = before[rowIndex] ?? [];
    const width = Math.max(row.length, old.length);
    for (let c = 0; c < width; c++) {
      if (text(row[c]) !== text(old[c]))
        out.push({ rowIndex, columnIndex: c, value: row[c] ?? "" });
    }
  });
  return out;
}
