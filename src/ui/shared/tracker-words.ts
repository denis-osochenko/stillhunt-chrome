/** The texts that differ between a sheet and a file, and the file notices (excel PRD §7, §8.2). */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { describeError } from "./error-text";

const SHEET = {
  refresh: "Reload from sheet",
  conflict: (company: string): string =>
    `${company} changed in the sheet. Showing its current status.`,
  duplicateCard:
    "Two rows share this company and title. Edit one of them in the sheet.",
  formulaNote: "Formula in the sheet",
  typedNote: "Number or date in the sheet",
  changedNote: "Changed in the sheet.",
  trackerSection: "The Google Sheet your jobs are kept in.",
  addingSection:
    "Saved in the Settings tab of your sheet, so every browser uses them.",
  boardSection:
    "Column order and when a job needs a nudge. Saved in your sheet.",
  sitesSection: "Saved in your sheet; Chrome asks for access in each browser.",
  statusesSection:
    "Labels you give each job, grouped by category. A category's colour comes from the Categories tab in your sheet and tints its rows and status pills.",
};

export type TrackerWords = typeof SHEET;

/** Svelte context: how a view hands the words down to its fields. */
export const WORDS_KEY = Symbol("words");

const FILE: TrackerWords = {
  refresh: "Reload from file",
  conflict: (company) =>
    `${company} changed in the file. Showing its current status.`,
  duplicateCard:
    "Two rows share this company and title. Edit one of them here or in the file.",
  formulaNote:
    "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
  typedNote: "Number or date in the file",
  changedNote: "Changed in the file.",
  trackerSection: "The Excel file your jobs are kept in.",
  addingSection:
    "Saved in the Settings tab of your file, so every browser uses them.",
  boardSection:
    "Column order and when a job needs a nudge. Saved in your file.",
  sitesSection: "Saved in your file; Chrome asks for access in each browser.",
  statusesSection:
    "Labels you give each job, grouped by category. A category's colour comes from the Categories tab in your file and tints its rows and status pills.",
};

export function wordsFor(s: TrackerSnapshot | null): TrackerWords {
  return s?.backend === "excel" ? FILE : SHEET;
}

/** The add dialog's duplicate hint for a file (PRD §8.1 row 7). */
export const BOARD_DUPLICATE_HINT =
  "Change the company or title to add a different role. To update this one, close this and open its card.";

/** The popup's duplicate hint for a file (PRD §8.1 row 5). */
export const POPUP_DUPLICATE_HINT =
  "Change the company or title to add a different role. To update this one, find it on the board.";

/** Shown while Chrome may be asking for access (PRD §7.1). */
export const ALLOW_ADVICE =
  "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.";

const pad = (n: number): string => String(n).padStart(2, "0");

/** The local time of a load; "" before the first one. */
export function clock(ms: number | null): string {
  if (ms === null) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface FileNotice {
  kind: "fileAccess" | "fileProblem";
  text: string;
  action: "Allow" | "Set up again";
}

/** The notice of an Excel tracker that cannot be used; null otherwise. */
export function fileNotice(s: TrackerSnapshot | null): FileNotice | null {
  if (s?.backend !== "excel" || s.error === undefined) return null;
  const { message } = describeError(s.error);
  if (s.error.code === "FileAccess")
    return { kind: "fileAccess", text: message, action: "Allow" };
  const at = clock(s.loadedAt);
  return {
    kind: "fileProblem",
    text: at === "" ? message : `${message} Showing the copy from ${at}.`,
    action: "Set up again",
  };
}
