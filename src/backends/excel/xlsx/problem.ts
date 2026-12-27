import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";

/** The reasons as clauses: every surface puts them in its own sentence (Excel storage PRD §7.2). */
const REASONS = {
  FileAccess: "Chrome needs your permission to use it",
  FileElsewhere: "it was not opened on this computer yet",
  FileMissing: "it was moved, renamed or deleted",
  FileBusy: "another program is using it",
  FileNotWritable: "it can't be changed",
  FileUnreadable: "it isn't a readable Excel file",
  FilePassword: "it is protected with a password",
} as const;

export const fileError = (code: keyof typeof REASONS): TrackerError =>
  new TrackerError(code, REASONS[code]);

/** The file is damaged, or no `.xlsx` at all. */
export const unreadable = (): TrackerError => fileError("FileUnreadable");

/** The file holds `what` (a noun phrase), which moving rows would break (Excel storage HLD §2 E3). */
export const unsupported = (what: string): TrackerError =>
  new TrackerError(
    "FileUnsupported",
    `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`,
  );
