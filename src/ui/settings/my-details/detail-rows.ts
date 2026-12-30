/** The rows of the My details section on screen (my-details LLD §8.1). Pure. */
import type { EndedName, PendingDetail } from "@/service/contract/snapshot";
import type { TrackerErrorInfo } from "@/errors";
import type { Detail } from "@/tracker/details";
import { fold } from "@/tracker/keys";

export type Field = "name" | "value";

/** A rename, new detail or Undo of a row that is not known to be over. */
export interface Naming {
  id: string; // of the change
  name: string;
  value: string | null; // of a new detail or an Undo; null for a rename
  waits: boolean; // in the queue, for longer than a moment
  /** A copy of the tracker made after the worker got it was seen; one without it says that it is over. */
  seen: boolean;
}

/** What the user did to a row while its name is under way. */
export interface Kept {
  name: string | null;
  value: string | null;
  remove: boolean;
  seen: string; // the value of the row when Remove was pressed
  action: number; // the last of them, for the status line
}
export const NOTHING_KEPT: Kept = {
  name: null,
  value: null,
  remove: false,
  seen: "",
  action: 0,
};

export interface Row {
  id: number; // local, never reused; the {#each} key
  saved: Detail | null; // as in the sheet, never a name under way; null for a new row
  name: string; // field text
  value: string;
  error: string; // under the row, "" = none
  wrong: Field | null; // the field the error is about
  naming: Naming | null;
  kept: Kept;
  /** Of a row that Undo puts back: the detail above it, null when it was the first. */
  after?: string | null;
}

export const newRow = (id: number, saved: Detail | null = null): Row => ({
  id,
  saved,
  name: saved?.name ?? "",
  value: saved?.value ?? "",
  error: "",
  wrong: null,
  naming: null,
  kept: { ...NOTHING_KEPT },
});

export const isKept = ({ kept }: Row): boolean =>
  kept.remove || kept.name !== null || kept.value !== null;

/** Nothing of the row is lost with the page: no change is kept, and it is in the sheet or not on its way there. */
export const isSettled = (r: Row): boolean =>
  !isKept(r) && (r.saved !== null || r.naming === null);

/** A new row nobody typed in. */
export const isEmptyNew = (r: Row): boolean =>
  r.saved === null &&
  r.naming === null &&
  fold(r.name) === "" &&
  r.value.trim() === "";

export const isSaved = (r: Row, name: string): boolean =>
  r.saved !== null && fold(r.saved.name) === fold(name);

/** The detail is what the row's name change makes of it: Google made the change, and only its answer was lost. */
const isMade = (r: Row, d: Detail, listed: (name: string) => boolean) =>
  r.naming !== null &&
  fold(r.naming.name) === fold(d.name) &&
  (r.naming.value ?? r.saved?.value) === d.value &&
  (r.saved === null || !listed(r.saved.name));

/**
 * The rows for the sheet's list, in its order. A field with unsaved text keeps it; a saved row
 * that is not listed goes, unless its rename is under way; rows not in the sheet yet stay at the
 * end, and one that Undo puts back at its place.
 */
export function adopt(
  rows: readonly Row[],
  list: readonly Detail[],
  nextId: () => number,
): Row[] {
  const names = new Set(list.map((d) => fold(d.name)));
  const listed = (name: string) => names.has(fold(name));
  const next = list.map((d) => {
    const row = rows.find((r) => isSaved(r, d.name));
    if (row === undefined || row.saved === null)
      return rows.find((r) => isMade(r, d, listed)) ?? newRow(nextId(), d);
    return {
      ...row,
      saved: d,
      name: row.name === row.saved.name ? d.name : row.name,
      value: row.value === row.saved.value ? d.value : row.value,
    };
  });
  const ids = new Set(next.map((r) => r.id));
  for (const row of rows) {
    if (ids.has(row.id) || (row.saved !== null && row.naming === null))
      continue;
    const { after } = row;
    const above =
      typeof after === "string" ? next.findIndex((r) => isSaved(r, after)) : -1;
    if (after === undefined || (after !== null && above < 0)) next.push(row);
    else next.splice(above + 1, 0, row);
  }
  return next;
}

/** The row's name change is over. `written`: its name and value are what the sheet has now. */
export function endNaming(row: Row, written = false): void {
  if (written && row.naming !== null) {
    const { name, value } = row.naming;
    row.saved = { name, value: value ?? row.saved?.value ?? "" };
  }
  row.naming = null;
  delete row.after;
}

/** The rows with the names that wait in the worker, also those another page gave. */
export function withWaiting(
  rows: readonly Row[],
  pending: readonly PendingDetail[],
  nextId: () => number,
): Row[] {
  const next = [...rows];
  for (const { id, change } of pending) {
    if (next.some((r) => r.naming?.id === id)) continue;
    if (change.kind === "add" || change.kind === "restore") {
      const { name, value } = change;
      next.push({
        ...newRow(nextId()),
        name,
        value,
        naming: { id, name, value, waits: true, seen: true },
        ...(change.kind === "restore" ? { after: change.after } : {}),
      });
    } else if (change.kind === "set" && change.field === "name") {
      const at = next.findIndex((r) => isSaved(r, change.name));
      const row = next[at];
      if (row === undefined || row.naming !== null) continue;
      next[at] = {
        ...row,
        name: row.name === row.saved?.name ? change.text : row.name,
        naming: {
          id,
          name: change.text,
          value: null,
          waits: true,
          seen: true,
        },
      };
    }
  }
  return next;
}

/** How a name change stands by a copy of the tracker. In doubt: it is over, and nothing says how. */
export function standing(
  { id, seen }: Naming,
  pending: readonly PendingDetail[],
  ended: readonly EndedName[],
): "waits" | "unknown" | "written" | "doubt" | { refused: TrackerErrorInfo } {
  const end = ended.find((e) => e.id === id);
  if (end) return end.error ? { refused: end.error } : "written";
  if (pending.some((p) => p.id === id)) return "waits";
  return seen ? "doubt" : "unknown";
}

/** What the row says about what is kept for it. */
export function keptNote(row: Row): string {
  if (!row.naming?.waits || !isKept(row)) return "";
  return row.kept.remove
    ? "Removed once the name is saved."
    : "Saved once the name is saved.";
}
