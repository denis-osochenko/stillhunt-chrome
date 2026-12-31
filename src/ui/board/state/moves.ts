/** board HLD §8.1-8.2: moving a job to another status, and Undo of the last move. */
import type { TrackerErrorInfo } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fold } from "@/tracker/keys";
import { findLabel } from "@/tracker/labels";
import { currentLabel, formatChain, splitStatus } from "@/tracker/status";
import { labelCategory } from "@/tracker/tone";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  TrackerSchema,
  UndoRecord,
} from "@/tracker/types";
import { describeError } from "@/ui/shared/error-text";
import { newUnderFor } from "@/ui/statuses/shown-schema";
import type { storageOf } from "@/ui/storage";
import { send, type EditDeps, type Tracked } from "./edits";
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
  /** The move's in-flight entry. */
  entry: Tracked;
  /** The status the saved move added to the list; unknown for a waiting one. */
  added?: LabelDef;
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
  snapshot(): TrackerSnapshot | null;
  /** The shown schema (any-status HLD §3.4). */
  schema(): TrackerSchema | null;
}

export function createMoves(d: MoveDeps) {
  let last: LastMove | null = null;
  const reason = (company: string, e: TrackerErrorInfo): string =>
    e.code === "Conflict"
      ? d.words().movedConflict(company)
      : describeError(e).message;

  /** The name of the category a status of the list counts as; undefined when there is none. */
  const categoryName = (def: LabelDef): string | undefined =>
    labelCategory([def], d.schema()?.categories ?? [], def.label)?.name;

  /** any-status HLD §3.1: the job has the status already and only the list lacks it. */
  async function addStatus(def: LabelDef): Promise<void> {
    const outcome = await send(() =>
      d.rpc("tracker.addLabels", { defs: [def] }),
    );
    if (outcome.status === "done") {
      await d.reload();
      // Somebody else may have listed it first, under another category: the list counts.
      const listed = findLabel(def.label, d.schema()?.labels ?? []) ?? def;
      const under = categoryName(listed);
      d.toasts.push(
        `Added ${listed.label} to your statuses${under === undefined ? "" : `, under ${under}`}`,
        false,
      );
      return;
    }
    const why = describeError(outcome.error).message;
    if (outcome.status === "failed") {
      d.toasts.push(why, false);
      await d.reloadAfter(outcome.error);
      return;
    }
    d.toasts.push(
      `Not saved yet (${why}). It will be saved when the tracker is reachable again.`,
      false,
    );
    await d.reload();
  }

  /**
   * `category`: of a picked "add" row. `expected`: the chain the change started
   * from; the row's current one when omitted.
   */
  async function move(
    key: string,
    label: string,
    category?: string,
    expected?: string[],
  ): Promise<void> {
    const row = d.rowOf(key);
    if (row === undefined) return;
    const now = currentLabel(row.status);
    if (now !== undefined && fold(now) === fold(label)) {
      if (category !== undefined && !findLabel(label, d.schema()?.labels ?? []))
        await addStatus({ label, category });
      return; // PRD §7.1
    }
    const before = [...(expected ?? row.status)];
    const listed = findLabel(label, d.snapshot()?.schema?.labels ?? []);
    const newUnder = newUnderFor(d.snapshot(), d.schema(), label, category);
    const under = newUnder === undefined ? {} : { newUnder };
    const entry = d.track({
      id: d.nextId(),
      type: "setStatus",
      key,
      label,
      ...under,
      attempts: 0,
    });
    const after = d.rowOf(key)?.status ?? [label];
    const outcome = await send(() =>
      d.rpc("tracker.setStatus", {
        ref: row.ref,
        label,
        expected: before,
        ...under,
      }),
    );
    if (outcome.status === "failed") {
      d.untrack(entry);
      d.toasts.push(reason(row.company, outcome.error), false);
      await d.reloadAfter(outcome.error);
      return;
    }
    const result =
      outcome.status === "done"
        ? (outcome.result as
            { transition?: Moved; added?: LabelDef } | undefined)
        : undefined;
    const t = result?.transition;
    const added = result?.added;
    // The tracker's spelling, when it has answered.
    const took = (t && currentLabel(splitStatus(t.newCell))) || label;
    // "New" only when the status was added, or the waiting change will add it.
    const fresh =
      added ??
      (outcome.status === "queued" && category !== undefined && !listed
        ? { label, category }
        : undefined);
    const where = fresh && categoryName(fresh);
    const note =
      fresh === undefined
        ? ""
        : `, a new status${where === undefined ? "" : ` under ${where}`}`;
    const toastId = d.toasts.push(
      `Moved ${row.company} to ${took}${note}`,
      true,
    );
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
      entry,
      ...(added === undefined ? {} : { added }),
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
        d.untrack(u.entry); // its status leaves with it, before the re-read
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
      ...(u.added === undefined ? {} : { removes: u.added.label }),
      attempts: 0,
    });
    const outcome = await send(() =>
      d.rpc("tracker.undoStatus", {
        ref: d.rowOf(key)?.ref ?? u.ref,
        undo: u.undo,
        updatedOn: u.updatedOn,
        expected: u.after,
        ...(u.added === undefined ? {} : { added: u.added }),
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
