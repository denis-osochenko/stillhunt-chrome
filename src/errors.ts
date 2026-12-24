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
  /** Access to the tracker file was withdrawn (PRD §7.1); the UI asks for it in a click. */
  "NoFileAccess",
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
  "Unknown",
] as const;

export type TrackerErrorCode = (typeof TRACKER_ERROR_CODES)[number];

/** Serializable form of a TrackerError (crosses RPC and storage). */
export interface TrackerErrorInfo {
  code: TrackerErrorCode;
  message: string;
  current?: CellValues;
  /** The plain §7.2 reason of a file problem (PRD §7.2); the page composes the notice from it. */
  reason?: string;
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
  /** The plain §7.2 reason of a file problem (PRD §7.2). */
  declare readonly reason?: string;

  constructor(
    code: TrackerErrorCode,
    message?: string,
    current?: CellValues,
    status?: number,
    unsent?: boolean,
    reason?: string,
  ) {
    super(message ?? code);
    this.name = "TrackerError";
    this.code = code;
    if (current !== undefined) this.current = current;
    if (status !== undefined) this.status = status;
    if (unsent) this.unsent = true;
    if (reason !== undefined) this.reason = reason;
  }
}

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
      reason?: unknown;
    };
    const message = typeof o.message === "string" ? o.message : String(e);
    const code = isTrackerErrorCode(o.code) ? o.code : "Unknown";
    const info: TrackerErrorInfo = { code, message };
    if (typeof o.reason === "string" && o.reason !== "") info.reason = o.reason;
    if (
      code !== "Unknown" &&
      typeof o.current === "object" &&
      o.current !== null
    ) {
      info.current = { ...(o.current as CellValues) };
    }
    return info;
  }
  return { code: "Unknown", message: String(e) };
}
