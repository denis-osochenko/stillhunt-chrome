import type { TrackerErrorInfo } from "@/errors";
import {
  STORAGE_KEYS,
  readKey,
  removeKey,
  watchKey,
  writeKey,
} from "@/platform/storage";
import { toPageSnapshot } from "./page-snapshot";
import type { BackendType } from "@/backends/types";
import type { Detail, DetailChange } from "@/tracker/details";
import type { NewRow } from "@/tracker/rows";
import type { LocalDate, TrackerRow, TrackerSchema } from "@/tracker/types";

/** The fields every queue entry shows the pages. */
interface PendingBase {
  id: string;
  key: string;
  attempts: number;
  /** board HLD §8.4: the write is not being written: its try sent no request (signed out) or it waits behind a failed entry. */
  held?: true;
  /** The write reached the sheet; the rows show it only after the next successful load. Never queued, never counted. */
  written?: true;
}

/** A queued write or one written since the last successful load, as the pages see it (board HLD §8.4): published in the snapshot, never the queue itself. */
export type PendingWrite =
  | (PendingBase & {
      type: "setStatus";
      label: string;
      /** The category the status is added under if the list lacks it (any-status HLD §3.4). */
      newUnder?: string;
    })
  | (PendingBase & {
      type: "undoStatus";
      previous: string[];
      updatedOn: LocalDate | "";
      /** The status that goes with the move. */
      removes?: string;
    })
  | (PendingBase & {
      type: "updateCells";
      changes: Record<string, string>;
    })
  | (PendingBase & {
      type: "insertRow";
      fields: NewRow;
      newUnder?: string;
    });

/** A write that failed after being queued (board HLD §8.4); newest first, at most 10. */
export interface FailedWrite {
  id: string;
  /** "detail": a change to My details; Settings shows it, the board leaves it alone (my-details HLD §7). */
  type: PendingWrite["type"] | "detail";
  key: string;
  /** What the user knows the change by: the company, or the name of the detail (never its value). */
  company: string;
  error: TrackerErrorInfo;
  at: number;
}

/** A queued change to My details. */
export interface PendingDetail {
  id: string;
  change: DetailChange;
}

/** A rename, new detail or Undo that is over: written, or refused with this error. */
export interface EndedName {
  id: string;
  error?: TrackerErrorInfo;
}

/** HLD §5. Stored in storage.local under sh:snapshot; must survive a JSON round trip. */
export interface TrackerSnapshot {
  backend: BackendType | null;
  source: { name: string; id: string } | null;
  schema: TrackerSchema | null;
  rows: TrackerRow[];
  unknownLabels: string[];
  /** The sheet is view-only: it cannot colour or sort it. Absent in copies stored before this field existed. */
  readOnly: boolean;
  loadedAt: number | null;
  stale: boolean; // true when served from the last good copy after a failed load
  error?: TrackerErrorInfo;
  /** Queue length: every entry, whether or not it was tried. */
  pendingWrites: number;
  /** Entries that were tried or are held (board HLD §8.4): the ones the board's notice counts. Absent in copies stored before this field existed. */
  waitingWrites?: number;
  /** Queued writes dropped at the retry cap (20 attempts or 7 days) since the queue was last cleared. Absent in copies stored before this field existed. */
  droppedWrites?: number;
  /** The writes the pages see, in order: those written since the last successful load (`written: true`), then the queue entries for the current tracker (board HLD §8.4). Absent in copies stored before this field existed. */
  pending?: PendingWrite[];
  /** Writes that failed after being queued, newest first, at most 10 (board HLD §8.4). */
  failed?: FailedWrite[];
  /** The Sheets sheetId of the main tab (board HLD §11); absent for the memory backend. */
  mainTabId?: number;
  /** The My details list of the last good read or write (my-details HLD §7); absent: not read yet. Pages read it through `shownDetails` only. */
  details?: Detail[];
  /** The queued detail changes of the current tracker, in order, without the row data of a restore. */
  pendingDetails?: PendingDetail[];
  /** How the last changes that name a detail ended, newest first (my-details HLD §6.3). A change that is neither here nor waiting is in doubt. */
  endedNames?: EndedName[];
  /** Rises with every stored copy, so that a page can tell which of two is newer. */
  rev?: number;
}

/** The answer to `load` can reach a page after a copy that was stored later. */
export const isOlder = (a: TrackerSnapshot, b: TrackerSnapshot): boolean =>
  (a.rev ?? Infinity) < (b.rev ?? 0);

/** Stored values are untrusted after an upgrade or a bad write: no rows array reads as null. */
function valid(v: unknown): v is TrackerSnapshot {
  return (
    typeof v === "object" &&
    v !== null &&
    Array.isArray((v as { rows?: unknown }).rows)
  );
}

export async function readSnapshot(): Promise<TrackerSnapshot | null> {
  const v = await readKey<unknown>("local", STORAGE_KEYS.snapshot);
  return valid(v) ? v : null;
}

/**
 * Full copy to storage.local (trusted contexts), minimal copy to
 * storage.session for content scripts. A failed write (quota) is logged; the
 * caller still has the snapshot.
 */
export async function writeSnapshot(s: TrackerSnapshot): Promise<void> {
  try {
    await writeKey("local", STORAGE_KEYS.snapshot, s);
  } catch (e) {
    console.error("Could not store the snapshot", e);
    // Never leave an older copy beside a fresher sh:page; the next start rebuilds it.
    await removeKey("local", STORAGE_KEYS.snapshot).catch(() => {});
  }
  await writePageSnapshot(s);
}

export async function writePageSnapshot(s: TrackerSnapshot): Promise<void> {
  try {
    await writeKey("session", STORAGE_KEYS.page, toPageSnapshot(s));
  } catch (e) {
    console.warn("Could not store the page snapshot", e);
  }
}

export function onSnapshot(cb: (s: TrackerSnapshot) => void): () => void {
  return watchKey<TrackerSnapshot>("local", STORAGE_KEYS.snapshot, (s) => {
    if (s) cb(s);
  });
}

export type Counts = { pendingWrites: number; droppedWrites: number };

/** The snapshot of no tracker (or one that cannot be read at all). */
export function emptySnapshot(
  error: TrackerErrorInfo,
  counts: Counts,
): TrackerSnapshot {
  return {
    backend: null,
    source: null,
    schema: null,
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: null,
    stale: false,
    error,
    ...counts,
  };
}
