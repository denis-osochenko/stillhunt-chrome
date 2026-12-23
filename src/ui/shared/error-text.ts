import { PRODUCT_NAME } from "@/config";
import type { TrackerErrorCode } from "@/errors";

export interface ErrorCopy {
  message: string;
  detail?: string;
}

const GENERIC_MESSAGE = "Something went wrong. Try again.";

/** User-facing copy for codes that must never surface their raw message. */
const CODE_COPY: Partial<Record<TrackerErrorCode, string>> = {
  Offline: "Can't reach Google right now. Check your connection and try again.",
  RateLimited:
    "Google is limiting requests right now. Wait a minute and try again.",
  AuthExpired: "Your Google sign-in has expired. Sign in again.",
  Forbidden:
    "Google refused access to this spreadsheet. Pick it again, or check that you can edit it.",
  NotFound: "The spreadsheet no longer exists or was moved to the bin.",
  PopupBlocked:
    "Your browser blocked the picker window. Allow pop-ups for this page and try again.",
  PickerUnavailable:
    "The file picker didn't load. Check your connection and try again.",
  NotConfigured: "No tracker is connected yet.",
  FileAccess: `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
};

/** Excel file codes whose copy is "Can't use the file: <reason>." (excel PRD §7.2). */
const FILE_PROBLEM_CODES: ReadonlySet<string> = new Set([
  "FileEncrypted",
  "FileNotExcel",
  "FileUnsupported",
  "FileMissing",
  "FileInUse",
  "FileNotWritable",
]);

/**
 * The reason after “Can't use “<name>”: ” (excel PRD §7.2), in plain words.
 * `message` is the error's own text: for FileUnsupported it names what the file holds.
 */
export function fileReason(code: string, message = ""): string {
  if (code === "FileUnsupported")
    return message === ""
      ? `it contains something ${PRODUCT_NAME} can't keep safely`
      : `it contains ${message}, which ${PRODUCT_NAME} can't keep safely`;
  switch (code) {
    case "FileMissing":
      return "it was moved, renamed or deleted";
    case "FileInUse":
      return "another program is using it";
    case "FileNotWritable":
      return "it can't be changed";
    case "FileNotExcel":
      return "it isn't a readable Excel file";
    case "FileEncrypted":
      return `it has a password, so ${PRODUCT_NAME} can't read it`;
    default:
      return "it could not be read";
  }
}

/** Reads `code`/`message` defensively; `e` may be any value. */
function readCode(e: unknown): string | undefined {
  if (typeof e !== "object" || e === null) return undefined;
  const code = (e as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function readMessage(e: unknown): string | undefined {
  if (typeof e === "string") return e === "" ? undefined : e;
  if (typeof e !== "object" || e === null) return undefined;
  const message = (e as { message?: unknown }).message;
  return typeof message === "string" && message !== "" ? message : undefined;
}

export function describeError(e: unknown): ErrorCopy {
  const code = readCode(e);
  const own =
    code !== undefined ? CODE_COPY[code as TrackerErrorCode] : undefined;
  if (own !== undefined) return { message: own };
  if (code !== undefined && FILE_PROBLEM_CODES.has(code))
    return {
      message: `Can't use the file: ${fileReason(code, readMessage(e) ?? "")}.`,
    };

  const message = readMessage(e);
  if (
    code !== undefined &&
    PASS_THROUGH_CODES.has(code) &&
    message !== undefined
  ) {
    return { message };
  }

  return message === undefined
    ? { message: GENERIC_MESSAGE }
    : { message: GENERIC_MESSAGE, detail: message };
}

/** Codes whose own message is shown as-is; everything else falls back to generic copy. */
const PASS_THROUGH_CODES: ReadonlySet<string> = new Set([
  "PendingWrites",
  "SchemaInvalid",
  "Conflict",
  "Duplicate",
  "RowNotFound",
  "AmbiguousRow",
  "SignInCancelled",
  "ReadOnly",
  "FormulaCell",
  "TypedCell",
]);
