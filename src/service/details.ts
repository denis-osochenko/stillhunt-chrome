/** The service's part of My details (my-details HLD §5, §7): what the snapshot says about waiting and failed changes, and the rows Undo restores. */
import type { RemovedLog, WriteOp } from "@/backends/types";
import type { TrackerErrorInfo } from "@/errors";
import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import {
  sameDetail,
  type DetailOp,
  type RemovedDetail,
} from "@/tracker/details";
import type { FailedDetail, PendingDetail } from "./contract/snapshot";
import { createFailedStore, isFailure } from "./failed-store";
import type { QueueEntry } from "./queue";

const DETAIL_OPS: ReadonlySet<string> = new Set<DetailOp["type"]>([
  "setDetail",
  "renameDetail",
  "addDetail",
  "removeDetail",
  "restoreDetail",
]);

export const isDetailOp = (op: WriteOp): op is DetailOp =>
  DETAIL_OPS.has(op.type);

const nameOf = (op: DetailOp): string =>
  op.type === "restoreDetail" ? op.row.name : op.name;

/** The queue entry as the pages see it; null for a write that is not about the details. */
export function toPendingDetail({ id, op }: QueueEntry): PendingDetail | null {
  if (!isDetailOp(op)) return null;
  if (op.type !== "restoreDetail" || op.row.data === undefined)
    return { id, op };
  // Only the worker needs the copy of the cells.
  const row = { ...op.row };
  delete row.data;
  return { id, op: { ...op, row } };
}

export function toFailedDetail(
  { id, op }: QueueEntry,
  error: TrackerErrorInfo,
  at: number,
): FailedDetail | null {
  return isDetailOp(op) ? { id, name: nameOf(op), error, at } : null;
}

/**
 * The later entries that count on the name `refused` would have made or put back: they would now
 * change another row that has that name, or none (my-details HLD §3). A chain of
 * renames is followed.
 */
export function dependentChanges(
  refused: QueueEntry,
  later: readonly QueueEntry[],
): QueueEntry[] {
  const made = (op: WriteOp): string[] =>
    op.type === "addDetail"
      ? [op.name]
      : op.type === "renameDetail"
        ? [op.to]
        : op.type === "restoreDetail"
          ? [op.row.name]
          : [];
  const names = made(refused.op);
  const out: QueueEntry[] = [];
  for (const e of later) {
    if (
      names.length === 0 ||
      !isDetailOp(e.op) ||
      e.op.type === "addDetail" ||
      e.op.type === "restoreDetail"
    )
      continue;
    const name = e.op.name;
    if (!names.some((n) => sameDetail(n, name))) continue;
    out.push(e);
    names.push(...made(e.op));
  }
  return out;
}

export const failedDetailStore = createFailedStore<FailedDetail>(
  STORAGE_KEYS.failedDetails,
  (v): v is FailedDetail => isFailure(v, ["name"]),
);

/** Undo is offered for the last removal only; a few more cover a second window. */
const REMOVED_CAP = 5;
interface RemovedEntry {
  id: string;
  row: RemovedDetail;
}

const readRemoved = async (): Promise<RemovedEntry[]> => {
  const v = await readKey<unknown>("local", STORAGE_KEYS.removedDetails);
  return Array.isArray(v) ? (v as RemovedEntry[]) : [];
};

/** Rows removed from the sheet, newest first, kept across a worker restart. */
export const removedDetailStore: RemovedLog & { clear(): Promise<void> } = {
  async get(id) {
    return (await readRemoved()).find((e) => e.id === id)?.row;
  },
  async keep(id, row) {
    const others = (await readRemoved()).filter((e) => e.id !== id);
    await writeKey(
      "local",
      STORAGE_KEYS.removedDetails,
      [{ id, row }, ...others].slice(0, REMOVED_CAP),
    );
  },
  clear: () => removeKey("local", STORAGE_KEYS.removedDetails),
};
