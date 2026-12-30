/** Writes to a storage without a queue: they run at once and are saved or failed, never waiting (excel LLD §10.1). */
import { isFileError, toErrorInfo, type TrackerErrorInfo } from "@/errors";
import { runOp, type WriteOp } from "@/backends/types";
import { configKey } from "./backend-config";
import {
  NOT_CONFIGURED,
  SWITCHED,
  type WriteOutcome,
} from "./contract/outcomes";
import type { QueueEntry } from "./queue/queue";
import type { BackendHandle } from "./types";

/** What `runDirect` needs from the service. */
export interface DirectContext {
  now(): number;
  handle(): Promise<BackendHandle | null>;
  loadNow(
    handle: BackendHandle,
    done?: readonly QueueEntry[],
  ): Promise<unknown>;
  /** Shows the last good copy with this error, without a new read. */
  publishError(handle: BackendHandle, error: TrackerErrorInfo): Promise<void>;
}

/** Runs `op`, made for the tracker `target`, on the service's chain. */
export async function runDirect(
  ctx: DirectContext,
  op: WriteOp,
  target: string | undefined,
): Promise<WriteOutcome> {
  // Taken again: a switch or a disconnect may have run while this waited.
  const handle = await ctx.handle();
  if (handle === null) return { status: "failed", error: NOT_CONFIGURED };
  if (configKey(handle.config) !== target)
    return { status: "failed", error: SWITCHED };
  let result: unknown;
  try {
    result = await runOp(handle.backend, op);
  } catch (e) {
    const error = toErrorInfo(e);
    if (isFileError(error.code)) await ctx.publishError(handle, error);
    else await ctx.loadNow(handle); // the page sees what the file has
    return { status: "failed", error };
  }
  // Never stored: it only marks the row as written should this load fail (board HLD §8.4).
  const entry: QueueEntry = {
    id: crypto.randomUUID(),
    op,
    createdAt: ctx.now(),
    attempts: 0,
    ...(target !== undefined ? { target } : {}),
  };
  await ctx.loadNow(handle, [entry]);
  return { status: "done", result: result ?? null };
}
