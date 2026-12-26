/** The rows of the My details list: what the sheet holds, plus what is typed and not yet saved. */
import { sameName, type Detail } from "@/tracker/details";

export interface Row {
  /** Stable while the page is open, whatever the sheet does. */
  id: number;
  /** The name the sheet knows the row by; null for a new row. */
  saved: string | null;
  savedValue: string;
  /** Typed and not yet saved; null = the field follows the sheet. */
  nameDraft: string | null;
  valueDraft: string | null;
  error: string;
}

export const blankRow = (
  id: number,
  saved: string | null = null,
  savedValue = "",
): Row => ({
  id,
  saved,
  savedValue,
  nameDraft: null,
  valueDraft: null,
  error: "",
});

/** Holds something the sheet does not. */
export const edited = (r: Row): boolean =>
  r.nameDraft !== null || r.valueDraft !== null || r.error !== "";

/**
 * The rows for `list`, keeping each row's identity and what was typed in it.
 * A row the sheet no longer has stays only while something is typed in it, so
 * saving it can say it is gone; new rows stay at the end.
 */
export function reconcile(
  rows: readonly Row[],
  list: readonly Detail[],
  nextId: () => number,
): Row[] {
  const left = new Set(rows);
  const out = list.map((d) => {
    const row = rows.find(
      (r) => left.has(r) && r.saved !== null && sameName(r.saved, d.name),
    );
    if (!row) return blankRow(nextId(), d.name, d.value);
    left.delete(row);
    row.saved = d.name;
    row.savedValue = d.value;
    return row;
  });
  rows.forEach((r, i) => {
    if (!left.has(r)) return;
    if (r.saved === null) out.push(r);
    else if (edited(r)) out.splice(Math.min(i, out.length), 0, r);
  });
  return out;
}
