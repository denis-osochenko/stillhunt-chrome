/** The rows of the My details list: what the sheet holds, plus what is typed and not yet saved. */
import type { TrackerErrorInfo } from "@/errors";
import {
  addressedName,
  givenName,
  sameName,
  type Detail,
  type DetailChange,
} from "@/tracker/details";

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

/** The rows with a refused one kept as the row that holds its name. */
export function reclaim(rows: readonly Row[], row: Row): Row[] {
  const clash = rows.find(
    (r) =>
      r.id !== row.id &&
      row.saved !== null &&
      r.saved !== null &&
      sameName(r.saved, row.saved),
  );
  if (clash)
    return rows
      .filter((r) => r.id !== row.id)
      .map((r) => (r.id === clash.id ? row : r));
  return rows.some((r) => r.id === row.id) ? [...rows] : [...rows, row];
}

/**
 * Takes back on the rows a refused change that named a row, or cited one that
 * did: the row returns to the name the sheet has (none for an addition), so it
 * never takes over another row of the refused name. With `keep`, what was sent
 * after stays typed in it. Call latest change first, so the newest text wins.
 * Changes `rows` in place.
 */
export function revert(
  rows: readonly Row[],
  change: DetailChange,
  keep: boolean,
): void {
  const name =
    givenName(change) ??
    (change.needs === undefined ? null : addressedName(change));
  const row = rows.find(
    (r) => name !== null && r.saved !== null && sameName(r.saved, name),
  );
  if (!row) return;
  if (change.kind === "value") {
    if (keep) row.valueDraft ??= change.value;
  } else if (change.kind === "rename") {
    row.saved = change.name;
    if (keep && change.needs !== undefined) row.nameDraft ??= change.to;
  } else if (
    change.kind === "add" ||
    (change.kind === "restore" && edited(row))
  ) {
    row.saved = null;
    row.savedValue = "";
    row.nameDraft ??= change.detail.name;
    row.valueDraft ??= change.detail.value;
  }
}

/** The row still holding `name` as typed and refused. */
const holding = (rows: readonly Row[], name: string) =>
  rows.find(
    (r) => r.nameDraft !== null && sameName(r.nameDraft.trim(), name.trim()),
  );

/**
 * A refused queued change leaves what was typed in its field, as a refused save
 * does; a refused addition comes back as a new row. Changes `rows` in place.
 */
export function keepTyped(
  rows: Row[],
  change: DetailChange,
  error: TrackerErrorInfo,
  nextId: () => number,
): void {
  if (change.needs !== undefined) {
    // revert() has put its text back; what is left: a removed addition stays removed.
    const row =
      change.kind === "remove" ? holding(rows, change.name) : undefined;
    if (row?.saved === null) rows.splice(rows.indexOf(row), 1);
    return;
  }
  const named = (name: string) =>
    rows.find((r) => r.saved !== null && sameName(r.saved, name));
  const taken = error.code === "Duplicate" ? error.message : "";
  if (change.kind === "value") {
    const row = named(change.name);
    if (row) row.valueDraft ??= change.value;
  } else if (change.kind === "rename") {
    const row = named(change.name);
    if (!row) return;
    row.nameDraft ??= change.to;
    // A newer name sent after it has not been refused by name.
    if (row.nameDraft === change.to) row.error = taken;
  } else if (change.kind === "add") {
    const held = holding(rows, change.detail.name);
    if (held?.saved === null) held.error = taken;
    else
      rows.push({
        ...blankRow(nextId()),
        nameDraft: change.detail.name,
        valueDraft: change.detail.value,
        error: taken,
      });
  }
}
