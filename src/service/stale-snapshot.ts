import type { WriteOp } from "@/backends/types";
import type { TrackerErrorInfo } from "@/errors";
import {
  detailsOrDefault,
  withDetailChange,
  type Detail,
} from "@/tracker/details";
import type { Counts, TrackerSnapshot } from "./contract/snapshot";
import type { BackendHandle } from "./types";

/** The kept list with the detail changes written since it was read: the sheet holds them, the copy must not show less (my-details HLD §5). */
function detailsAfter(
  kept: Detail[] | undefined,
  written: readonly WriteOp[],
): Detail[] | undefined {
  const changes = written.flatMap((op) =>
    op.type === "changeDetail" ? [op.change] : [],
  );
  if (changes.length === 0) return kept;
  return changes.reduce(withDetailChange, detailsOrDefault(kept));
}

/**
 * A failed load: keeps the last good copy, but only if it is of the same tracker. `written` are the writes that went
 * through just before this load: job rows are marked by the `written` entries of `pending`, details are changed here.
 */
export function staleSnapshot(
  handle: BackendHandle,
  prev: TrackerSnapshot | null,
  readOnly: boolean,
  error: TrackerErrorInfo,
  counts: Counts,
  written: readonly WriteOp[] = [],
): TrackerSnapshot {
  const keep =
    prev !== null &&
    prev.backend === handle.kind &&
    prev.source?.id === handle.source?.id;
  const details = keep ? detailsAfter(prev.details, written) : undefined;
  return {
    backend: handle.kind,
    source: keep ? prev.source : handle.source,
    schema: keep ? prev.schema : null,
    ...(keep && prev.mainTabId !== undefined
      ? { mainTabId: prev.mainTabId }
      : {}),
    // my-details HLD §2.2: the last good copy can still be copied from while signed out.
    ...(keep && details !== undefined ? { details } : {}),
    rows: keep ? prev.rows : [],
    unknownLabels: keep ? prev.unknownLabels : [],
    readOnly,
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
