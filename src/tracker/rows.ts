import { jobKey, rowKey } from "./keys";
import type { Cell } from "./parse";
import type { LocalDate, RowRef, StandardColumn, TrackerRow } from "./types";

/** Longest text each field of a job takes (PRD §7.3); a user column takes up to `extra`. */
export const FIELD_LIMITS = {
  company: 200,
  title: 200,
  link: 2000,
  salary: 200,
  notes: 5000,
  extra: 5000,
} as const;

export interface NewRow {
  company: string;
  title: string;
  link?: string;
  status?: string;
  addedOn?: LocalDate;
  updatedOn?: LocalDate;
  salary?: string;
  notes?: string;
}

/**
 * Finds a row by company + title, matching after normalization. The latest
 * `addedOn` wins; undated rows are oldest and equal dates keep the first
 * occurrence (add-page HLD §6).
 */
export function findRow<
  R extends Pick<TrackerRow, "company" | "title" | "addedOn">,
>(rows: R[], company: string, title: string): R | undefined {
  const key = rowKey(company, title);
  let best: R | undefined;
  for (const r of rows) {
    if (rowKey(r.company, r.title) !== key) continue;
    // YYYY-MM-DD sorts lexicographically, so "" (undated) is oldest.
    if (best === undefined || (r.addedOn ?? "") > (best.addedOn ?? ""))
      best = r;
  }
  return best;
}

export function resolveRow(
  rows: TrackerRow[],
  ref: RowRef,
):
  | { ok: true; row: TrackerRow }
  | { ok: false; code: "RowNotFound" | "AmbiguousRow" } {
  const matches = rows.filter((r) => r.ref.key === ref.key);
  const [first, second] = matches;
  if (first === undefined) {
    // Several rows of that job, and the ref is of none of them as they are now.
    const job = rows.filter((r) => jobKey(r.ref.key) === jobKey(ref.key));
    return { ok: false, code: job.length > 1 ? "AmbiguousRow" : "RowNotFound" };
  }
  if (second !== undefined) return { ok: false, code: "AmbiguousRow" };
  return { ok: true, row: first };
}

const FIELD_COLUMNS: [keyof NewRow, StandardColumn][] = [
  ["company", "Company"],
  ["title", "Title"],
  ["link", "Link"],
  ["status", "Status"],
  ["addedOn", "Added on"],
  ["updatedOn", "Updated on"],
  ["salary", "Salary"],
  ["notes", "Notes"],
];

export function rowToCells(
  fields: NewRow,
  columns: Partial<Record<StandardColumn, number>>,
  width: number,
): Cell[] {
  const cells: Cell[] = new Array<Cell>(width).fill("");
  for (const [field, col] of FIELD_COLUMNS) {
    const idx = columns[col];
    const v = fields[field];
    if (idx !== undefined && v !== undefined && idx < width) cells[idx] = v;
  }
  return cells;
}
