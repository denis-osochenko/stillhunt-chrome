import { isFileState, type TrackerErrorInfo } from "@/errors";
import type { Counts, TrackerSnapshot } from "./contract/snapshot";
import type { BackendHandle } from "./types";

/**
 * A file without the columns of a tracker is one more thing wrong with the
 * file: the same state and the same way out (Excel PRD §7.2).
 */
const ofFile = (
  handle: BackendHandle,
  error: TrackerErrorInfo,
): TrackerErrorInfo =>
  handle.local && error.code === "SchemaInvalid"
    ? {
        code: "FileProblem",
        message: `Can't use “${handle.source?.name ?? ""}”: it has no “Company” and “Title” columns.`,
      }
    : error;

/**
 * A failed load or a failed save to a file: keeps the last good copy, but only
 * if it is of the same tracker. A file that cannot be used is read-only (Excel HLD §9).
 */
export function staleSnapshot(
  handle: BackendHandle,
  prev: TrackerSnapshot | null,
  readOnly: boolean,
  cause: TrackerErrorInfo,
  counts: Counts,
): TrackerSnapshot {
  const error = ofFile(handle, cause);
  const keep =
    prev !== null &&
    prev.backend === handle.kind &&
    prev.source?.id === handle.source?.id;
  return {
    backend: handle.kind,
    source: keep ? prev.source : handle.source,
    schema: keep ? prev.schema : null,
    ...(keep && prev.mainTabId !== undefined
      ? { mainTabId: prev.mainTabId }
      : {}),
    rows: keep ? prev.rows : [],
    unknownLabels: keep ? prev.unknownLabels : [],
    readOnly: readOnly || isFileState(error),
    ...(keep && prev.fileStamp !== undefined
      ? { fileStamp: prev.fileStamp }
      : {}),
    loadedAt: keep ? prev.loadedAt : null,
    stale: true,
    error,
    ...counts,
  };
}

/** The stored snapshot when it can stand in for a fetch (fresh, error-free, same tracker, nothing queued); null otherwise. */
export function freshSnapshot(
  snap: TrackerSnapshot | null,
  handle: BackendHandle,
  maxAgeMs: number,
  now: number,
  queued: number,
): TrackerSnapshot | null {
  if (
    snap === null ||
    snap.stale ||
    snap.error !== undefined ||
    snap.loadedAt === null ||
    snap.backend !== handle.kind ||
    snap.source?.id !== handle.source?.id ||
    snap.pendingWrites !== 0 ||
    (snap.pending?.length ?? 0) !== 0 ||
    queued !== 0
  )
    return null;
  const age = now - snap.loadedAt;
  return age >= 0 && age < maxAgeMs ? snap : null;
}
