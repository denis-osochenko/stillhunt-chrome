/** The rows of the My details section on screen (my-details LLD §8.1). Pure. */
import type { Detail } from "@/tracker/details";
import { fold } from "@/tracker/keys";

export type Field = "name" | "value";

export interface Row {
  id: number; // local, never reused; the {#each} key
  saved: Detail | null; // as in the sheet; null for a new row
  name: string; // field text
  value: string;
  error: string; // under the row, "" = none
  wrong: Field | null; // the field the error is about
}

export const newRow = (id: number, saved: Detail | null = null): Row => ({
  id,
  saved,
  name: saved?.name ?? "",
  value: saved?.value ?? "",
  error: "",
  wrong: null,
});

/** A new row nobody typed in. */
export const isEmptyNew = (r: Row): boolean =>
  r.saved === null && fold(r.name) === "" && r.value.trim() === "";

/**
 * The rows for the sheet's list, in its order. A field with unsaved text keeps it; a saved row
 * that is not listed goes; rows not in the sheet yet stay at the end.
 */
export function adopt(
  rows: readonly Row[],
  list: readonly Detail[],
  nextId: () => number,
): Row[] {
  const bySaved = new Map(
    rows.flatMap((r) => (r.saved === null ? [] : [[fold(r.saved.name), r]])),
  );
  const listed = list.map((d) => {
    const row = bySaved.get(fold(d.name));
    if (row === undefined || row.saved === null) return newRow(nextId(), d);
    return {
      ...row,
      saved: d,
      name: row.name === row.saved.name ? d.name : row.name,
      value: row.value === row.saved.value ? d.value : row.value,
    };
  });
  return [...listed, ...rows.filter((r) => r.saved === null)];
}

/**
 * The rows after the change that `gave` one of them its name was refused: another row of the sheet
 * may have that name. A renamed row goes back to `kept`, with what is being typed in it; a row that
 * was to be new under `gave` goes.
 */
export function withoutName(
  rows: readonly Row[],
  gave: string,
  kept: string,
): Row[] {
  const has = (r: Row, name: string): boolean =>
    r.saved !== null && fold(r.saved.name) === fold(name);
  const row = rows.find((r) => has(r, gave));
  if (row === undefined || row.saved === null) return [...rows];
  if (gave === kept) return rows.filter((r) => r !== row);
  const { saved } = row;
  // A list that came before the refusal may show the old name in a row of its own.
  const listed = rows.find((r) => r !== row && has(r, kept))?.saved;
  const next = { name: kept, value: listed?.value ?? saved.value };
  const back: Row = {
    ...row,
    saved: next,
    name: row.name === saved.name ? kept : row.name,
    value: row.value === saved.value ? next.value : row.value,
  };
  return rows.flatMap((r) => (r === row ? [back] : has(r, kept) ? [] : [r]));
}
