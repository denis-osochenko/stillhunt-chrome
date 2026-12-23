/**
 * Writes to a tracker file (Excel HLD §4): run one at a time on the service's
 * chain, saved at once or failed. Nothing is queued.
 */
import { runOp, type WriteOp } from "@/backends/types";
import { toErrorInfo, type TrackerErrorInfo } from "@/errors";
import { configKey } from "./backend-config";
import {
  NOT_CONFIGURED,
  SWITCHED,
  type WriteOutcome,
} from "./contract/outcomes";
import type { TrackerSnapshot } from "./contract/snapshot";
import { isFileError, staleSnapshot } from "./stale-snapshot";
import type { ServiceStores } from "./stores";
import type { BackendHandle } from "./types";

export interface DirectContext {
  stores: ServiceStores;
  handle(): Promise<BackendHandle | null>;
  loadNow(handle: BackendHandle): Promise<TrackerSnapshot>;
}

async function publishFailure(
  ctx: DirectContext,
  handle: BackendHandle,
  error: TrackerErrorInfo,
): Promise<void> {
  const prev = await ctx.stores.snapshot.read();
  const counts = { pendingWrites: 0, droppedWrites: 0 };
  await ctx.stores.snapshot.write(
    staleSnapshot(handle, prev, false, error, counts),
  );
}

/** `target` is the tracker the change was made for. */
export async function writeDirect(
  ctx: DirectContext,
  target: string | undefined,
  op: WriteOp,
): Promise<WriteOutcome> {
  const handle = await ctx.handle();
  if (handle === null) return { status: "failed", error: NOT_CONFIGURED };
  if (configKey(handle.config) !== target)
    return { status: "failed", error: SWITCHED };
  try {
    const result = await runOp(handle.backend, op);
    await ctx.loadNow(handle);
    return { status: "done", result: result ?? null };
  } catch (e) {
    const error = toErrorInfo(e);
    if (isFileError(error)) await publishFailure(ctx, handle, error);
    else await ctx.loadNow(handle);
    return { status: "failed", error };
  }
}
