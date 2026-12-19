/** board HLD §7, §8.3: the pure parts of the card panel. */
import type { TrackerSnapshot } from "../../service/snapshot";
import { fold, rowKey } from "../../tracker/keys";
import { FIELD_LIMITS } from "../../tracker/rows";
import { labelCategory } from "../../tracker/tone";
import { labelTone } from "./model";
import { formatDay, toLocalDate } from "../../tracker/dates";
import type { LocalDate, TrackerRow } from "../../tracker/types";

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
/** The panel's notice for a Company/Title that makes the row a duplicate (the add form has its own, `DUPLICATE_HINT`). */
export const PANEL_DUPLICATE_HINT =
  "Another job already has this company and title.";

/** `2026-11-30` -> `30 Nov 2026`; anything else unchanged. */
export function dateText(d: string): string {
  return formatDay(d, { year: true });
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
    field === "company" ? rowKey(text, row.title) : rowKey(row.company, text);
  return rows.some((r) => r.ref.key === k && r.ref.key !== row.ref.key);
}

export const isHttp = (link: string): boolean => /^https?:\/\/\S+$/i.test(link);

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

/** A layer that closes on Esc claims the key; the panel yields to a claimed one (board HLD §7). */
export function claimEscape(e: KeyboardEvent): void {
  e.preventDefault();
}

export function escapeClaimed(e: KeyboardEvent): boolean {
  return e.defaultPrevented;
}

/** Guard for pointer presses outside the panel: with a menu, a dialog or the open date filter above it, the press is theirs (Esc uses claimEscape instead). */
export function layerAbove(): boolean {
  return (
    document.querySelector(
      '[role="menu"], dialog[open], [aria-haspopup="dialog"][aria-expanded="true"]',
    ) !== null
  );
}

const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Tab and Shift+Tab wrap inside the panel (board HLD §7). */
export function trapTab(e: KeyboardEvent, root: HTMLElement): void {
  if (e.key !== "Tab") return;
  const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return;
  const at = document.activeElement;
  if (e.shiftKey && (at === first || at === root)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && at === last) {
    e.preventDefault();
    first.focus();
  }
}

/** The board's card element of a row key. */
export const cardEl = (k: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>("[data-key]")].find(
    (e) => e.dataset.key === k,
  );
