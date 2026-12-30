/** Every text that speaks about the tracker's storage, per type (excel PRD §8): a missing one is a type error. */
import type { BackendType } from "@/backends/types";

export interface Words {
  /** The storage type beside the tracker's name. */
  type: string;
  trackerDescription: string;
  statusesDescription: string;
  addingJobsDescription: string;
  jobSitesDescription: string;
  boardDescription: string;
  /** Beside a site switch whose choice cannot be saved. */
  siteNotSaved: string;
  /** Who can read what is kept under My details. */
  detailsNote: string;
  /** Set-up: takes a file that is no tracker yet. */
  useThis: string;
  refreshTip: string;
  unreachable: string;
  movedConflict: (company: string) => string;
  duplicateCard: string;
  /** "Already in your tracker", in the popup and in the board's dialog. */
  duplicateInPopup: string;
  duplicateOnBoard: string;
  formulaNote: string;
  typedNote: string;
  conflictNote: string;
}

const statuses = (place: string): string =>
  `Labels you give each job, grouped by category. A category's colour comes from the Categories tab in your ${place} and tints its rows and status pills.`;
const OTHER_ROLE = "Change the company or title to add a different role.";
const EDIT_ROW = `${OTHER_ROLE} To update this one, edit its row in the sheet.`;

const WORDS: Record<BackendType, Words> = {
  "google-sheets": {
    type: "Google Sheets",
    trackerDescription: "The Google Sheet your jobs are kept in.",
    statusesDescription: statuses("sheet"),
    addingJobsDescription:
      "Saved in the Settings tab of your sheet, so every browser uses them.",
    jobSitesDescription:
      "Saved in your sheet; Chrome asks for access in each browser.",
    boardDescription:
      "Column order and when a job needs a nudge. Saved in your sheet.",
    siteNotSaved:
      "View-only spreadsheet: your choice applies to this browser only.",
    detailsNote:
      "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them.",
    useThis: "Use this spreadsheet",
    refreshTip: "Reload from sheet",
    unreachable: "Couldn't reach your sheet.",
    movedConflict: (company) =>
      `${company} changed in the sheet. Showing its current status.`,
    duplicateCard:
      "Two rows share this company and title. Edit one of them in the sheet.",
    duplicateInPopup: EDIT_ROW,
    duplicateOnBoard: EDIT_ROW,
    formulaNote: "Formula in the sheet",
    typedNote: "Number or date in the sheet",
    conflictNote: "Changed in the sheet.",
  },
  excel: {
    type: "Excel file",
    trackerDescription: "The Excel file your jobs are kept in.",
    statusesDescription: statuses("file"),
    addingJobsDescription:
      "Saved in the Settings tab of your file, so every browser uses them.",
    jobSitesDescription:
      "Saved in your file; Chrome asks for access in each browser.",
    boardDescription:
      "Column order and when a job needs a nudge. Saved in your file.",
    siteNotSaved:
      "Your file can't be changed now: your choice applies to this browser only.",
    detailsNote:
      "Kept in the My details tab of your file, so anyone who can open the file can read them.",
    useThis: "Use this file",
    refreshTip: "Reload from file",
    unreachable: "Couldn't reach your file.",
    movedConflict: (company) =>
      `${company} changed in the file. Showing its current status.`,
    duplicateCard:
      "Two rows share this company and title. Edit one of them here or in the file.",
    duplicateInPopup: `${OTHER_ROLE} To update this one, find it on the board.`,
    duplicateOnBoard: `${OTHER_ROLE} To update this one, close this and open its card.`,
    formulaNote:
      "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
    typedNote: "Number or date in the file",
    conflictNote: "Changed in the file.",
  },
};

/** The texts for a tracker; without one, those of Google Sheets. */
export const wordsFor = (backend: BackendType | null | undefined): Words =>
  WORDS[backend ?? "google-sheets"];
