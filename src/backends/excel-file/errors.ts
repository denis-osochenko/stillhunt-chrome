import { PRODUCT_NAME } from "@/config";
import { TrackerError, type FileErrorCode } from "@/errors";

/** The reason each file error says in plain words (excel HLD §5.1); the UI adds the file name. */
export const FILE_REASONS: Record<
  Exclude<FileErrorCode, "FileUnsupported">,
  string
> = {
  FileAccess: "access is needed",
  FileNotHere: "the file has not been opened in this browser",
  FileMissing: "it was moved, renamed or deleted",
  FileLocked: "another program is using it",
  FileReadOnly: "it can't be changed",
  FileUnreadable: "it isn't a readable Excel file",
  FileProtected: "it has a password",
};

export function fileError(
  code: Exclude<FileErrorCode, "FileUnsupported">,
): TrackerError {
  return new TrackerError(code, FILE_REASONS[code]);
}

/** excel HLD §4.1: a workbook feature that a save would lose or change. */
export function unsupported(what: string): TrackerError {
  return new TrackerError(
    "FileUnsupported",
    `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`,
  );
}
