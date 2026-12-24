import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { SchemaError } from "@/tracker/parse";
import { XmlError } from "./xml";
import { XlsxError } from "./xlsx";
import { ZipError } from "./zip";

/**
 * The §7.2 file-problem reasons, each completing `Can't use "<name>": <reason>.`
 * One state covers every problem: the file is missing, moved, renamed, locked,
 * not writable, damaged or holds content we can't keep.
 */
export const REASON_MOVED = "it was moved, renamed or deleted";
export const REASON_LOCKED = "another program is using it";
export const REASON_NOWRITABLE = "it can't be changed";
export const REASON_UNREADABLE = "it isn't a readable Excel file";

/** The reason for content the file holds but we cannot keep right (§4.4, §7.2). */
export function unkeepableReason(what: string): string {
  return `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`;
}

/** A §7.2 problem error: the message is user-facing, the reason the plain PRD §7.2 wording the pages compose their notice from. */
function problemError(
  code: "SchemaInvalid" | "NotFound" | "ReadOnly",
  message: string,
  reason: string,
): TrackerError {
  return new TrackerError(
    code,
    message,
    undefined,
    undefined,
    undefined,
    reason,
  );
}

/** The §7.2 board/settings notice prefix; the UI appends the last-good-copy time. */
export function fileProblemMessage(name: string, reason: string): string {
  return `Can't use "${name}": ${reason}.`;
}

/**
 * A §4.4 refusal for content the file holds but we cannot keep right. The
 * backend throws it when a read or a move would damage references; load()
 * lets it through instead of treating a failed cosmetic write as one.
 */
export class UnkeepableError extends TrackerError {}

/** The §4.4 refusal for a file whose content we cannot keep right. */
export function unkeepableError(name: string, what: string): TrackerError {
  return new UnkeepableError(
    "SchemaInvalid",
    `"${name}" contains ${what}, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    undefined,
    undefined,
    undefined,
    unkeepableReason(what),
  );
}

/** The §4.4 refusal for a password-protected workbook. */
function passwordMessage(name: string): string {
  return `"${name}" has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`;
}

/** The §4.4 refusal for anything that is not a readable .xlsx. */
function unreadableMessage(name: string): string {
  return `"${name}" isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`;
}

/** The `name` of a DOMException or other tagged error, if it has one. */
function exceptionName(e: unknown): string | null {
  if (typeof e !== "object" || e === null) return null;
  const name = (e as { name?: unknown }).name;
  return typeof name === "string" ? name : null;
}

/**
 * Maps anything thrown while reading the tracker file to a TrackerError
 * (PRD §4.4 for a file being opened, §7.2 once the tracker is set up).
 */
export function readError(name: string, e: unknown): TrackerError {
  if (e instanceof TrackerError) return e;
  if (e instanceof ZipError) {
    return e.reason === "encrypted"
      ? problemError("SchemaInvalid", passwordMessage(name), REASON_UNREADABLE)
      : problemError(
          "SchemaInvalid",
          unreadableMessage(name),
          REASON_UNREADABLE,
        );
  }
  if (e instanceof XlsxError || e instanceof XmlError) {
    return problemError(
      "SchemaInvalid",
      unreadableMessage(name),
      REASON_UNREADABLE,
    );
  }
  if (e instanceof SchemaError) {
    return new TrackerError("SchemaInvalid", e.message);
  }
  const exception = exceptionName(e);
  if (exception === "NotAllowedError" || exception === "SecurityError") {
    return new TrackerError(
      "NoFileAccess",
      fileProblemMessage(name, "access to it was withdrawn"),
    );
  }
  if (exception === "NotFoundError") {
    return problemError(
      "NotFound",
      fileProblemMessage(name, REASON_MOVED),
      REASON_MOVED,
    );
  }
  return new TrackerError(
    "Unknown",
    e instanceof Error ? e.message : String(e),
  );
}

/** Maps anything thrown while writing the tracker file to a TrackerError (§7.2). */
export function writeError(name: string, e: unknown): TrackerError {
  if (e instanceof TrackerError) return e;
  const exception = exceptionName(e);
  if (exception === "NotAllowedError" || exception === "SecurityError") {
    return new TrackerError(
      "NoFileAccess",
      fileProblemMessage(name, "access to it was withdrawn"),
    );
  }
  if (exception === "NoModificationAllowedError") {
    return problemError(
      "ReadOnly",
      fileProblemMessage(name, REASON_LOCKED),
      REASON_LOCKED,
    );
  }
  if (exception === "NotFoundError") {
    return problemError(
      "NotFound",
      fileProblemMessage(name, REASON_MOVED),
      REASON_MOVED,
    );
  }
  return problemError(
    "ReadOnly",
    fileProblemMessage(name, REASON_NOWRITABLE),
    REASON_NOWRITABLE,
  );
}
