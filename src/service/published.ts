import type { TrackerErrorInfo } from "@/errors";
import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import { isDetailOp } from "@/backends/ops/detail-ops";
import { rowKey } from "@/tracker/keys";
import { parseStatus } from "@/tracker/status";
import type { QueueEntry } from "./queue";
import type {
  FailedWrite,
  PendingDetail,
  PendingWrite,
  TrackerSnapshot,
} from "./contract/snapshot";

/** board HLD §8.4: at most this many failed writes are kept. */
export const FAILED_CAP = 10;

/**
 * The queue entry as the pages see it; null for ops that are not row writes.
 * `snap` is the stored snapshot: it supplies the label definitions and the
 * row chain an `undoStatus` needs for `previous`.
 */
export function toPendingWrite(
  entry: QueueEntry,
  snap: TrackerSnapshot | null,
): PendingWrite | null {
  const { id, attempts, op } = entry;
  const held = entry.held === true ? ({ held: true } as const) : {};
  switch (op.type) {
    case "setStatus":
      return {
        id,
        type: "setStatus",
        key: op.ref.key,
        label: op.label,
        attempts,
        ...held,
      };
    case "updateCells":
      return {
        id,
        type: "updateCells",
        key: op.ref.key,
        changes: op.changes,
        attempts,
        ...held,
      };
    case "insertRow":
      return {
        id,
        type: "insertRow",
        key: rowKey(op.fields.company, op.fields.title),
        fields: op.fields,
        attempts,
        ...held,
      };
    case "undoStatus": {
      const labels = snap?.schema?.labels ?? [];
      const previous =
        op.undo.kind === "restore"
          ? parseStatus(op.undo.previousCell, labels).chain
          : (
              snap?.rows.find((r) => r.ref.key === op.ref.key)?.status ?? []
            ).slice(0, -1);
      return {
        id,
        type: "undoStatus",
        key: op.ref.key,
        previous,
        updatedOn: op.updatedOn,
        attempts,
        ...held,
      };
    }
    default:
      return null;
  }
}

/** A queued change to My details as the pages see it (my-details HLD §2); null for other ops. A stored row never leaves the worker. */
export function toPendingDetail({ id, op }: QueueEntry): PendingDetail | null {
  if (!isDetailOp(op)) return null;
  if (op.type !== "restoreDetail") return { id, change: op };
  const { type, name, value, after } = op;
  return { id, change: { type, name, value, after } };
}

/**
 * What the pages see of the queue, written entries first: those `prev` lists as
 * `written`, those of this drain (`done`), then the entries that wait.
 */
function listed<T extends { id: string; written?: true }>(
  prev: readonly T[],
  done: readonly T[],
  queued: readonly T[],
  ids: ReadonlySet<string>,
): T[] {
  const written = new Map<string, T>();
  for (const w of prev) if (w.written) written.set(w.id, w);
  for (const w of done) written.set(w.id, { ...w, written: true });
  return [...[...written.values()].filter((w) => !ids.has(w.id)), ...queued];
}

/** An entry written in this drain, as the pages see it: `written`, never `held`. */
function toWritten(e: QueueEntry, snap: TrackerSnapshot): PendingWrite[] {
  const w = toPendingWrite(e, snap);
  if (w === null) return [];
  delete w.held;
  return [w];
}

/**
 * The queue part of a snapshot. Written entries (`done` of this call, and those
 * `prev` already lists as `written` when it is for the same tracker) stay in
 * `pending` and `pendingDetails` before the queue's entries until a load succeeds (`prev` null);
 * they are not queue entries, so the counts leave them out.
 */
export function publishedQueue(
  snap: TrackerSnapshot,
  queued: readonly QueueEntry[],
  done: readonly QueueEntry[],
  current: string | undefined,
  prev: TrackerSnapshot | null,
): Pick<
  TrackerSnapshot,
  "pendingWrites" | "waitingWrites" | "pending" | "pendingDetails"
> {
  const mine = (e: QueueEntry): boolean =>
    e.target === undefined || current === undefined || e.target === current;
  const sameTracker =
    prev !== null &&
    prev.backend === snap.backend &&
    prev.source?.id === snap.source?.id;
  const ids = new Set(queued.map((e) => e.id));
  const wrote = done.filter(mine);
  const waiting = queued.filter(mine);
  return {
    pendingWrites: queued.length,
    waitingWrites: queued.filter((e) => e.attempts > 0 || e.held === true)
      .length,
    pending: listed<PendingWrite>(
      sameTracker ? (prev.pending ?? []) : [],
      wrote.flatMap((e) => toWritten(e, snap)),
      waiting.flatMap((e) => toPendingWrite(e, snap) ?? []),
      ids,
    ),
    pendingDetails: listed<PendingDetail>(
      sameTracker ? (prev.pendingDetails ?? []) : [],
      wrote.flatMap((e) => toPendingDetail(e) ?? []),
      waiting.flatMap((e) => toPendingDetail(e) ?? []),
      ids,
    ),
  };
}

/** A failed write for `entry`; null for ops that are neither row writes nor changes to My details. */
export function toFailedWrite(
  entry: QueueEntry,
  error: TrackerErrorInfo,
  snap: TrackerSnapshot | null,
  at: number,
): FailedWrite | null {
  if (isDetailOp(entry.op)) {
    const { name } = entry.op;
    return {
      id: entry.id,
      type: "detail",
      key: name,
      company: name,
      error,
      at,
    };
  }
  const p = toPendingWrite(entry, snap);
  if (p === null) return null;
  const company =
    entry.op.type === "insertRow"
      ? entry.op.fields.company
      : (snap?.rows.find((r) => r.ref.key === p.key)?.company ?? "");
  return { id: p.id, type: p.type, key: p.key, company, error, at };
}

/** A stored record with the shape the board reads; anything else is dropped. */
export function isFailedWrite(v: unknown): v is FailedWrite {
  if (typeof v !== "object" || v === null) return false;
  const { id, type, key, company, error, at } = v as Record<string, unknown>;
  return (
    typeof id === "string" &&
    typeof type === "string" &&
    typeof key === "string" &&
    typeof company === "string" &&
    typeof at === "number" &&
    typeof error === "object" &&
    error !== null &&
    typeof (error as { code?: unknown }).code === "string"
  );
}

/** `sh:failed` in storage.local: newest first, capped. */
export const failedStore = {
  async read(): Promise<FailedWrite[]> {
    const v = await readKey<unknown>("local", STORAGE_KEYS.failed);
    return Array.isArray(v) ? v.filter(isFailedWrite) : [];
  },
  async append(w: FailedWrite): Promise<void> {
    const list = [w, ...(await failedStore.read())].slice(0, FAILED_CAP);
    await writeKey("local", STORAGE_KEYS.failed, list);
  },
  async ack(ids: string[]): Promise<void> {
    const list = await failedStore.read();
    const kept = list.filter((w) => !ids.includes(w.id));
    if (kept.length !== list.length)
      await writeKey("local", STORAGE_KEYS.failed, kept);
  },
  clear(): Promise<void> {
    return removeKey("local", STORAGE_KEYS.failed);
  },
};
