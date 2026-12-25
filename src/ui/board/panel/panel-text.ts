/** board HLD §7, §8.3: the fixed texts and limits of the card panel. */
import { FIELD_LIMITS } from "@/tracker/rows";
import { formatDay } from "@/tracker/dates";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { trackerWord } from "@/ui/shared/file-state";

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
/** The panel's grey notes in the words of the tracker's storage (PRD §8.2). */
export interface PanelNotes {
  formula: string;
  typed: string;
  conflict: string;
}

export function panelNotes(s: TrackerSnapshot | null): PanelNotes {
  if (trackerWord(s) === "file")
    return {
      formula:
        "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
      typed: "Number or date in the file",
      conflict: "Changed in the file.",
    };
  return {
    formula: "Formula in the sheet",
    typed: "Number or date in the sheet",
    conflict: "Changed in the sheet.",
  };
}
/** The panel's notice for a Company/Title that makes the row a duplicate (the add form has its own, `duplicateHint` in "@/ui/job-form/types"). */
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
