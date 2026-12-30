/** Every text of a Google Sheets tracker. */
import { accessNeeded, OTHER_ROLE, statuses } from "../shared-words";
import type { Words } from "../types";

const EDIT_ROW = `${OTHER_ROLE} To update this one, edit its row in the sheet.`;

export const words: Words = {
  type: "Google Sheets",
  place: "sheet",
  openTracker: "Open sheet",
  openRow: "Open row in sheet ↗",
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
  viewOnly: "This spreadsheet is view-only, so jobs can't be added.",
  signInToAdd: "Sign in to Google to add jobs.",
  signedOut: "Signed out of Google. Sign in to sync with your tracker.",
  accessNeeded,
};
