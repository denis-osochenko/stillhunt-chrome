import type { TrackerErrorInfo } from "@/errors";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { BackendHandle } from "./types";

type Counts = { pendingWrites: number; droppedWrites: number };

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
    ...(keep && prev.mainTabId !== undefined
      ? { mainTabId: prev.mainTabId }
      : {}),
    rows: keep ? prev.rows : [],
    unknownLabels: keep ? prev.unknownLabels : [],
    readOnly,
    loadedAt: keep ? prev.loadedAt : null,
    stale: true,
    error,
    ...counts,
  };
}
