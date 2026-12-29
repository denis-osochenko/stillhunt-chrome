/** The rows of the My details section, and how they follow the list (my-details HLD §3). */
import type { Detail } from "@/tracker/details";
import { fold } from "@/tracker/keys";

export type Field = "name" | "value";

/** One row on screen. It keeps its identity through a rename, so its fields keep the focus. */
export interface Row {
  readonly id: number;
  /** The detail as the list has it; null for a new row that has no name yet. */
  saved: Detail | null;
  /** The texts in the fields. */
  name: string;
  value: string;
  error: { field: Field; text: string } | null;
}

export const newRow = (id: number, saved: Detail | null): Row => ({
  id,
  saved,
  name: saved?.name ?? "",
  value: saved?.value ?? "",
  error: null,
});

export const dirty = (r: Row): boolean =>
  r.name !== (r.saved?.name ?? "") || r.value !== (r.saved?.value ?? "");

/** A field nobody typed in follows the list; typed text stays. */
function refresh(r: Row, d: Detail): void {
  const old = r.saved;
  if (old === null || r.name === old.name) r.name = d.name;
  if (old === null || r.value === old.value) r.value = d.value;
  r.saved = d;
  if (!dirty(r)) r.error = null;
}

/** The rows for `list`, in its order. A row belongs to the detail with its saved name. */
export function alignRows(
  rows: readonly Row[],
  list: readonly Detail[],
  make: (d: Detail) => Row,
): Row[] {
  const left = new Map<string, Row>();
  for (const r of rows) if (r.saved) left.set(fold(r.saved.name), r);
  const next = list.map((d) => {
    const r = left.get(fold(d.name));
    if (r === undefined) return make(d);
    left.delete(fold(d.name));
    refresh(r, d);
    return r;
  });
  // New rows stay; so does a row that left the list while it holds typed text: saving it will say why.
  rows.forEach((r, i) => {
    const gone = r.saved !== null && left.has(fold(r.saved.name));
    if (r.saved === null || (gone && dirty(r)))
      next.splice(Math.min(i, next.length), 0, r);
  });
  return next;
}
