import { PRODUCT_NAME } from "@/config";
import type { CellValues } from "@/tracker/types";

/** What a web page (content script) is told when the real error is not ours to show. */
export const GENERIC_ERROR_MESSAGE = "Request failed";

export const TRACKER_ERROR_CODES = [
  "AuthExpired",
  /** The user closed or declined the interactive Google sign-in; not a failure. */
  "SignInCancelled",
  "Offline",
  /** HTTP 403 that is not a rate limit or an expired token. */
  "Forbidden",
  /** HTTP 429 or quota exhaustion; retry later. */
  "RateLimited",
  /** The browser blocked the sign-in or picker popup. */
  "PopupBlocked",
  /** The Picker page could not be loaded or did not answer. */
  "PickerUnavailable",
  /** An RPC request that failed the sender, caller or parameter checks. */
  "BadRequest",
  "Conflict",
  "RowNotFound",
  "AmbiguousRow",
  "SchemaInvalid",
  "Duplicate",
  /** The target cell holds a formula in the sheet (board HLD §8.3); never retried. */
  "FormulaCell",
  /** The target cell holds a number, date or boolean in the sheet (board HLD §8.3); never retried. */
  "TypedCell",
  "NotConfigured",
  "NotFound",
  /** The spreadsheet is view-only for this account (add-page HLD §7); never retried. */
  "ReadOnly",
  "PendingWrites",
  /** Chrome withdrew access to the tracker's file (excel HLD §7). */
  "FileAccess",
  /** This browser holds no handle for the tracker's file. */
  "FileNotHere",
  /** Any other failure reading or writing the file; comes with `file` (excel HLD §8). */
  "FileProblem",
  "Unknown",
] as const;

export type TrackerErrorCode = (typeof TRACKER_ERROR_CODES)[number];

export const FILE_REASONS = [
  "missing",
  "busy",
  "not-writable",
  "not-readable",
  "password",
  "unsupported",
  "not-a-tracker",
] as const;
export type FileReason = (typeof FILE_REASONS)[number];
export interface FileFault {
  reason: FileReason;
  /** `unsupported` only: what the file holds that can't be kept. */
  what?: string;
}

const REASON_TEXT: Record<FileReason, (what: string) => string> = {
  missing: () => "it was moved, renamed or deleted",
  busy: () => "another program is using it",
  "not-writable": () => "it can't be changed",
  "not-readable": () => "it isn't a readable Excel file",
  password: () => "it isn't a readable Excel file",
  unsupported: (what) =>
    `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`,
  "not-a-tracker": () => "it has no Company and Title columns",
};

/** The words after "contains" for what the workbook engine does not know. */
export const unknownContent = (what: string): string =>
  `content ${PRODUCT_NAME} doesn't know (${what})`;

export const fileReasonText = (f: FileFault): string =>
  REASON_TEXT[f.reason](f.what ?? "content");

const FILE_CODES: ReadonlySet<string> = new Set([
  "FileAccess",
  "FileNotHere",
  "FileProblem",
]);
export const isFileError = (code: string | undefined): boolean =>
  code !== undefined && FILE_CODES.has(code);

/** Serializable form of a TrackerError (crosses RPC and storage). */
export interface TrackerErrorInfo {
  code: TrackerErrorCode;
  message: string;
  current?: CellValues;
  file?: FileFault;
}

export const RETRYABLE: ReadonlySet<TrackerErrorCode> =
  new Set<TrackerErrorCode>(["Offline", "RateLimited", "AuthExpired"]);

export class TrackerError extends Error {
  readonly code: TrackerErrorCode;
  declare readonly current?: CellValues;
  /** HTTP status of the rejected request, when the error came from one. */
  declare readonly status?: number;
  /** True when it was raised before any request was sent (no token, offline); the queue does not count such a try. */
  declare readonly unsent?: boolean;
  /** Set on a FileProblem. */
  declare readonly file?: FileFault;

  constructor(
    code: TrackerErrorCode,
    message?: string,
    current?: CellValues,
    status?: number,
    unsent?: boolean,
  ) {
    super(message ?? code);
    this.name = "TrackerError";
    this.code = code;
    if (current !== undefined) this.current = current;
    if (status !== undefined) this.status = status;
    if (unsent) this.unsent = true;
  }
}

/** A FileProblem. With the file's name the message is the sentence pages show; without it, the reason alone. */
export function fileProblem(fault: FileFault, name?: string): TrackerError {
  const reason = fileReasonText(fault);
  const e = new TrackerError(
    "FileProblem",
    name === undefined ? reason : `Can't use “${name}”: ${reason}`,
  );
  return Object.assign(e, { file: { ...fault } });
}

const readFault = (v: unknown): FileFault | undefined => {
  if (typeof v !== "object" || v === null) return undefined;
  const { reason, what } = v as { reason?: unknown; what?: unknown };
  if (!(FILE_REASONS as readonly unknown[]).includes(reason)) return undefined;
  const fault: FileFault = { reason: reason as FileReason };
  if (typeof what === "string") fault.what = what;
  return fault;
};

/** A TrackerError raised before any request was sent. */
export function unsentError(
  code: TrackerErrorCode,
  message?: string,
): TrackerError {
  return new TrackerError(code, message, undefined, undefined, true);
}

/** True for an error raised before any request was sent (survives only in-process, not RPC or storage). */
export function isUnsent(e: unknown): boolean {
  return (
    typeof e === "object" && e !== null && (e as TrackerError).unsent === true
  );
}

const CODES: ReadonlySet<string> = new Set(TRACKER_ERROR_CODES);

export function isTrackerErrorCode(v: unknown): v is TrackerErrorCode {
  return typeof v === "string" && CODES.has(v);
}

export function toErrorInfo(e: unknown): TrackerErrorInfo {
  if (typeof e === "object" && e !== null) {
    const o = e as {
      code?: unknown;
      message?: unknown;
      current?: unknown;
      file?: unknown;
    };
    const message = typeof o.message === "string" ? o.message : String(e);
    const code = isTrackerErrorCode(o.code) ? o.code : "Unknown";
    const info: TrackerErrorInfo = { code, message };
    if (
      code !== "Unknown" &&
      typeof o.current === "object" &&
      o.current !== null
    ) {
      info.current = { ...(o.current as CellValues) };
    }
    const fault = code === "FileProblem" ? readFault(o.file) : undefined;
    if (fault) info.file = fault;
    return info;
  }
  return { code: "Unknown", message: String(e) };
}
