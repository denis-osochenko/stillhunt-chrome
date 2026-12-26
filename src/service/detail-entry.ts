/** My details in the write queue: what a queued change runs as, whether it may run, and what its refusal leaves behind. */
import type { WriteOp } from "@/backends/types";
import type { TrackerErrorInfo } from "@/errors";
import type { QueueEntry } from "./queue";
import type { ServiceStores } from "./stores";

export interface Prepared {
  op: WriteOp;
  /** Why it must not run. */
  refused?: TrackerErrorInfo;
}

/**
 * Undo of a removal that was queued names its entry: once that has run, the row
 * it took out (answered to nobody) is filled in. A refused removal took nothing
 * out, and its reason answers the Undo. Without an end yet, the entry is kept.
 */
export async function withRemovedRow(
  stores: ServiceStores,
  op: WriteOp,
): Promise<Prepared> {
  if (op.type !== "detail" || op.change.kind !== "restore") return { op };
  const { removal, ...change } = op.change;
  if (removal === undefined) return { op };
  const record = (await stores.settled.read()).find((r) => r.id === removal);
  if (!record) return { op };
  return {
    op: { type: "detail", change: { ...change, ...record.removed } },
    ...(record.error ? { refused: record.error } : {}),
  };
}

/** What the drain runs for `entry`. */
export async function prepareEntry(
  stores: ServiceStores,
  entry: QueueEntry,
): Promise<Prepared> {
  if (entry.op.type !== "detail") return { op: entry.op };
  const { needs } = entry.op.change;
  if (needs !== undefined) {
    // Its row was never given the name it is addressed by: another one may have it.
    const root = (await stores.refused.read()).find((r) => r.ref === needs);
    if (root) return { op: entry.op, refused: root.error };
  }
  const { op, refused } = await withRemovedRow(stores, entry.op);
  if (refused) return { op, refused };
  return entry.unconfirmed && op.type === "detail"
    ? { op: { type: "detail", change: { ...op.change, retried: true } } }
    : { op };
}

/** Remembers a refused change that later ones may cite. Called before the entry leaves the queue. */
export async function rememberRefusal(
  stores: ServiceStores,
  entry: QueueEntry,
  error: TrackerErrorInfo,
): Promise<void> {
  if (entry.op.type !== "detail" || entry.op.change.ref === undefined) return;
  await stores.refused.append({ ref: entry.op.change.ref, error });
}
