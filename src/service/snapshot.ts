import type { TrackerErrorInfo } from "../errors";
import {
  STORAGE_KEYS,
  readKey,
  removeKey,
  watchKey,
  writeKey,
} from "../platform/storage";
import { toPageSnapshot } from "./page-snapshot";
import type { BackendHandle } from "./types";
import type { NewRow } from "../tracker/rows";
import type { LocalDate, TrackerRow, TrackerSchema } from "../tracker/types";

/** A queue entry as the pages see it (board HLD §8.4): published in the snapshot, never the queue itself. */
export type PendingWrite =
  | {
      id: string;
      type: "setStatus";
      key: string;
      label: string;
      attempts: number;
      /** board HLD §8.4: the write is not being written: its try sent no request (signed out) or it waits behind a failed entry. */
      held?: true;
    }
  | {
      id: string;
      type: "undoStatus";
      key: string;
      previous: string[];
      updatedOn: LocalDate | "";
      attempts: number;
      /** board HLD §8.4: the write is not being written: its try sent no request (signed out) or it waits behind a failed entry. */
      held?: true;
    }
  | {
      id: string;
      type: "updateCells";
      key: string;
      changes: Record<string, string>;
      attempts: number;
      /** board HLD §8.4: the write is not being written: its try sent no request (signed out) or it waits behind a failed entry. */
      held?: true;
    }
  | {
      id: string;
      type: "insertRow";
      key: string;
      fields: NewRow;
      attempts: number;
      /** board HLD §8.4: the write is not being written: its try sent no request (signed out) or it waits behind a failed entry. */
      held?: true;
    };

/** A write that failed after being queued (board HLD §8.4); newest first, at most 10. */
export interface FailedWrite {
  id: string;
  type: PendingWrite["type"];
  key: string;
  company: string;
  error: TrackerErrorInfo;
  at: number;
}

/** HLD §5. Stored in storage.local under sh:snapshot; must survive a JSON round trip. */
export interface TrackerSnapshot {
  backend: "google-sheets" | "memory" | null;
  source: { name: string; id: string } | null;
  schema: TrackerSchema | null;
  rows: TrackerRow[];
  unknownLabels: string[];
  /** The sheet is view-only: it cannot colour or sort it. Absent in copies stored before this field existed. */
  readOnly: boolean;
  loadedAt: number | null;
  stale: boolean; // true when served from the last good copy after a failed load
  error?: TrackerErrorInfo;
  pendingWrites: number;
  /** Queued writes dropped at the retry cap (20 attempts or 7 days) since the queue was last cleared. Absent in copies stored before this field existed. */
  droppedWrites?: number;
  /** Queue entries for the current tracker, in order (board HLD §8.4). Absent in copies stored before this field existed. */
  pending?: PendingWrite[];
  /** Writes that failed after being queued, newest first, at most 10 (board HLD §8.4). */
  failed?: FailedWrite[];
  /** The Sheets sheetId of the main tab (board HLD §11); absent for the memory backend. */
  mainTabId?: number;
}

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

type Counts = { pendingWrites: number; droppedWrites: number };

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

/** A failed load: keeps the last good copy, but only if it is of the same tracker. */
export function staleSnapshot(
  handle: BackendHandle,
  prev: TrackerSnapshot | null,
  readOnly: boolean,
  error: TrackerErrorInfo,
  counts: Counts,
): TrackerSnapshot {
  const keep =
    prev !== null &&
    prev.backend === handle.kind &&
    prev.source?.id === handle.source?.id;
  return {
    backend: handle.kind,
    source: keep ? prev.source : handle.source,
    schema: keep ? prev.schema : null,
    rows: keep ? prev.rows : [],
    unknownLabels: keep ? prev.unknownLabels : [],
    readOnly,
    loadedAt: keep ? prev.loadedAt : null,
    stale: true,
    error,
    ...counts,
  };
}
