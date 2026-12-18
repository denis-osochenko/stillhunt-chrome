import {
  RETRYABLE,
  isUnsent,
  toErrorInfo,
  type TrackerErrorInfo,
} from "../errors";
import { runOp } from "../backends/types";
import { READ_ONLY_ERROR, demoteIfViewOnly, type Access } from "./access";
import { configKey, readBackendConfig } from "./backend-config";
import {
  MAX_ATTEMPTS,
  MAX_ENTRY_AGE_MS,
  NOT_CONFIGURED,
  SWITCHED,
  type WriteOutcome,
} from "./outcomes";
import type { WriteQueue } from "./queue";
import type { TrackerSnapshot } from "./snapshot";
import type { BackendHandle, TrackerServiceDeps } from "./types";

/** What `runDrain` needs from the service. */
export interface DrainContext {
  queue: WriteQueue;
  deps: TrackerServiceDeps;
  handle(): Promise<BackendHandle | null>;
  access(): Promise<Access>;
  settle(id: string, outcome: WriteOutcome): void;
  formatQuietly(handle: BackendHandle): Promise<void>;
  loadNow(handle: BackendHandle | null): Promise<TrackerSnapshot>;
}

/**
 * Runs persisted entries in order. Stops at the first retryable failure: that
 * entry stays (attempts bumped) and it and every later entry report `queued`.
 * Reloads the snapshot once afterwards if there was anything to run.
 */
export async function runDrain(ctx: DrainContext): Promise<void> {
  const entries = await ctx.queue.load();
  if (entries.length === 0) return;
  let handle = await ctx.handle();
  if (handle === null) {
    for (const e of entries)
      ctx.settle(e.id, { status: "queued", error: NOT_CONFIGURED });
    await ctx.loadNow(null);
    return;
  }
  const current = configKey(await readBackendConfig());
  let blocked: TrackerErrorInfo | undefined;
  let readOnly = (await ctx.access()) === "read-only";
  for (const e of entries) {
    // Conflict (not NotConfigured): a tracker exists, this edit was meant for another.
    if (
      e.target !== undefined &&
      current !== undefined &&
      e.target !== current
    ) {
      await ctx.queue.remove(e.id);
      ctx.settle(e.id, { status: "failed", error: SWITCHED });
      continue;
    }
    if (readOnly) {
      await ctx.queue.remove(e.id);
      ctx.settle(e.id, { status: "failed", error: READ_ONLY_ERROR });
      continue;
    }
    if (blocked) {
      ctx.settle(e.id, { status: "queued", error: blocked });
      continue;
    }
    try {
      const result = await runOp(handle.backend, e.op);
      await ctx.queue.remove(e.id);
      // HLD §6.1: new labels need colour rules; a failure here is not the write's.
      if (e.op.type === "addLabels") await ctx.formatQuietly(handle);
      ctx.settle(e.id, { status: "done", result: result ?? null });
    } catch (err) {
      let error = toErrorInfo(err);
      // add-page HLD §4.2: a refused write may mean the file became view-only.
      if (
        error.code === "Forbidden" &&
        handle.source !== null &&
        (await demoteIfViewOnly(
          (id) => ctx.deps.backends.canEdit(id),
          current ?? "",
          handle.source.id,
          ctx.deps.now(),
        ))
      ) {
        readOnly = true;
        error = READ_ONLY_ERROR;
      }
      const retryable = RETRYABLE.has(error.code);
      const exhausted =
        // A try that sent no request (signed out, offline) is not an attempt.
        (e.attempts >= MAX_ATTEMPTS && !isUnsent(err)) ||
        ctx.deps.now() - e.createdAt > MAX_ENTRY_AGE_MS;
      if (retryable && !exhausted) {
        if (!isUnsent(err)) await ctx.queue.bump(e.id);
        blocked = error;
        ctx.settle(e.id, { status: "queued", error });
      } else {
        // Counted when a retryable failure ends at the cap; the snapshot reports it.
        if (retryable) await ctx.queue.drop(e.id);
        else await ctx.queue.remove(e.id);
        ctx.settle(e.id, { status: "failed", error });
      }
    }
  }
  if (readOnly) handle = (await ctx.handle()) ?? handle;
  await ctx.loadNow(handle);
}
