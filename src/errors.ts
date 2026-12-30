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
  /** Chrome withdrew the access to the tracker file; one click brings it back (excel HLD §5.3). */
  "FileAccess",
  /** The tracker file cannot be read or written; `file` has the reason (excel HLD §5.3). */
  "FileProblem",
  /** The tracker is a file this browser has never opened (excel HLD §5.3). */
  "FileNotHere",
  "Unknown",
] as const;

export type TrackerErrorCode = (typeof TRACKER_ERROR_CODES)[number];

/** Why the tracker file cannot be used (excel LLD §9.3). */
export type FileReason =
  | "missing"
  | "locked"
  | "notWritable"
  | "unreadable"
  | "password"
  | "unsupported"
  | "notTracker";

export interface FileProblemInfo {
  reason: FileReason;
  /** `unsupported` only: completes "it contains …". */
  what?: string;
}

/** What makes a storage usable again: it comes back by itself, or one thing the user does. */
export type WayOut = "wait" | "signIn" | "allow" | "openHere" | "setUpAgain";

/** Every storage maps its failures to these codes; null: the change is refused, trying again does not help. */
const WAYS_OUT: Record<TrackerErrorCode, WayOut | null> = {
  Offline: "wait",
  RateLimited: "wait",
  AuthExpired: "signIn",
  FileAccess: "allow",
  FileNotHere: "openHere",
  FileProblem: "setUpAgain",
  SignInCancelled: null,
  Forbidden: null,
  PopupBlocked: null,
  PickerUnavailable: null,
  BadRequest: null,
  Conflict: null,
  RowNotFound: null,
  AmbiguousRow: null,
  SchemaInvalid: null,
  Duplicate: null,
  FormulaCell: null,
  TypedCell: null,
  NotConfigured: null,
  NotFound: null,
  ReadOnly: null,
  PendingWrites: null,
  Unknown: null,
};

type Coded = { code: TrackerErrorCode } | null | undefined;

/** The way out while the storage is unavailable (extension points HLD §4.1); null: it is not, or the change was refused. */
export const wayOut = (e: Coded): WayOut | null =>
  e ? (WAYS_OUT[e.code] ?? null) : null;

/** The storage itself has to be opened up by the user; until then nothing can be changed here. */
export function isShut(e: Coded): boolean {
  const way = wayOut(e);
  return way === "allow" || way === "openHere" || way === "setUpAgain";
}

/** Serializable form of a TrackerError (crosses RPC and storage). */
export interface TrackerErrorInfo {
  code: TrackerErrorCode;
  message: string;
  current?: CellValues;
  /** FileProblem only. */
  file?: FileProblemInfo;
}

export class TrackerError extends Error {
  readonly code: TrackerErrorCode;
  declare readonly current?: CellValues;
  /** HTTP status of the rejected request, when the error came from one. */
  declare readonly status?: number;
  /** True when nothing can have been written (no token, offline, a file that cannot be used); the queue does not count such a try. */
  declare readonly unsent?: boolean;
  /** FileProblem only. */
  declare readonly file?: FileProblemInfo;

  constructor(
    code: TrackerErrorCode,
    message?: string,
    current?: CellValues,
    status?: number,
    unsent?: boolean,
    file?: FileProblemInfo,
  ) {
    super(message ?? code);
    this.name = "TrackerError";
    this.code = code;
    if (current !== undefined) this.current = current;
    if (status !== undefined) this.status = status;
    if (unsent) this.unsent = true;
    if (file !== undefined) this.file = file;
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
    if (
      code === "FileProblem" &&
      typeof o.file === "object" &&
      o.file !== null
    ) {
      info.file = { ...(o.file as FileProblemInfo) };
    }
    return info;
  }
  return { code: "Unknown", message: String(e) };
}
