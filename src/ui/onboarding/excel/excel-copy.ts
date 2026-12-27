/** What set-up says about a file it cannot use (Excel storage PRD §4.4, §7.2). */
import { PRODUCT_NAME } from "@/config";
import { isFileError, type TrackerErrorCode } from "@/errors";
import { describeError, type ErrorCopy } from "@/ui/shared/error-text";

export const NEEDS_CHANGE = `${PRODUCT_NAME} needs to change this file to keep your tracker.`;

export function fileCopy(e: unknown, name: string): ErrorCopy {
  const { code, message = "" } = (e ?? {}) as {
    code?: TrackerErrorCode;
    message?: string;
  };
  if (!isFileError(code)) return describeError(e);
  if (code === "FileAccess") return { message: NEEDS_CHANGE };
  if (code === "FilePassword")
    return {
      message: `“${name}” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    };
  if (code === "FileUnreadable")
    return {
      message: `“${name}” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    };
  if (code === "FileUnsupported")
    return {
      message: `“${name}” ${message.replace(/^it /, "")}. Pick another file, or create a new tracker.`,
    };
  return { message: `Can't use “${name}”: ${message}.` };
}
