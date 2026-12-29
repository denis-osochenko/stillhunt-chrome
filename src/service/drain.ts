import {
  RETRYABLE,
  isUnsent,
  toErrorInfo,
  type TrackerErrorInfo,
} from "@/errors";
import { isDetailOp, type DetailContext } from "@/backends/ops/detail-ops";
import { runOp } from "@/backends/types";
import { READ_ONLY_ERROR, demoteIfViewOnly, type Access } from "./access";
import { configKey } from "./backend-config";
import {
  MAX_ATTEMPTS,
  MAX_ENTRY_AGE_MS,
  NOT_CONFIGURED,
  SWITCHED,
  type WriteOutcome,
} from "./contract/outcomes";
import type { QueueEntry, WriteQueue } from "./queue";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { ServiceStores } from "./stores";
import type { BackendHandle, TrackerServiceDeps } from "./types";

/** What `runDrain` needs from the service. */
export interface DrainContext {
  queue: WriteQueue;
  deps: TrackerServiceDeps;
  /** The resolved storage seam (`deps.stores` may be unset); use this one. */
  stores: ServiceStores;
  handle(): Promise<BackendHandle | null>;
  access(): Promise<Access>;
  settle(id: string, outcome: WriteOutcome): void;
  /** `done`: entries written in this drain; a failed reload keeps them in `pending` (old rows). */
  loadNow(
    handle: BackendHandle | null,
    done?: readonly QueueEntry[],
  ): Promise<TrackerSnapshot>;
  /** board HLD §8.4: settles `failed`; records it in `sh:failed` when no caller waits for the entry. */
  fail(entry: QueueEntry, error: TrackerErrorInfo): Promise<void>;
  /**
   * board HLD §8.4: stores the snapshot with the current `pending` and `failed`.
   * `done` (written in this drain, rows not yet reloaded) is listed first.
   */
  publishNow(done?: readonly QueueEntry[]): Promise<void>;
}

/** Formatting is cosmetic; load's format-on-load retries a failure. */
export async function formatQuietly(handle: BackendHandle): Promise<void> {
  try {
    await handle.backend.ensureFormatting();
  } catch (e) {
    console.warn("Could not update the tracker formatting", e);
  }
}

/** Ends an entry that will not be retried: `remove` (refused, switched) or `drop` (counted at the cap). */
async function discard(
  ctx: DrainContext,
  e: QueueEntry,
  error: TrackerErrorInfo,
  how: "remove" | "drop",
  done: readonly QueueEntry[],
): Promise<void> {
  if (how === "drop") await ctx.queue.drop(e.id);
  else await ctx.queue.remove(e.id);
  await ctx.fail(e, error);
  await ctx.publishNow(done);
}

/** my-details HLD D5, D6: what a change to My details knows of its earlier tries, and stores before it writes. */
async function detailContext(
  { stores, queue }: DrainContext,
  { id, op, target = "", started, copies }: QueueEntry,
): Promise<DetailContext> {
  const token = op.type === "removeDetail" ? op.token : null;
  return {
    started: started === true,
    ...(copies === undefined ? {} : { copies }),
    removed: token === null ? null : await stores.removed.read(token, target),
    starting: async (row, before) => {
      if (token !== null && row) await stores.removed.keep(token, target, row);
      await queue.start(id, before);
    },
  };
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
  const { config } = handle;
  const current = configKey(config);
  let blocked: TrackerErrorInfo | undefined;
  const written: QueueEntry[] = [];
  let held = false;
  let readOnly = (await ctx.access()) === "read-only";
  // Followers of a refused change to My details: null, dropped with it.
  const followers = new Map<string, QueueEntry | null>();
  for (const listed of entries) {
    const e = followers.has(listed.id) ? followers.get(listed.id) : listed;
    if (!e) continue;
    // Conflict (not NotConfigured): a tracker exists, this edit was meant for another.
    if (
      e.target !== undefined &&
      current !== undefined &&
      e.target !== current
    ) {
      await discard(ctx, e, SWITCHED, "remove", written);
      continue;
    }
    if (readOnly) {
      await discard(ctx, e, READ_ONLY_ERROR, "remove", written);
      continue;
    }
    if (blocked) {
      // Waits behind the failed entry: not being written, so "waiting", not "saving".
      await ctx.queue.hold(e.id);
      ctx.settle(e.id, { status: "queued", error: blocked, id: e.id });
      held = true;
      continue;
    }
    try {
      const result = await runOp(
        handle.backend,
        e.op,
        isDetailOp(e.op) ? await detailContext(ctx, e) : undefined,
      );
      await ctx.queue.remove(e.id);
      // Stored at once: a worker that dies from here on leaves the mark for the
      // next instance. Only the gap between the remove and this publish is open.
      written.push(e);
      await ctx.publishNow(written).catch(console.warn); // not the write's failure
      // HLD §6.1: new labels need colour rules; a failure here is not the write's.
      if (e.op.type === "addLabels") await formatQuietly(handle);
      ctx.settle(e.id, { status: "done", result: result ?? null });
    } catch (err) {
      let error = toErrorInfo(err);
      // add-page HLD §4.2: a refused write may mean the file became view-only.
      if (
        error.code === "Forbidden" &&
        (await demoteIfViewOnly(
          () => ctx.deps.backends.canEdit(config),
          () =>
            ctx.stores.access.write(current ?? "", "read-only", ctx.deps.now()),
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
        await ctx.publishNow(written);
      } else {
        // Before the entry leaves the queue: a worker that stops in between refuses it again.
        const { dropped, changed } = isDetailOp(e.op)
          ? await ctx.queue.refuse(e, e.op)
          : { dropped: [], changed: [] };
        for (const c of changed) followers.set(c.id, c);
        for (const d of dropped) followers.set(d.id, null);
        // Counted when a retryable failure ends at the cap; the snapshot reports it.
        await discard(ctx, e, error, retryable ? "drop" : "remove", written);
        for (const d of dropped) await ctx.fail(d, error);
      }
    }
  }
  if (held) await ctx.publishNow(written);
  if (readOnly) handle = (await ctx.handle()) ?? handle;
  await ctx.loadNow(handle, written);
}
