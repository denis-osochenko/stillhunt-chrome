import { isFileError, type TrackerErrorCode } from "@/errors";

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
  FileAccess: "Chrome needs your permission to open the file.",
  FileNotHere: "This file has not been opened in this browser yet.",
};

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

  const message = readMessage(e);
  if (
    code !== undefined &&
    PASS_THROUGH_CODES.has(code) &&
    message !== undefined
  ) {
    return { message };
  }
  // excel HLD §5.1: the file reason in plain words, as a sentence.
  if (code !== undefined && isFileError(code) && message !== undefined) {
    return {
      message: `${message.charAt(0).toUpperCase()}${message.slice(1)}.`,
    };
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
