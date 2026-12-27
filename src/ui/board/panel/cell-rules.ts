/** board HLD §7, §8.3: what the panel may edit in a cell, pure. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fold, rowKey } from "@/tracker/keys";
import { labelCategory } from "@/tracker/tone";
import { labelTone } from "../model";
import { toLocalDate } from "@/tracker/dates";
import { jobName } from "@/tracker/twins";
import type { LocalDate, TrackerRow } from "@/tracker/types";

/** Whether a header's cell holds a formula in the sheet. */
export function isFormula(row: TrackerRow, header: string): boolean {
  return (row.formulas ?? []).some((h) => fold(h) === fold(header));
}

/** Whether a user-column cell holds a number or a date in the sheet: shown as there, never written (board HLD §8.3). */
export function isTyped(row: TrackerRow, header: string): boolean {
  return (row.typed ?? []).some((h) => fold(h) === fold(header));
}

/** Company or Title set to `text` would make `row` a duplicate of another row (PRD §7.3). One that is a duplicate already may keep its name. */
export function makesDuplicate(
  rows: TrackerRow[],
  row: TrackerRow,
  field: "company" | "title",
  text: string,
): boolean {
  const k =
    field === "company" ? rowKey(text, row.title) : rowKey(row.company, text);
  return (
    k !== jobName(row.ref.key) && rows.some((r) => jobName(r.ref.key) === k)
  );
}

/**
 * The status select's options, grouped by category (the popup's list). Unknown and
 * uncategorised labels go under "In progress" (initial §5.4); a current label the
 * Labels tab does not list is offered too, so the field shows it.
 */
export function statusOptions(s: TrackerSnapshot, current: string) {
  const labels = s.schema?.labels ?? [];
  const cats = s.schema?.categories ?? [];
  const names = labels.map((l) => l.label);
  if (current !== "" && !names.some((n) => fold(n) === fold(current)))
    names.push(current);
  const opts = names.map((l) => ({
    value: l,
    label: l,
    tone: s.schema ? labelTone(s.schema, l) : null,
    group: labelCategory(labels, cats, l)?.name,
  }));
  return current === ""
    ? [{ value: "", label: "No status", tone: null }, ...opts]
    : opts;
}

/** The earliest Updated on the panel's date picker offers. */
export const MIN_UPDATED: LocalDate = "2000-01-01";

/** A date from the picker, or null when it is empty, not a date, before MIN_UPDATED or after today. */
export function pickedDate(value: string, today: LocalDate): LocalDate | null {
  const d = toLocalDate(value);
  return d !== undefined && d >= MIN_UPDATED && d <= today ? d : null;
}

/** Updated on can be set by hand: an editable tracker with that column, not a formula there (PRD §7.3). */
export function canSetUpdated(
  s: TrackerSnapshot | null,
  row: TrackerRow,
): boolean {
  return (
    s !== null &&
    !s.readOnly &&
    s.schema?.columns["Updated on"] !== undefined &&
    !isFormula(row, "Updated on")
  );
}
