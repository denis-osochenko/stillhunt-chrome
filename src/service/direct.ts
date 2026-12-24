/**
 * Excel HLD §5: the stored copy of a tracker whose changes are saved at once.
 * It stands for the file while the file is unchanged, and carries a file
 * problem until something new can be read.
 */
import { isFileProblem, toErrorInfo, type TrackerErrorInfo } from "@/errors";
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

async function stampOf(handle: BackendHandle): Promise<{ fileStamp?: string }> {
  try {
    const fileStamp = await handle.backend.stamp?.();
    return fileStamp === undefined ? {} : { fileStamp };
  } catch {
    return {};
  }
}

/**
 * The version a failed read was about, so the same content is not read again.
 * A file that could not be reached or read has none: it is tried on every check.
 */
export async function stampOnFailure(
  handle: BackendHandle,
  error: TrackerErrorInfo | undefined,
): Promise<{ fileStamp?: string }> {
  const unreached = ["FileProblem", "FileAccess", "FileNotHere", "Unknown"];
  return error === undefined || unreached.includes(error.code)
    ? {}
    : stampOf(handle);
}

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

/**
 * The snapshot after a save the file refused: the last good copy with the
 * reason, kept until the file changes or the user asks for a read. Null when
 * the change was refused for another reason (a conflict, a duplicate).
 */
export async function failedSave(
  handle: BackendHandle,
  prev: TrackerSnapshot | null,
  error: TrackerErrorInfo,
): Promise<TrackerSnapshot | null> {
  if (
    !isFileProblem(error.code) &&
    error.code !== "FileAccess" &&
    error.code !== "FileNotHere"
  )
    return null;
  return {
    ...staleSnapshot(handle, prev, false, error, {
      pendingWrites: 0,
      droppedWrites: 0,
    }),
    ...(await stampOf(handle)),
  };
}
