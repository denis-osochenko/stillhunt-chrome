/** My details writes as the service publishes and records them (my-details HLD §6.2), and the row kept for Undo (§6.3). */
import type { TrackerErrorInfo } from "@/errors";
import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import type { DetailChange, RemovedDetail } from "@/tracker/details";
import { fold } from "@/tracker/keys";
import type { QueueEntry } from "./queue";
import type { FailedWrite, PendingDetail } from "./contract/snapshot";

/** The queue entry as the pages see it; null for every other op. A removed row's cells stay in the worker. */
export function toPendingDetail(entry: QueueEntry): PendingDetail | null {
  const { id, op } = entry;
  if (op.type !== "changeDetails") return null;
  const { change } = op;
  return {
    id,
    change:
      change.kind === "restore"
        ? { kind: "restore", row: { ...change.row, cells: [] } }
        : change,
  };
}

/** A failed change nobody waits for, named by its detail. */
export function toFailedDetail(
  id: string,
  change: DetailChange,
  error: TrackerErrorInfo,
  at: number,
): FailedWrite {
  const name = change.kind === "restore" ? change.row.name : change.name;
  return {
    id,
    type: "changeDetails",
    key: fold(name),
    company: name,
    error,
    at,
  };
}

/** The last removed row, for one tracker. */
export interface KeptRow {
  undoId: string;
  target: string;
  row: RemovedDetail;
}

function isKeptRow(v: unknown): v is KeptRow {
  if (typeof v !== "object" || v === null) return false;
  const { undoId, target, row } = v as Partial<KeptRow>;
  return (
    typeof undoId === "string" &&
    typeof target === "string" &&
    typeof row === "object" &&
    row !== null &&
    typeof row.name === "string" &&
    Array.isArray(row.cells)
  );
}

/** `sh:removedDetail` in storage.local: one row at most. */
export const removedDetailStore = {
  async read(): Promise<KeptRow | null> {
    const v = await readKey<unknown>("local", STORAGE_KEYS.removedDetail);
    return isKeptRow(v) ? v : null;
  },
  write(kept: KeptRow): Promise<void> {
    return writeKey("local", STORAGE_KEYS.removedDetail, kept);
  },
  clear(): Promise<void> {
    return removeKey("local", STORAGE_KEYS.removedDetail);
  },
};

/**
 * After a `changeDetails` entry ran: a removal keeps its row (`result`), any
 * other change forgets the last one. A storage failure does not fail the write.
 */
export async function keepRemoved(
  store: typeof removedDetailStore,
  entry: QueueEntry,
  result: unknown,
): Promise<void> {
  if (entry.op.type !== "changeDetails") return;
  const { change } = entry.op;
  try {
    if (change.kind === "remove" && result)
      await store.write({
        undoId: change.undoId,
        target: entry.target ?? "",
        row: result as RemovedDetail,
      });
    else await store.clear();
  } catch (e) {
    console.warn("Could not keep the removed detail for Undo", e);
  }
}
