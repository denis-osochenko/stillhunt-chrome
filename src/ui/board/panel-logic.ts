/** board HLD §7, §8.3: the pure parts of the card panel. */
import type { TrackerSnapshot } from "../../service/snapshot";
import { fold } from "../../tracker/keys";
import { labelTone } from "./model";
import type { TrackerRow } from "../../tracker/types";

/** Field limits as in the popup (PRD §7.3); a user column takes up to 5000. */
export const LIMITS = {
  Company: 200,
  Title: 200,
  Link: 2000,
  Salary: 200,
  Notes: 5000,
  extra: 5000,
} as const;

export const NO_LONGER = "This job is no longer in the tracker.";
export const COMPANY_REQUIRED = "Company is required.";
export const FORMULA_NOTE = "Formula in the sheet";
export const CONFLICT_NOTE = "Changed in the sheet.";
/** `check` result for a Company/Title that makes the row a duplicate: the field shows the popup's notice. */
export const DUPLICATE = "\u0000duplicate";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** `2026-11-30` -> `30 Nov 2026`; anything else unchanged. */
export function dateText(d: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (m === null) return d;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** `Added 30 Nov 2026 · Updated 16 Dec 2026`; "" when neither date is set. */
export function datesLine(row: TrackerRow): string {
  return [
    row.addedOn ? `Added ${dateText(row.addedOn)}` : "",
    row.updatedOn ? `Updated ${dateText(row.updatedOn)}` : "",
  ]
    .filter((s) => s !== "")
    .join(" · ");
}

/** Whether a header's cell holds a formula in the sheet. */
export function isFormula(row: TrackerRow, header: string): boolean {
  return (row.formulas ?? []).some((h) => fold(h) === fold(header));
}

export const isHttp = (link: string): boolean => /^https?:\/\//i.test(link);

/** The status select's options, grouped by category (the popup's list). */
export function statusOptions(s: TrackerSnapshot, current: string) {
  const labels = s.schema?.labels ?? [];
  const cats = s.schema?.categories ?? [];
  const opts = labels.map((l) => ({
    value: l.label,
    label: l.label,
    tone: s.schema ? labelTone(s.schema, l.label) : null,
    group:
      cats.find((c) => fold(c.name) === fold(l.category))?.name ?? undefined,
  }));
  return current === ""
    ? [{ value: "", label: "No status", tone: null }, ...opts]
    : opts;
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

/** A press on the board's own background closes the panel; inside it, on a card, in the header or with a menu or dialog above it, it does not (PRD §7.3). */
export function pressCloses(
  target: EventTarget | null,
  panel: Element | undefined,
): boolean {
  if (!(target instanceof Element) || panel?.contains(target) === true)
    return false;
  if (target.closest("main.board") === null) return false;
  if (target.closest("[data-key]") !== null) return false;
  return !layerAbove();
}

/** A menu, a dialog or the open date filter is above the panel: Esc and outside presses are theirs. */
export function layerAbove(): boolean {
  return (
    document.querySelector(
      '[role="menu"], dialog[open], [aria-haspopup="dialog"][aria-expanded="true"]',
    ) !== null
  );
}
