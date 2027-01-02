import { fold } from "./keys";
import type { LabelDef } from "./types";

const def = (label: string, category: string): LabelDef => ({
  label,
  category,
});

/** Seed rows of a new Statuses tab; the sheet is the source of truth after that. */
export const SEED_LABELS: readonly LabelDef[] = [
  def("Saved", "Saved"),
  def("Applied", "Applied"),
  def("Contacted by Recruiter", "Applied"),
  def("Recruiter screen", "In progress"),
  def("HR screening", "In progress"),
  def("Tech interview", "In progress"),
  def("Take-home", "In progress"),
  def("Final interview", "In progress"),
  def("References", "In progress"),
  def("Offer", "Offer"),
  def("Accepted", "Offer"),
  def("Rejected", "Closed"),
  def("Withdrawn", "Closed"),
  def("No response", "Closed"),
  def("Offer declined", "Closed"),
  def("Position closed", "Closed"),
];

export function findLabel(
  label: string,
  labels: readonly LabelDef[],
): LabelDef | undefined {
  const k = fold(label);
  return labels.find((l) => fold(l.label) === k);
}

/** Category name of a label; undefined for an unknown label or one without a category. */
export function categoryOf(
  label: string,
  labels: readonly LabelDef[],
): string | undefined {
  const c = findLabel(label, labels)?.category;
  return c === undefined || c === "" ? undefined : c;
}

/** The longest status the extension writes. */
export const LABEL_MAX = 100;

/** Characters nobody can see or type, except spaces: text copied from a PDF can hold them, and XML cannot. */
const UNSEEN = /[^\P{Cc}\s]|\p{Cs}|[\uFFFE\uFFFF]/gu;

export const hasUnseen = (label: string): boolean => label.search(UNSEEN) >= 0;

/** A typed status as it is stored: trimmed, runs of spaces become one, unseen characters are left out. */
export function cleanLabel(label: string): string {
  return label.replace(UNSEEN, "").trim().replace(/\s+/g, " ");
}

/** The sheet uses these between the statuses of a job's history, so a status holds none of them. */
export const SEPARATORS = /[,;\n\r]/;

export function validateLabel(label: string): string | null {
  if (fold(label) === "") return "Label cannot be empty.";
  if (SEPARATORS.test(label))
    return "Label cannot contain a comma, semicolon or line break.";
  return null;
}
