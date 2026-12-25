// The texts that name the user's tracker, for a sheet and for a file (excel PRD §8.2).
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export const isFile = (s: TrackerSnapshot | null): boolean =>
  s?.backend === "excel-file";

const textsFor = (noun: "sheet" | "file", kind: string) => ({
  noun,
  tracker: `The ${kind} your jobs are kept in.`,
  addingJobs: `Saved in the Settings tab of your ${noun}, so every browser uses them.`,
  boardSettings: `Column order and when a job needs a nudge. Saved in your ${noun}.`,
  jobSites: `Saved in your ${noun}; Chrome asks for access in each browser.`,
  statuses: `Labels you give each job, grouped by category. A category's colour comes from the Categories tab in your ${noun} and tints its rows and status pills.`,
  reload: `Reload from ${noun}`,
  conflict: (company: string) =>
    `${company} changed in the ${noun}. Showing its current status.`,
  typedNote: `Number or date in the ${noun}`,
  conflictNote: `Changed in the ${noun}.`,
});

const SHEET = {
  ...textsFor("sheet", "Google Sheet"),
  formulaNote: "Formula in the sheet",
  duplicateRows:
    "Two rows share this company and title. Edit one of them in the sheet.",
};

const FILE: typeof SHEET = {
  ...textsFor("file", "Excel file"),
  formulaNote:
    "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
  duplicateRows:
    "Two rows share this company and title. Edit one of them here or in the file.",
};

export type Words = typeof SHEET;

export const words = (s: TrackerSnapshot | null): Words =>
  isFile(s) ? FILE : SHEET;

/** The hint under "Already in your tracker" for a file, which no page can open. */
export const FILE_DUPLICATE_HINT = {
  popup:
    "Change the company or title to add a different role. To update this one, find it on the board.",
  dialog:
    "Change the company or title to add a different role. To update this one, close this and open its card.",
};
