import type { TrackerErrorInfo } from "@/errors";
import type { Counts, TrackerSnapshot } from "./contract/snapshot";
import type { BackendHandle } from "./types";

/** An unusable tracker file leaves the copy on screen read-only (Excel PRD §7). */
const FILE_CODES: ReadonlySet<string> = new Set([
  "FileAccess",
  "FileProblem",
  "NoFile",
]);

export const isFileError = (e: TrackerErrorInfo): boolean =>
  FILE_CODES.has(e.code);

/**
 * An Excel file without the columns a tracker needs can't be read, so it is a
 * file problem like any other (Excel PRD §3, §7.2). A Sheet keeps its error.
 */
function asFileProblem(
  handle: BackendHandle,
  error: TrackerErrorInfo,
): TrackerErrorInfo {
  if (handle.kind !== "excel" || error.code !== "SchemaInvalid") return error;
  const reason = error.message.charAt(0).toLowerCase() + error.message.slice(1);
  return {
    code: "FileProblem",
    message: `Can't use “${handle.source?.name ?? ""}”: ${reason}`,
  };
}

/** A failed load: keeps the last good copy, but only if it is of the same tracker. */
export function staleSnapshot(
  handle: BackendHandle,
  prev: TrackerSnapshot | null,
  readOnly: boolean,
  cause: TrackerErrorInfo,
  counts: Counts,
): TrackerSnapshot {
  const error = asFileProblem(handle, cause);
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
