/** board HLD §7, §8.3: the fixed texts and limits of the card panel. */
import { FIELD_LIMITS } from "@/tracker/rows";
import { formatDay } from "@/tracker/dates";

/** Field limits as in the popup (PRD §7.3); a user column takes up to 5000. */
export const LIMITS = {
  Company: FIELD_LIMITS.company,
  Title: FIELD_LIMITS.title,
  Link: FIELD_LIMITS.link,
  Salary: FIELD_LIMITS.salary,
  Notes: FIELD_LIMITS.notes,
  extra: FIELD_LIMITS.extra,
} as const;

export const NO_LONGER = "This job is no longer in the tracker.";
export const COMPANY_REQUIRED = "Company is required.";
export const FORMULA_NOTE = "Formula in the sheet";
export const TYPED_NOTE = "Number or date in the sheet";
export const CONFLICT_NOTE = "Changed in the sheet.";
/** The notes under a field, about the sheet or the Excel file (Excel storage PRD §5, §8.2). */
export const fieldNotes = (file: boolean) =>
  file
    ? {
        formula:
          "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
        typed: "Number or date in the file",
        conflict: "Changed in the file.",
      }
    : { formula: FORMULA_NOTE, typed: TYPED_NOTE, conflict: CONFLICT_NOTE };
/** The panel's notice for a Company/Title that makes the row a duplicate (the add form has its own, `DUPLICATE_HINT`). */
export const PANEL_DUPLICATE_HINT =
  "Another job already has this company and title.";

/** `2026-11-30` -> `30 Nov 2026`; anything else unchanged. */
export function dateText(d: string): string {
  return formatDay(d, { year: true });
}

/** The footer's save state (PRD §7.3). */
export function footerText(
  failure: string | null,
  saving: boolean,
  pending: "saving" | "waiting" | null,
): string {
  if (failure !== null) return failure;
  if (saving || pending === "saving") return "Saving…";
  return pending === "waiting" ? "Waiting to save" : "Saved";
}
