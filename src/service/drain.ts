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
import type { QueueEntry, WriteQueue } from "./queue";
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
  /** board HLD §8.4: settles `failed`; records it in `sh:failed` when no caller waits for the entry. */
  fail(entry: QueueEntry, error: TrackerErrorInfo): Promise<void>;
  /** board HLD §8.4: stores the snapshot with the current `pending` and `failed`. */
  publishNow(): Promise<void>;
}

/**
 * Runs persisted entries in order. Stops at the first retryable failure: that
 * entry stays (attempts bumped, or held when the try sent no request) and it
 * and every later entry report `queued`; the later ones are held.
 * Reloads the snapshot once afterwards if there was anything to run.
 */
export async function runDrain(ctx: DrainContext): Promise<void> {
  const entries = await ctx.queue.load();
  if (entries.length === 0) return;
  let handle = await ctx.handle();
  if (handle === null) {
    for (const e of entries)
      ctx.settle(e.id, {
        status: "queued",
        error: NOT_CONFIGURED,
        id: e.id,
      });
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
      await ctx.fail(e, SWITCHED);
      await ctx.publishNow();
      continue;
    }
    if (readOnly) {
      await ctx.queue.remove(e.id);
      await ctx.fail(e, READ_ONLY_ERROR);
      await ctx.publishNow();
      continue;
    }
    if (blocked) {
      // Waits behind the failed entry: not being written, so "waiting", not "saving".
      await ctx.queue.hold(e.id);
      ctx.settle(e.id, { status: "queued", error: blocked, id: e.id });
      continue;
    }
    try {
      const result = await runOp(handle.backend, e.op);
      await ctx.queue.remove(e.id);
      // HLD §6.1: new labels need colour rules; a failure here is not the write's.
      if (e.op.type === "addLabels") await ctx.formatQuietly(handle);
      ctx.settle(e.id, { status: "done", result: result ?? null });
      // No publish: the snapshot keeps the entry as pending until the final
      // `loadNow`, so the overlay never drops while the rows are still old.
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
        // A try that sent no request (signed out) is not an attempt.
        (e.attempts >= MAX_ATTEMPTS && !isUnsent(err)) ||
        ctx.deps.now() - e.createdAt > MAX_ENTRY_AGE_MS;
      if (retryable && !exhausted) {
        if (isUnsent(err)) await ctx.queue.hold(e.id);
        else await ctx.queue.bump(e.id);
        blocked = error;
        ctx.settle(e.id, { status: "queued", error, id: e.id });
        await ctx.publishNow();
      } else {
        // Counted when a retryable failure ends at the cap; the snapshot reports it.
        if (retryable) await ctx.queue.drop(e.id);
        else await ctx.queue.remove(e.id);
        await ctx.fail(e, error);
        await ctx.publishNow();
      }
    }
  }
  if (readOnly) handle = (await ctx.handle()) ?? handle;
  await ctx.loadNow(handle);
}
