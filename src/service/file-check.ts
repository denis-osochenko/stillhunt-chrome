import { toErrorInfo, type FileErrorCode } from "@/errors";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { BackendHandle } from "./types";
import type { FileContext } from "./direct-write";

/**
 * Errors a check reads again even when a write failed: `currentStamp()` throws
 * them while they last, so the file is back once it returns (excel HLD §6).
 */
const RECHECKED: ReadonlySet<FileErrorCode> = new Set<FileErrorCode>([
  "FileAccess",
  "FileMissing",
  "FileNotHere",
]);

/** The stored copy is of this file (same kind and file id). */
function sameFile(snap: TrackerSnapshot, handle: BackendHandle): boolean {
  return snap.backend === handle.kind && snap.source?.id === handle.source?.id;
}

/**
 * excel HLD §6: the stored copy of an Excel file may stand in for a read when
 * a write failure is younger than `maxAgeMs`, or when the file's stamp still
 * equals the stored one and there is no error. Null: read the file.
 */
export async function freshFileSnapshot(
  snap: TrackerSnapshot | null,
  handle: BackendHandle,
  maxAgeMs: number,
  now: number,
): Promise<TrackerSnapshot | null> {
  if (snap === null || !sameFile(snap, handle)) return null;
  if (snap.writeFailedAt !== undefined) {
    const age = now - snap.writeFailedAt;
    if (age >= 0 && age < maxAgeMs) return snap;
  }
  const backend = handle.backend;
  if (
    snap.error !== undefined ||
    snap.stamp === undefined ||
    backend.currentStamp === undefined
  )
    return null;
  try {
    return (await backend.currentStamp()) === snap.stamp ? snap : null;
  } catch {
    return null;
  }
}

/**
 * excel HLD §6: the `tracker.check` body. Reads the file when the stored copy
 * no longer matches the file's stamp, or when its error is one a read clears:
 * FileAccess, FileMissing and FileNotHere always, FileLocked unless a write
 * failed. Nothing is written otherwise.
 */
export async function checkFile(ctx: FileContext): Promise<void> {
  const handle = await ctx.handle();
  if (handle === null || handle.kind !== "excel-file") return;
  const snap = await ctx.stores.snapshot.read();
  if (snap === null || !sameFile(snap, handle)) {
    await ctx.loadNow(handle);
    return;
  }
  let current: string | undefined;
  try {
    current = await handle.backend.currentStamp?.();
  } catch (e) {
    // The stored error says the same thing again: nothing new to show.
    if (toErrorInfo(e).code !== snap.error?.code) await ctx.loadNow(handle);
    return;
  }
  const code = snap.error?.code;
  const recheck =
    code !== undefined &&
    (RECHECKED.has(code as FileErrorCode) ||
      (code === "FileLocked" && snap.writeFailedAt === undefined));
  if (current === undefined || current !== snap.stamp || recheck)
    await ctx.loadNow(handle);
}
