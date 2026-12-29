import type { TrackerErrorInfo } from "@/errors";
import { STORAGE_KEYS } from "@/platform/storage";
import { rowKey } from "@/tracker/keys";
import { parseStatus } from "@/tracker/status";
import { toPendingDetail } from "./details";
import { createFailedStore, isFailure } from "./failed-store";
import type { QueueEntry } from "./queue";
import type {
  FailedWrite,
  PendingWrite,
  TrackerSnapshot,
} from "./contract/snapshot";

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

/**
 * One list of the snapshot: what is written but not loaded yet (`carried` from the
 * snapshot before, then `done`; `written`, never `held`), then what is queued.
 */
function overlay<T extends { id: string; held?: true; written?: true }>(
  carried: readonly T[] | undefined,
  done: readonly QueueEntry[],
  queued: readonly QueueEntry[],
  show: (e: QueueEntry) => T | null,
): T[] {
  const written = new Map<string, T>();
  for (const w of carried ?? []) if (w.written) written.set(w.id, w);
  for (const e of done) {
    const w = show(e);
    if (w === null) continue;
    const mark: T = { ...w, written: true };
    delete mark.held;
    written.set(w.id, mark);
  }
  const ids = new Set(queued.map((e) => e.id));
  return [
    ...[...written.values()].filter((w) => !ids.has(w.id)),
    ...queued.flatMap((e) => show(e) ?? []),
  ];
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
  const carried = sameTracker ? prev : null;
  const ours = queued.filter(mine);
  const written = done.filter(mine);
  return {
    pendingWrites: queued.length,
    waitingWrites: queued.filter((e) => e.attempts > 0 || e.held === true)
      .length,
    pending: overlay(carried?.pending, written, ours, (e) =>
      toPendingWrite(e, snap),
    ),
    pendingDetails: overlay(
      carried?.pendingDetails,
      written,
      ours,
      toPendingDetail,
    ),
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
export const isFailedWrite = (v: unknown): v is FailedWrite =>
  isFailure(v, ["type", "key", "company"]);

/** `sh:failed` in storage.local. */
export const failedStore = createFailedStore<FailedWrite>(
  STORAGE_KEYS.failed,
  isFailedWrite,
);
