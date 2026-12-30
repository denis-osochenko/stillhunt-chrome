import { isFileError, type TrackerErrorInfo } from "@/errors";
import type { Counts, TrackerSnapshot } from "./contract/snapshot";
import type { BackendHandle } from "./types";

/** A failed load: keeps the last good copy, but only if it is of the same tracker. */
export function staleSnapshot(
  handle: BackendHandle,
  prev: TrackerSnapshot | null,
  readOnly: boolean,
  error: TrackerErrorInfo,
  counts: Counts,
  version?: string,
): TrackerSnapshot {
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
    readOnly: readOnly || isFileError(error),
    ...(version !== undefined ? { version } : {}),
    loadedAt: keep ? prev.loadedAt : null,
    stale: true,
    error,
    ...counts,
  };
}

/** The stored snapshot when the tracker file still has the content it was made from; null otherwise. */
export function sameVersionSnapshot(
  snap: TrackerSnapshot | null,
  handle: BackendHandle,
  version: string,
): TrackerSnapshot | null {
  return snap !== null &&
    !snap.stale &&
    snap.error === undefined &&
    snap.backend === handle.kind &&
    snap.source?.id === handle.source?.id &&
    snap.version === version
    ? snap
    : null;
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
