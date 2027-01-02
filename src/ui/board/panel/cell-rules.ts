/** board HLD §7, §8.3: what the panel may edit in a cell, pure. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fold, jobKey, renamedKey } from "@/tracker/keys";
import { canWrite } from "@/ui/shared/can-write";
import { toLocalDate } from "@/tracker/dates";
import type { LocalDate, TrackerRow } from "@/tracker/types";

/** Whether a header's cell holds a formula in the sheet. */
export function isFormula(row: TrackerRow, header: string): boolean {
  return (row.formulas ?? []).some((h) => fold(h) === fold(header));
}

/** Whether a user-column cell holds a number or a date in the sheet: shown as there, never written (board HLD §8.3). */
export function isTyped(row: TrackerRow, header: string): boolean {
  return (row.typed ?? []).some((h) => fold(h) === fold(header));
}

/** Company or Title set to `text` would make `row` a duplicate of another row (PRD §7.3). */
export function makesDuplicate(
  rows: TrackerRow[],
  row: TrackerRow,
  field: "company" | "title",
  text: string,
): boolean {
  const k =
    field === "company"
      ? renamedKey(row.ref.key, text, row.title)
      : renamedKey(row.ref.key, row.company, text);
  return k !== row.ref.key && rows.some((r) => jobKey(r.ref.key) === k);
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
    canWrite(s) &&
    s?.schema?.columns["Updated on"] !== undefined &&
    !isFormula(row, "Updated on")
  );
}
