import type { TrackerErrorInfo } from "@/errors";
import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import { givenName, type DetailChange } from "@/tracker/details";
import { fold, rowKey } from "@/tracker/keys";
import { parseStatus } from "@/tracker/status";
import type { QueueEntry } from "./queue";
import type {
  FailedWrite,
  PendingWrite,
  TrackerSnapshot,
} from "../contract/snapshot";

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

/** The queued detail changes as the pages see them: a restore's row data is for the backend only. */
function toPendingDetails(entries: readonly QueueEntry[]): DetailChange[] {
  return entries.flatMap(({ op }): DetailChange[] => {
    if (op.type !== "changeDetail") return [];
    if (op.change.kind !== "restore") return [op.change];
    const change = { ...op.change };
    delete change.data;
    return [change];
  });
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
  const written = new Map<string, PendingWrite>();
  if (sameTracker)
    for (const w of prev.pending ?? []) if (w.written) written.set(w.id, w);
  for (const e of done.filter(mine))
    for (const w of toWritten(e, snap)) written.set(w.id, w);
  const ids = new Set(queued.map((e) => e.id));
  const pending = [
    ...[...written.values()].filter((w) => !ids.has(w.id)),
    ...queued.filter(mine).flatMap((e) => toPendingWrite(e, snap) ?? []),
  ];
  return {
    pendingWrites: queued.length,
    waitingWrites: queued.filter((e) => e.attempts > 0 || e.held === true)
      .length,
    pending,
    // Always an array, so an old list never survives a re-store.
    pendingDetails: toPendingDetails(queued.filter(mine)),
  };
}

/** A failed write for `entry`; null for ops that are neither row writes nor detail changes. */
export function toFailedWrite(
  entry: QueueEntry,
  error: TrackerErrorInfo,
  snap: TrackerSnapshot | null,
  at: number,
): FailedWrite | null {
  if (entry.op.type === "changeDetail") {
    const { change } = entry.op;
    const { name } = change;
    const gave = givenName(change);
    return {
      id: entry.id,
      type: "detail",
      key: fold(name),
      company: name,
      ...(gave !== null ? { gave } : {}),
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

/** The name the row of a refused rename still has; a refused new detail has no row. */
export const keptName = (f: FailedWrite): string | undefined =>
  f.gave !== undefined && f.gave !== f.company ? f.company : undefined;

/** A stored record with the shape the pages read; anything else is dropped. */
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
    // A worker that stopped midway may have recorded it before.
    const others = (await failedStore.read()).filter((f) => f.id !== w.id);
    const list = [w, ...others].slice(0, FAILED_CAP);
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
