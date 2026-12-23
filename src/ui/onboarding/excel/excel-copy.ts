/**
 * What the set-up says about an Excel file it cannot use (excel PRD §4.4 table,
 * §7.2 reasons). Every other failure falls back to the shared generic copy.
 */
import { PRODUCT_NAME } from "@/config";
import type { TrackerErrorCode } from "@/errors";
import { describeError } from "@/ui/shared/error-text";

export interface FileProblem {
  message: string;
  /** Chrome refused the permission: the buttons are Try again and Pick another (excel PRD §4.4). */
  access: boolean;
}

/** The reasons of excel PRD §7.2, after "Can't use “<name>”: ". */
const REASONS: Partial<Record<TrackerErrorCode, string>> = {
  FileMissing: "it was moved, renamed or deleted",
  FileInUse: "another program is using it",
  FileNotWritable: "it can't be changed",
};

const codeOf = (e: unknown): string | undefined =>
  (e as { code?: unknown } | null)?.code as string | undefined;

const messageOf = (e: unknown): string => {
  const m = (e as { message?: unknown } | null)?.message;
  return typeof m === "string" ? m : "";
};

/** The problem a failed open or create shows; `name` is the file's name, shown in curly quotes. */
export function fileProblem(e: unknown, name: string): FileProblem {
  const code = codeOf(e);
  const quoted = `“${name}”`;
  if (code === "FileAccess")
    return {
      access: true,
      message: `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    };
  if (code === "FileEncrypted")
    return {
      access: false,
      message: `${quoted} has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    };
  if (code === "FileNotExcel")
    return {
      access: false,
      message: `${quoted} isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    };
  if (code === "FileUnsupported") {
    const what = messageOf(e) || "something";
    return {
      access: false,
      message: `${quoted} contains ${what}, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    };
  }
  const reason =
    code === undefined ? undefined : REASONS[code as TrackerErrorCode];
  if (reason !== undefined)
    return { access: false, message: `Can't use ${quoted}: ${reason}.` };
  return { access: false, message: describeError(e).message };
}
