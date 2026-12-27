/**
 * my-details HLD §5: detail changes that build on an earlier one. A page sends its
 * changes without waiting for answers, so one may need another that is not written:
 * the value of a detail whose new name is refused, or the Undo of a removal.
 */
import type { RemovedDetail } from "@/tracker/details";
import type { WriteOp } from "@/backends/types";
import type { TrackerErrorInfo } from "@/errors";
import type { QueueEntry } from "./queue";

const linksOf = (op: WriteOp): { ref?: string; needs?: string } =>
  op.type === "changeDetail" ? op : {};

/** What a removal that was sent, and may have been written, took out. */
const triedOf = (op: WriteOp) =>
  op.type === "changeDetail" && op.change.kind === "remove"
    ? op.change.tried
    : undefined;

/** The entry's change builds on the other's. */
export function needsEntry(e: QueueEntry, other: QueueEntry): boolean {
  const { needs } = linksOf(e.op);
  return needs !== undefined && needs === linksOf(other.op).ref;
}

/** The queued Undo of a removal that is still queued itself. */
export function undoOf(
  e: QueueEntry,
  entries: readonly QueueEntry[],
): QueueEntry | undefined {
  if (e.op.type !== "changeDetail" || e.op.change.kind !== "remove")
    return undefined;
  return entries.find(
    (o) =>
      o.op.type === "changeDetail" &&
      o.op.change.kind === "restore" &&
      needsEntry(o, e),
  );
}

/**
 * What stands for a queued removal and its Undo together: a restore that puts the row
 * back only if the removal took it out. Null when the removal was never sent: nothing to write.
 */
export function undoOfSent(removal: WriteOp, undo: WriteOp): WriteOp | null {
  const tried = triedOf(removal);
  return tried && undo.type === "changeDetail"
    ? { ...undo, change: { kind: "restore", ...tried } }
    : null;
}

/** What became of the changes this worker ran, by their `ref`, for the ones that need them. */
export class DetailLinks {
  private readonly refused = new Map<string, TrackerErrorInfo>();
  /** `rows`: only when the removal may not have been written, as in `DetailChange`. */
  private readonly removed = new Map<
    string,
    { detail: RemovedDetail; rows?: number }
  >();

  /** Why the op must not run: the change it needs was refused. */
  refusal(op: WriteOp): TrackerErrorInfo | undefined {
    const { needs } = linksOf(op);
    return needs === undefined ? undefined : this.refused.get(needs);
  }

  /** The entry is not written; true when the changes that need it must not be either. */
  refuse(e: QueueEntry, error: TrackerErrorInfo): boolean {
    const { ref } = linksOf(e.op);
    // An earlier try may have been written without an answer, and is then what refuses this one.
    const maybeWritten =
      e.attempts > 0 &&
      (error.code === "Duplicate" || error.code === "RowNotFound");
    if (ref === undefined || maybeWritten) return false;
    const tried = triedOf(e.op);
    if (tried) {
      this.removed.set(ref, tried); // given up on, but its row may be gone: Undo finds out
      return false;
    }
    this.refused.set(ref, error);
    return true;
  }

  /** Keeps the row a removal took out. */
  done(op: WriteOp, result: unknown): void {
    if (op.type !== "changeDetail" || op.change.kind !== "remove") return;
    if (op.ref !== undefined && result !== null && result !== undefined)
      this.removed.set(op.ref, { detail: result as RemovedDetail });
  }

  /** The op as it runs: an Undo sent before the removal's answer gets the whole row. */
  complete(op: WriteOp): WriteOp {
    if (op.type !== "changeDetail" || op.change.kind !== "restore") return op;
    const known =
      op.needs === undefined ? undefined : this.removed.get(op.needs);
    return known ? { ...op, change: { ...op.change, ...known } } : op;
  }
}
