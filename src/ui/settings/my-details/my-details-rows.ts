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
  /** The message under the row; "" when there is none. */
  error: string;
}

export const GIVE_NAME = "Give this detail a name.";

/** The Name text is not the saved name (a new row: any name at all). */
export const nameChanged = (r: DetailRow): boolean =>
  r.saved === null || cleanDetailName(r.name) !== r.saved.name;

export const valueChanged = (r: DetailRow): boolean =>
  r.saved !== null && cleanDetailValue(r.value) !== r.saved.value;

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
 * value; a row being edited keeps its text. Rows the sheet no longer has are dropped;
 * rows not written yet stay at the end.
 */
export function resyncRows(
  rows: readonly DetailRow[],
  details: readonly Detail[],
  nextId: () => number,
): DetailRow[] {
  const written = rows.filter((r) => r.saved !== null);
  const fresh = details.map((d): DetailRow => {
    const old = written.find(
      (r) => r.saved !== null && fold(r.saved.name) === fold(d.name),
    );
    if (old !== undefined && (nameChanged(old) || valueChanged(old)))
      return { ...old, saved: { ...d } };
    return {
      id: old?.id ?? nextId(),
      name: d.name,
      value: d.value,
      saved: { ...d },
      error: "",
    };
  });
  return [...fresh, ...rows.filter((r) => r.saved === null)];
}
