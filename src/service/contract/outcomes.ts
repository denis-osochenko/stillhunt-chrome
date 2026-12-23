import type { TrackerSnapshot } from "./snapshot";
import type { BackendType } from "@/backends/types";
import type { TrackerErrorInfo } from "@/errors";
import type { StatusMode } from "@/tracker/types";

export type WriteOutcome =
  | { status: "done"; result: unknown }
  | { status: "failed"; error: TrackerErrorInfo }
  | { status: "queued"; error: TrackerErrorInfo; id: string };

export type CreateParams = {
  type: BackendType;
  statusMode: StatusMode;
  title?: string;
  discardPending?: boolean;
  /** Drive folder picked by the user; the new file is moved there, best effort. */
  folderId?: string;
};

export type CreateResult = {
  snapshot: TrackerSnapshot;
  folderMoveFailed: boolean;
};

/** excel PRD §4.3: a new tracker written into the file the user saved (its handle id). */
export type CreateExcelParams = {
  fileId: string;
  name: string;
  statusMode: StatusMode;
  discardPending?: boolean;
};

export type OpenParams = {
  type: BackendType;
  fileId: string;
  name: string;
  discardPending?: boolean;
};

export const NOT_CONFIGURED: TrackerErrorInfo = {
  code: "NotConfigured",
  message: "No tracker is connected yet.",
};
export const DISCARDED: TrackerErrorInfo = {
  code: "Conflict",
  message: "The change was discarded before it was saved.",
};
export const SWITCHED: TrackerErrorInfo = {
  code: "Conflict",
  message: "The tracker was changed before this edit could be saved.",
};
/** A retryable failure drops its entry after this many attempts or this age. */
export const MAX_ATTEMPTS = 20;
export const MAX_ENTRY_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// Defensive: every persisted entry gets an outcome from the drain that sees it.
export const STILL_QUEUED: TrackerErrorInfo = {
  code: "Unknown",
  message: "The write is still queued.",
};
