/** The errors of a tracker file, with the finished sentences of PRD §7 (excel LLD §9.3). */
import { PRODUCT_NAME } from "@/config";
import { TrackerError, unsentError, type FileReason } from "@/errors";

const REASONS: Record<Exclude<FileReason, "unsupported">, string> = {
  missing: "it was moved, renamed or deleted",
  locked: "another program is using it",
  notWritable: "it can't be changed",
  unreadable: "it isn't a readable Excel file",
  password: "it has a password",
  notTracker: "it has no Company and Title columns",
};

export function fileProblem(
  name: string,
  reason: FileReason,
  what?: string,
): TrackerError {
  const why =
    reason === "unsupported"
      ? `it contains ${what ?? "something"}, which ${PRODUCT_NAME} can't keep safely`
      : REASONS[reason];
  return new TrackerError(
    "FileProblem",
    `Can't use “${name}”: ${why}.`,
    undefined,
    undefined,
    true,
    what === undefined ? { reason } : { reason, what },
  );
}

/** Chrome withdrew the access. */
export function noAccess(name: string): TrackerError {
  return unsentError(
    "FileAccess",
    `Allow access to “${name}” to see the latest copy and make changes.`,
  );
}

/** This browser has never opened the file. */
export function notHere(name: string): TrackerError {
  return unsentError(
    "FileNotHere",
    `Your tracker is the Excel file “${name}”. Open it on this computer.`,
  );
}
