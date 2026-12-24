/**
 * Excel HLD §5: the stored copy of a tracker whose changes are saved at once.
 * It stands for the file while the file is unchanged, and carries a file
 * problem until something new can be read.
 */
import {
  isFileProblem,
  toErrorInfo,
  TrackerError,
  type TrackerErrorInfo,
} from "@/errors";
import type { TrackerSnapshot } from "./contract/snapshot";
import { isCopyOf, staleSnapshot } from "./stale-snapshot";
import type { BackendHandle } from "./types";

const same = (a: TrackerErrorInfo | undefined, b: TrackerErrorInfo): boolean =>
  a?.code === b.code && a.message === b.message;

/** The stored copy when reading the file would tell nothing new; null when it must be read. */
export async function storedCopy(
  handle: BackendHandle,
  snap: TrackerSnapshot | null,
): Promise<TrackerSnapshot | null> {
  if (!isCopyOf(snap, handle)) return null;
  try {
    const stamp = await handle.backend.stamp?.();
    return stamp !== undefined && stamp === snap.fileStamp ? snap : null;
  } catch (e) {
    return same(snap.error, toErrorInfo(e)) ? snap : null;
  }
}

/**
 * The version a failed read was about, so the same content is not read again.
 * It comes with the error: asked for now, it could be of a file that another
 * program finished meanwhile, which nobody would read then. A file that could
 * not be reached or read has none and is tried on every check.
 */
export const stampOnFailure = (e: unknown): { fileStamp?: string } =>
  e instanceof TrackerError && e.fileStamp !== undefined
    ? { fileStamp: e.fileStamp }
    : {};

/** Whether a failed read says nothing the stored copy does not say already. */
export function sameFailure(
  prev: TrackerSnapshot | null,
  next: TrackerSnapshot,
): boolean {
  return (
    prev !== null &&
    next.error !== undefined &&
    prev.stale &&
    prev.source?.id === next.source?.id &&
    prev.fileStamp === undefined &&
    same(prev.error, next.error)
  );
}

/** Whether a save failed because of the file, not because of the row (a conflict, a duplicate). */
export const refusedByFile = (error: TrackerErrorInfo): boolean =>
  isFileProblem(error.code) ||
  error.code === "FileAccess" ||
  error.code === "FileNotHere";

/**
 * The snapshot after a save the file refused: the copy with the reason, kept
 * until the file changes or the user asks for a read. It keeps the stamp of the
 * version its rows were read from, never a newer one: the check would take
 * those rows for what the file holds now.
 */
export function failedSave(
  handle: BackendHandle,
  copy: TrackerSnapshot,
  error: TrackerErrorInfo,
): TrackerSnapshot {
  return {
    ...staleSnapshot(handle, copy, false, error, {
      pendingWrites: 0,
      droppedWrites: 0,
    }),
    ...(copy.fileStamp === undefined ? {} : { fileStamp: copy.fileStamp }),
  };
}
