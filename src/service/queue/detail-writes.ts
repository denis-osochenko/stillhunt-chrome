/** What the queue does for changes to My details only (my-details HLD §6). */
import {
  runOp,
  type DetailOptions,
  type TrackerBackend,
  type WriteOp,
} from "@/backends/types";
import type { TrackerErrorInfo } from "@/errors";
import {
  freedName,
  listWith,
  removedAt,
  type DetailResult,
  type RemovedDetail,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import type { TrackerSnapshot } from "../contract/snapshot";
import type { QueueEntry, WriteQueue } from "./queue";
import type { ServiceStores } from "../stores";

export interface DetailContext {
  queue: WriteQueue;
  stores: ServiceStores;
  deps: { now: () => number };
  awaited(id: string): boolean;
}

/** What the waiting `removal` will take out, once the changes `before` it are made. */
export function expectedRow(
  snap: TrackerSnapshot | null,
  before: readonly QueueEntry[],
  removal: WriteOp | undefined,
): RemovedDetail {
  const changes = before.flatMap(({ op }) =>
    op.type === "changeDetail" ? [op.change] : [],
  );
  const name = removal?.type === "changeDetail" ? removal.change.name : "";
  return removedAt(listWith(snap?.details, changes), name);
}

/** What a removal that had to wait compares with: it takes only the row the user saw. */
function seenBefore(ctx: DetailContext, e: QueueEntry) {
  const change = e.op.type === "changeDetail" ? e.op.change : null;
  if (change?.kind !== "remove" || change.seen === undefined) return undefined;
  const waited = change.waited === true || !ctx.awaited(e.id);
  return waited ? { value: change.seen } : undefined;
}

/** The list as last read or written, without the changes that wait. */
async function current(ctx: DetailContext): Promise<DetailResult> {
  return { details: listWith((await ctx.stores.snapshot.read())?.details) };
}

/** §6.1: keeps what a change found before its request goes out, and the row a removal takes. */
function detailOptions(ctx: DetailContext, e: QueueEntry): DetailOptions {
  return {
    tried: e.tried ?? seenBefore(ctx, e),
    sending: async (attempt) => {
      await ctx.queue.attempt(e.id, attempt);
      const { removed } = attempt;
      if (removed)
        await ctx.stores.removed.keep({
          id: e.id,
          at: ctx.deps.now(),
          ...(e.target !== undefined ? { target: e.target } : {}),
          removed,
        });
    },
  };
}

const restoreOf = (removed: RemovedDetail): WriteOp => ({
  type: "changeDetail",
  change: { kind: "restore", ...removed },
});

/**
 * §6.3: why the change cannot be queued. A waiting change takes the name it is for away from the
 * row: the page that made it had not seen that yet, and another row can have the name by then.
 */
export function nameGoes(
  op: WriteOp,
  entries: readonly QueueEntry[],
  target: string | undefined,
): TrackerErrorInfo | null {
  if (op.type !== "changeDetail" || op.change.kind === "add") return null;
  const { name } = op.change;
  const goes = entries.some(
    (e) =>
      e.target === target &&
      e.op.type === "changeDetail" &&
      fold(freedName(e.op.change) ?? "") === fold(name),
  );
  return goes
    ? {
        code: "Conflict",
        message: `“${name}” is being changed in another tab. Try again when that is saved.`,
      }
    : null;
}

/** Writes an entry. `entries` is the queue as it is now. */
export async function runEntry(
  ctx: DetailContext,
  backend: TrackerBackend,
  e: QueueEntry,
  entries: readonly QueueEntry[],
): Promise<unknown> {
  // §6.2: a removal whose Undo waits behind it is not made; the Undo sees to an earlier try.
  const undo = entries.find((x) => x.undoes?.id === e.id);
  if (undo !== undefined) {
    const { removed } = e.tried ?? {};
    if (removed) await ctx.queue.undoFinds(undo.id, restoreOf(removed));
    return current(ctx);
  }
  let { op } = e;
  if (e.undoes !== undefined && !e.undoes.found) {
    const { id } = e.undoes;
    const removed = await ctx.stores.removed.find(id, e.target, ctx.deps.now());
    if (removed === undefined) return current(ctx); // it took nothing out
    op = restoreOf(removed);
    await ctx.queue.undoFinds(e.id, op); // it may have to wait for longer than the row is kept
  }
  return runOp(backend, op, detailOptions(ctx, e));
}
