/** my-details PRD §6: the rows of the My details section and the rules that decide what a change writes. */
import {
  cleanDetailName,
  cleanDetailValue,
  DETAIL_NAME_MAX,
  DETAIL_VALUE_MAX,
  isValidDetailValue,
  validateDetailName,
  type Detail,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";

export interface DetailRow {
  id: number;
  /** The Name field's text, as typed. */
  name: string;
  /** The Value field's text, as typed. */
  value: string;
  /** The detail as the sheet holds it; null for a row not written yet. */
  saved: Detail | null;
  /** The message for the Name field; "" when there is none. */
  nameError: string;
  /** The message for the Value field; "" when there is none. */
  valueError: string;
  /**
   * The names the row may hold in the sheet while a write of it is in flight (the
   * old and the new name of a rename); empty when none. The worker publishes its
   * snapshot before it answers, so a snapshot can arrive while the row is in flight.
   */
  pending: string[];
  /**
   * The sheet is removing the row. It stays on the page until the sheet answers, and
   * Undo does not point at it.
   */
  removing: boolean;
}

/** A row with no message and nothing in flight. */
export function newRow(
  id: number,
  name: string,
  value: string,
  saved: Detail | null,
  pending: string[] = [],
): DetailRow {
  return {
    id,
    name,
    value,
    saved,
    nameError: "",
    valueError: "",
    pending,
    removing: false,
  };
}

export const GIVE_NAME = "Give this detail a name.";

/** The Name text is not the saved name (a new row: any name at all). */
export const nameChanged = (r: DetailRow): boolean =>
  r.saved === null || cleanDetailName(r.name) !== r.saved.name;

/** The Value text is not the saved value, compared as one line on both sides. */
export const valueChanged = (r: DetailRow): boolean =>
  r.saved !== null &&
  cleanDetailValue(r.value) !== cleanDetailValue(r.saved.value);

/** The names the other rows hold: the sheet's for a written row, the typed one for a new row. */
export function namesOthers(rows: readonly DetailRow[], id: number): string[] {
  return rows
    .filter((r) => r.id !== id)
    .map((r) => r.saved?.name ?? cleanDetailName(r.name))
    .filter((n) => n !== "");
}

/** The message for a name that may not be written, or null. Case and extra spaces do not make a new name. */
export function nameProblem(
  name: string,
  others: readonly string[],
): string | null {
  const problem = validateDetailName(name, others);
  if (problem === null) return null;
  if (problem === "empty") return GIVE_NAME;
  if (problem === "tooLong")
    return `Keep the name to ${DETAIL_NAME_MAX} characters.`;
  return `“${cleanDetailName(name)}” is already in the list.`;
}

export function valueProblem(value: string): string | null {
  return isValidDetailValue(value)
    ? null
    : `Keep the value to ${DETAIL_VALUE_MAX} characters.`;
}

/**
 * The index a restored row goes to: right after the row named `after`; the top for null;
 * the end of the written rows when that name is no longer in the list.
 */
export function restoreIndex(
  rows: readonly DetailRow[],
  after: string | null,
): number {
  if (after === null) return 0;
  const i = rows.findIndex(
    (r) => r.saved !== null && fold(r.saved.name) === fold(after),
  );
  return i >= 0 ? i + 1 : rows.filter((r) => r.saved !== null).length;
}

/**
 * Rows that follow the sheet. A row whose text is unchanged takes the sheet's name and
 * value; a row being edited keeps the text it was typed in and takes the sheet's text
 * for the other field. Rows the sheet no longer has are dropped.
 * A row with a write in flight is matched through its pending names and keeps its
 * place and text (so a snapshot published before the answer adds nothing twice); a
 * row being removed is kept while the sheet still shows its detail, and a detail the
 * sheet shows that a written row already matches is never taken by a removal in flight.
 * A new row not written yet stays at the end.
 */
export function resyncRows(
  rows: readonly DetailRow[],
  details: readonly Detail[],
  nextId: () => number,
): DetailRow[] {
  const inFlight = rows.filter((r) => r.pending.length > 0);
  const written = rows.filter(
    (r) => r.saved !== null && r.pending.length === 0,
  );
  const taken = new Set<DetailRow>();
  const flightMatches = (r: DetailRow, d: Detail): boolean => {
    const key = fold(d.name);
    return (
      r.pending.some((n) => fold(n) === key) ||
      (r.saved !== null && fold(r.saved.name) === key)
    );
  };
  const out: DetailRow[] = [];
  for (const d of details) {
    const key = fold(d.name);
    const flight = inFlight.find(
      (r) => !taken.has(r) && !r.removing && flightMatches(r, d),
    );
    if (flight !== undefined) {
      taken.add(flight);
      out.push(flight);
      continue;
    }
    const old = written.find(
      (r) => !taken.has(r) && r.saved !== null && fold(r.saved.name) === key,
    );
    if (old !== undefined) {
      taken.add(old);
      out.push({
        ...old,
        name: nameChanged(old) ? old.name : d.name,
        value: valueChanged(old) ? old.value : d.value,
        saved: { ...d },
      });
      continue;
    }
    const removal = inFlight.find(
      (r) =>
        !taken.has(r) &&
        r.removing &&
        r.saved !== null &&
        fold(r.saved.name) === key,
    );
    if (removal !== undefined) {
      taken.add(removal);
      out.push(removal);
      continue;
    }
    out.push(newRow(nextId(), d.name, d.value, { ...d }));
  }
  // A row in flight that the snapshot does not show yet keeps the place it had.
  for (const r of inFlight) {
    if (taken.has(r)) continue;
    const at = rows.indexOf(r);
    out.splice(Math.min(at, out.length), 0, r);
  }
  return [
    ...out,
    ...rows.filter((r) => r.saved === null && r.pending.length === 0),
  ];
}
