/** Remove and Undo in the My details section (my-details LLD §8.2). */
/* eslint-disable svelte/prefer-svelte-reactivity -- the map is plain bookkeeping; what shows is $state */
import type { PendingDetail } from "@/service/contract/snapshot";
import {
  removedAt,
  type Detail,
  type DetailChange,
  type DetailEdit,
} from "@/tracker/details";
import { accepted, refusal } from "./answers";
import { isSaved, type Row } from "./detail-rows";
import { putBackText, removedText } from "./detail-text";
import type { Sender } from "./sender";
import type { createStatusLine } from "./status-line.svelte";

/** Where the focus goes; `name` is the Name field of a row. */
export type FocusTarget =
  { at: "name"; id: number } | { at: "undo" } | { at: "add" };

/** Moves the focus after the next render; `from`: only when it is on Undo, or in that row, now. */
export type MoveFocus = (to: FocusTarget, from?: "undo" | number) => void;

/** A removal and its Undo. */
interface Removal {
  /** The worker keeps the row under it. */
  id: string;
  name: string;
  row: Row;
  /** Where the list on screen gets the row back while the Undo waits; null until the removal ran. */
  back: DetailChange | null;
  refused: boolean;
  undoing: boolean;
}

export function createRemovals(o: {
  line: ReturnType<typeof createStatusLine>;
  sender: Sender;
  focus: MoveFocus;
  list: () => readonly Detail[];
  adoptList: (next: readonly Detail[]) => void;
  showWaiting: (pending: readonly PendingDetail[]) => void;
  drop: (row: number) => void;
  bringBack: (row: Row) => void;
  /** The id of the row that shows this name. */
  named: (name: string) => number | undefined;
}) {
  const { line, sender } = o;
  let undo = $state.raw<Removal | null>(null);
  /** Rows whose removal has not run yet; the list still has their details. */
  const leaving = new Map<number, Row>();

  /** Ends the offer of an Undo that has nothing to undo. */
  function withdraw(removal: Removal, to: FocusTarget): void {
    removal.refused = true;
    if (undo !== removal) return;
    o.focus(to, "undo");
    undo = null;
  }

  function send(removal: Removal, action: number, change: DetailEdit): void {
    const { name, row } = removal;
    line.tell(action, removedText(name));
    sender.change(removal.id, change, (answer) => {
      leaving.delete(row.id);
      const ok = accepted(answer, change, o.list());
      if (ok !== null) {
        removal.back = { kind: "restore", ...removedAt(o.list(), name) };
        o.adoptList(ok.next);
        if (ok.note !== null) line.tell(action, ok.note, ok.waits);
        return;
      }
      line.withdraw(action);
      line.refuse(refusal(answer));
      const gone =
        answer.status === "failed" && answer.error.code === "RowNotFound";
      if (!gone) o.bringBack(row);
      withdraw(removal, gone ? { at: "add" } : { at: "name", id: row.id });
    });
  }

  function sendUndo(removal: Removal, action: number): void {
    sender.undo(removal.id, (answer) => {
      removal.undoing = false;
      const { back } = removal;
      if (removal.refused || back === null) return;
      const ok = accepted(answer, back, o.list());
      if (ok === null) return line.refuse(refusal(answer));
      line.tell(action, ok.note ?? putBackText(removal.name), ok.waits);
      // It may not have reached the worker: Undo stays, and the next list tells.
      if (answer.status === "lost") return;
      if (answer.status === "queued")
        o.showWaiting([{ id: answer.id, change: back }]);
      else o.adoptList(ok.next);
      if (undo !== removal) return;
      const id = o.named(back.name);
      if (id !== undefined) o.focus({ at: "name", id }, "undo");
      undo = null;
    });
  }

  return {
    get canUndo() {
      return undo !== null;
    },
    leaving: (row: number): Row | undefined => leaving.get(row),
    /** The detail is on its way out: the list on screen is without it. */
    runs: (name: string): boolean =>
      [...leaving.values()].some((r) => isSaved(r, name)),

    /** Takes out a row whose name is settled. `seen`: its value when the user asked for it. `from`: that was a while ago, in this row. */
    takeOut(row: Row, action: number, seen: string, from?: number): void {
      o.focus({ at: row.saved === null ? "add" : "undo" }, from);
      o.drop(row.id);
      if (row.saved === null) return;
      leaving.set(row.id, row);
      const { name } = row.saved;
      undo = {
        id: crypto.randomUUID(),
        name,
        row,
        back: null,
        refused: false,
        undoing: false,
      };
      const waited = from === undefined ? {} : ({ waited: true } as const);
      send(undo, action, { kind: "remove", name, seen, ...waited });
    },
    undo(): void {
      const removal = undo;
      if (removal === null || removal.undoing) return;
      removal.undoing = true;
      sendUndo(removal, line.begin());
    },
    /** The next change was made: what ends the offer there is now, unless it is taken by then. */
    offerEnds(): () => void {
      const last = undo;
      return () => {
        if (undo === last && last?.undoing !== true) undo = null;
      };
    },
    /** A change that waited was refused. */
    refusedLater(id: string): void {
      if (undo?.id === id) withdraw(undo, { at: "add" });
    },
    close(): void {
      undo = null;
    },
  };
}
