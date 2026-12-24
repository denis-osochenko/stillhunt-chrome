/** The reasons a file cannot be used, in the words the pages show after "Can't use “<name>”:" (Excel PRD §7.2). */
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";

/** The file holds something a save could damage; `what` reads after "it contains". */
export const cannotKeep = (what: string): TrackerError =>
  new TrackerError(
    "FileUnsupported",
    `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`,
  );

export const unreadable = (): TrackerError =>
  new TrackerError("FileUnreadable", "it isn't a readable Excel file");

export const passwordProtected = (): TrackerError =>
  new TrackerError("FilePassword", "it has a password");
