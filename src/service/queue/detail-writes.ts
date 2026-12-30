/** What the queue does for changes to My details only (my-details HLD §6). */
import type { TrackerErrorInfo } from "@/errors";
import {
  runOp,
  type DetailOptions,
  type TrackerBackend,
  type WriteOp,
} from "@/backends/types";
import {
  listWith,
  removedAt,
  type DetailResult,
  type RemovedDetail,
} from "@/tracker/details";
import type { TrackerSnapshot } from "../contract/snapshot";
import type { QueueEntry, WriteQueue } from "./queue";
import type { ServiceStores } from "../stores";

export interface DetailContext {
  queue: WriteQueue;
  stores: ServiceStores;
  deps: { now: () => number };
}

/** Why a change ended unwritten, for the changes that build on it. */
export interface Refusal {
  error: TrackerErrorInfo;
  /** The name its row keeps; absent when there is no such row. */
  kept?: string | undefined;
}

export const refusalOf = (op: WriteOp, error: TrackerErrorInfo): Refusal => ({
  error,
  kept:
    op.type === "changeDetail" && op.change.kind === "set"
      ? op.change.name
      : undefined,
});

/** The same change for the name the row kept. */
export const readdressed = (op: WriteOp, name: string): WriteOp =>
  op.type === "changeDetail" ? { ...op, change: { ...op.change, name } } : op;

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

/** The list as last read or written, without the changes that wait. */
async function current(ctx: DetailContext): Promise<DetailResult> {
  return { details: listWith((await ctx.stores.snapshot.read())?.details) };
}

/** §6.1: keeps what a change found before its request goes out, and the row a removal takes. */
function detailOptions(ctx: DetailContext, e: QueueEntry): DetailOptions {
  return {
    tried: e.tried,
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

/** Writes an entry. `entries` is the queue as it is now. */
export async function runEntry(
  ctx: DetailContext,
  backend: TrackerBackend,
  e: QueueEntry,
  entries: readonly QueueEntry[],
): Promise<unknown> {
  // §6.2: a removal whose Undo waits behind it is not made; the Undo sees to an earlier try.
  if (entries.some((x) => x.undoes?.id === e.id)) return current(ctx);
  let { op } = e;
  if (e.undoes !== undefined && !e.undoes.found) {
    const { id } = e.undoes;
    const removed = await ctx.stores.removed.find(id, e.target, ctx.deps.now());
    if (removed === undefined) return current(ctx); // it took nothing out
    op = { type: "changeDetail", change: { kind: "restore", ...removed } };
  }
  return runOp(backend, op, detailOptions(ctx, e));
}
