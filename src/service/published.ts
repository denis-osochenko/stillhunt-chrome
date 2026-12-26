import type { TrackerErrorInfo } from "@/errors";
import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import { rowKey } from "@/tracker/keys";
import { parseStatus } from "@/tracker/status";
import type { QueueEntry } from "./queue";
import type { RemovedDetail } from "@/tracker/details";
import type {
  FailedWrite,
  PendingDetail,
  PendingWrite,
  SettledDetail,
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

function toPendingDetail(e: QueueEntry): PendingDetail[] {
  return e.op.type === "detail" ? [{ id: e.id, change: e.op.change }] : [];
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
  const writtenDetails = new Map<string, PendingDetail>();
  if (sameTracker)
    for (const d of prev.pendingDetails ?? [])
      if (d.written) writtenDetails.set(d.id, d);
  for (const d of done.filter(mine).flatMap(toPendingDetail))
    writtenDetails.set(d.id, { ...d, written: true });
  const pendingDetails = [
    ...[...writtenDetails.values()].filter((d) => !ids.has(d.id)),
    ...queued.filter(mine).flatMap(toPendingDetail),
  ];
  const pending = [
    ...[...written.values()].filter((w) => !ids.has(w.id)),
    ...queued.filter(mine).flatMap((e) => toPendingWrite(e, snap) ?? []),
  ];
  return {
    pendingWrites: queued.length,
    waitingWrites: queued.filter((e) => e.attempts > 0 || e.held === true)
      .length,
    pending,
    ...(pendingDetails.length > 0 ? { pendingDetails } : {}),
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
  /** Also forgets how My details changes ended: both belong to the queue's tracker. */
  async clear(): Promise<void> {
    await removeKey("local", STORAGE_KEYS.failed);
    await removeKey("local", STORAGE_KEYS.settled);
    await removeKey("local", STORAGE_KEYS.refused);
  },
};

/** At most this many ended My details changes are kept. */
export const SETTLED_CAP = 20;

/** A stored end of a change; `removed` is the row a removal took out, for a later Undo. */
export type SettledRecord = SettledDetail & { removed?: RemovedDetail };

/** A record without its removed row: all that a page is told, and all an older removal keeps. */
export const toSettled = ({ id, error }: SettledRecord): SettledDetail => ({
  id,
  ...(error ? { error } : {}),
});

/** `sh:settled` in storage.local: newest first, capped; one removed row, the latest, is kept. */
export const settledStore = {
  async read(): Promise<SettledRecord[]> {
    const v = await readKey<unknown>("local", STORAGE_KEYS.settled);
    return Array.isArray(v)
      ? v.filter(
          (r): r is SettledRecord =>
            typeof (r as { id?: unknown } | null)?.id === "string",
        )
      : [];
  },
  async append(record: SettledRecord): Promise<void> {
    let older = await settledStore.read();
    if (record.removed) older = older.map(toSettled);
    const list = [record, ...older].slice(0, SETTLED_CAP);
    await writeKey("local", STORAGE_KEYS.settled, list);
  },
};

/** At most this many refused naming changes are remembered. */
export const REFUSED_CAP = 50;

export interface RefusedChange {
  /** The `ref` of the refused change. */
  ref: string;
  error: TrackerErrorInfo;
}

/** `sh:refused` in storage.local, newest first: what a change that cites one of these is refused with. */
export const refusedStore = {
  async read(): Promise<RefusedChange[]> {
    const v = await readKey<unknown>("local", STORAGE_KEYS.refused);
    return Array.isArray(v)
      ? v.filter(
          (r): r is RefusedChange =>
            typeof (r as { ref?: unknown } | null)?.ref === "string",
        )
      : [];
  },
  async append(record: RefusedChange): Promise<void> {
    const list = [record, ...(await refusedStore.read())];
    await writeKey("local", STORAGE_KEYS.refused, list.slice(0, REFUSED_CAP));
  },
};
