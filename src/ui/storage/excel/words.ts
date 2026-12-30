/** Every text of an Excel tracker (excel PRD §8). */
import { accessNeeded, OTHER_ROLE, statuses } from "../shared-words";
import type { Words } from "../types";

export const words: Words = {
  type: "Excel file",
  place: "file",
  openTracker: "Open file",
  openRow: "Open row in file ↗",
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
  viewOnly: "This file is view-only, so jobs can't be added.",
  signInToAdd: "Sign in to add jobs.",
  signedOut: "Signed out. Sign in to sync with your tracker.",
  accessNeeded,
};
