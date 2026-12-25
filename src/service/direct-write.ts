import { isFileError, toErrorInfo, type TrackerErrorInfo } from "@/errors";
import { runOp, type WriteOp } from "@/backends/types";
import { configKey } from "./backend-config";
import { formatQuietly } from "./drain";
import {
  NOT_CONFIGURED,
  SWITCHED,
  type WriteOutcome,
} from "./contract/outcomes";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { ServiceStores } from "./stores";
import type { BackendHandle } from "./types";

/** What the file paths (direct writes, freshness, check) need from the service. */
export interface FileContext {
  stores: ServiceStores;
  now(): number;
  handle(): Promise<BackendHandle | null>;
  loadNow(handle: BackendHandle): Promise<TrackerSnapshot>;
}

/** A failed reload is logged: it never changes the outcome of the write. */
async function reloadQuietly(
  ctx: FileContext,
  handle: BackendHandle,
): Promise<void> {
  try {
    await ctx.loadNow(handle);
  } catch (e) {
    console.warn("Could not read the file again", e);
  }
}

/**
 * excel HLD §6: a write to an Excel file runs at once on the serial chain and
 * is never queued. Success reads the file again. A File error keeps the rows
 * and marks the stored copy read-only with `writeFailedAt`; any other error
 * reads the file again so the page sees the current rows.
 */
export async function writeFile(
  ctx: FileContext,
  op: WriteOp,
  /** The config key of the tracker the write was made for (`configKey`). */
  target: string | undefined,
): Promise<WriteOutcome> {
  const handle = await ctx.handle();
  if (handle === null) return { status: "failed", error: NOT_CONFIGURED };
  // The config may have switched while the write waited on the chain: it then lands nowhere.
  if (handle.kind !== "excel-file" || configKey(handle.config) !== target)
    return { status: "failed", error: SWITCHED };
  let result: unknown;
  try {
    result = await runOp(handle.backend, op);
  } catch (err) {
    const error = toErrorInfo(err);
    await markFailed(ctx, handle, error);
    return { status: "failed", error };
  }
  // HLD §6.1: new labels need colour rules; a failure here is not the write's.
  if (op.type === "addLabels") await formatQuietly(handle);
  await reloadQuietly(ctx, handle);
  return { status: "done", result: result ?? null };
}

async function markFailed(
  ctx: FileContext,
  handle: BackendHandle,
  error: TrackerErrorInfo,
): Promise<void> {
  if (!isFileError(error.code)) {
    await reloadQuietly(ctx, handle);
    return;
  }
  const snap = await ctx.stores.snapshot.read();
  // The stored copy may be of another tracker: it is not this file's failure.
  if (
    snap === null ||
    snap.backend !== handle.kind ||
    snap.source?.id !== handle.source?.id
  )
    return;
  await ctx.stores.snapshot.write({
    ...snap,
    readOnly: true,
    stale: true,
    error,
    writeFailedAt: ctx.now(),
  });
}
