import type { TrackerErrorInfo } from "@/errors";
import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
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

/** An entry written in this drain, as the pages see it: `written`, never `held`. */
function toWritten(e: QueueEntry, snap: TrackerSnapshot): PendingWrite[] {
  const w = toPendingWrite(e, snap);
  if (w === null) return [];
  const written = { ...w, written: true } as PendingWrite;
  delete written.held;
  return [written];
}

/** A queued detail change as Settings and the popup see it; null for the other ops (my-details HLD §5). */
function toPendingDetail(e: QueueEntry): PendingDetail | null {
  return e.op.type === "changeDetail"
    ? { id: e.id, change: e.op.change }
    : null;
}

/**
 * The queue part of a snapshot. Written entries (`done` of this call, and those
 * `prev` already lists as `written` when it is for the same tracker) stay in
 * `pending` before the queue's entries until a load succeeds (`prev` null);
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
  const merged = <W extends { id: string; written?: true }>(
    before: readonly W[] | undefined,
    now: W[],
    waiting: W[],
  ): W[] => {
    const written = new Map<string, W>();
    if (sameTracker)
      for (const w of before ?? []) if (w.written) written.set(w.id, w);
    for (const w of now) written.set(w.id, w);
    return [...[...written.values()].filter((w) => !ids.has(w.id)), ...waiting];
  };
  const pending = merged(
    prev?.pending,
    done.filter(mine).flatMap((e) => toWritten(e, snap)),
    queued.filter(mine).flatMap((e) => toPendingWrite(e, snap) ?? []),
  );
  const pendingDetails = merged(
    prev?.pendingDetails,
    done.filter(mine).flatMap((e) => {
      const d = toPendingDetail(e);
      return d ? [{ ...d, written: true as const }] : [];
    }),
    queued.filter(mine).flatMap((e) => toPendingDetail(e) ?? []),
  );
  return {
    pendingWrites: queued.length,
    waitingWrites: queued.filter((e) => e.attempts > 0 || e.held === true)
      .length,
    pending,
    pendingDetails,
  };
}

/** A failed write for `entry`; null for ops that are not row writes. */
export function toFailedWrite(
  entry: QueueEntry,
  error: TrackerErrorInfo,
  snap: TrackerSnapshot | null,
  at: number,
): FailedWrite | null {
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
