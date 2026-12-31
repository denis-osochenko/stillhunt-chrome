/** board HLD §8.1-8.2: moving a job to another status, and Undo of the last move. */
import type { TrackerErrorInfo } from "@/errors";
import { fold } from "@/tracker/keys";
import { currentLabel, formatChain, splitStatus } from "@/tracker/status";
import type { LocalDate, RowRef, UndoRecord } from "@/tracker/types";
import { describeError } from "@/ui/shared/error-text";
import type { storageOf } from "@/ui/storage";
import { send, type EditDeps } from "./edits";
import type { createToasts } from "./toast-queue.svelte";

/** What Undo needs about the last move (board HLD §8.2). */
interface LastMove {
  toast: number;
  company: string;
  key: string;
  ref: RowRef;
  /** The queue entry id of a move that is still waiting; undefined once saved. */
  id?: string;
  undo: UndoRecord;
  before: string[];
  after: string[];
  updatedOn: LocalDate | "";
}

type Moved = { newCell: string; undo: UndoRecord };

/** What the moves need from the controller. */
export interface MoveDeps extends Pick<
  EditDeps,
  "rpc" | "rowOf" | "nextId" | "track" | "untrack" | "reload" | "reloadAfter"
> {
  /** Hides a queue entry that Undo cancelled. */
  cancel(id: string): void;
  toasts: ReturnType<typeof createToasts>;
  keyNow(key: string): string;
  /** The texts for the tracker's storage, which can change. */
  words(): ReturnType<typeof storageOf>["words"];
}

export function createMoves(d: MoveDeps) {
  let last: LastMove | null = null;
  const reason = (company: string, e: TrackerErrorInfo): string =>
    e.code === "Conflict"
      ? d.words().movedConflict(company)
      : describeError(e).message;

  async function move(key: string, label: string): Promise<void> {
    const row = d.rowOf(key);
    if (row === undefined) return;
    const now = currentLabel(row.status);
    if (now !== undefined && fold(now) === fold(label)) return; // PRD §7.1
    const before = [...row.status];
    const entry = d.track({
      id: d.nextId(),
      type: "setStatus",
      key,
      label,
      attempts: 0,
    });
    const after = d.rowOf(key)?.status ?? [label];
    const outcome = await send(() =>
      d.rpc("tracker.setStatus", { ref: row.ref, label, expected: before }),
    );
    if (outcome.status === "failed") {
      d.untrack(entry);
      d.toasts.push(reason(row.company, outcome.error), false);
      await d.reloadAfter(outcome.error);
      return;
    }
    const t =
      outcome.status === "done"
        ? (outcome.result as { transition?: Moved } | undefined)?.transition
        : undefined;
    const toastId = d.toasts.push(`Moved ${row.company} to ${label}`, true);
    last = {
      toast: toastId,
      company: row.company,
      key,
      ref: row.ref,
      ...(outcome.status === "queued" ? { id: outcome.id } : {}),
      undo: t?.undo ?? { kind: "restore", previousCell: formatChain(before) },
      before,
      after: t ? splitStatus(t.newCell) : after,
      updatedOn: row.updatedOn ?? "",
    };
    entry.settled = true;
    await d.reload();
  }

  async function undo(): Promise<void> {
    const u = last;
    if (u === null) return;
    last = null;
    if (!d.toasts.list.some((t) => t.id === u.toast)) return; // its message timed out
    d.toasts.dismiss(u.toast);
    if (u.id !== undefined) {
      const answer = await d
        .rpc("tracker.cancelPending", { id: u.id })
        .catch(() => "notFound" as const);
      if (answer === "cancelled") {
        d.cancel(u.id);
        await d.reload();
        return;
      }
    }
    const key = d.keyNow(u.key);
    const entry = d.track({
      id: d.nextId(),
      type: "undoStatus",
      key,
      previous: u.before,
      updatedOn: u.updatedOn,
      attempts: 0,
    });
    const outcome = await send(() =>
      d.rpc("tracker.undoStatus", {
        ref: d.rowOf(key)?.ref ?? u.ref,
        undo: u.undo,
        updatedOn: u.updatedOn,
        expected: u.after,
      }),
    );
    if (outcome.status === "failed") {
      d.untrack(entry);
      d.toasts.push(reason(u.company, outcome.error), false);
      await d.reloadAfter(outcome.error);
      return;
    }
    entry.settled = true;
    await d.reload();
  }

  return { move, undo };
}
