/** my-details HLD §3, §5: the My details section as a controller; the components only render it. */
import {
  shownDetails,
  type TrackerSnapshot,
} from "@/service/contract/snapshot";
import type { WriteOutcome } from "@/service/contract/outcomes";
import {
  applyDetailOp,
  DETAIL_NAME_MAX,
  DETAIL_VALUE_MAX,
  findDetail,
  NAME_REQUIRED,
  sameDetail,
  takenMessage,
  type Detail,
  type DetailChange,
  type DetailOp,
  type RemovedDetail,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import { canWrite } from "@/ui/shared/can-write";
import type { Services } from "@/ui/shared/services";
import {
  asFailure,
  doneText,
  explain,
  removingText,
  tooLong,
} from "./messages";
import { createQueueWatch } from "./queue-watch";
import { alignRows, dirty, newRow, type Field, type Row } from "./rows";
import { createSendChain, type Change } from "./send-chain";

interface Removal {
  id: string;
  /** The row it took out. */
  rowId: number;
  row: RemovedDetail;
}

export function createDetails(rpc: Services["rpc"]) {
  let snapshot: TrackerSnapshot | null = null;
  let ids = 0;
  let rows = $state<Row[]>([]);
  let known = $state(false);
  let writable = $state(false);
  let status = $state("");
  let problems = $state<string[]>([]);
  /** The last removal, while Undo is offered. */
  let undoable = $state<Removal | null>(null);
  /** The removal whose Undo was pressed last: offered again when the Undo is refused later. */
  let undone: Removal | null = null;
  /** The queued change the status line speaks of. */
  let announced = "";
  /** The newest copy of the tracker, while it waits for an answer. */
  let later: TrackerSnapshot | null = null;
  const queue = createQueueWatch();
  /** Failures already shown and acknowledged. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain bookkeeping
  const told = new Set<string>();

  const chain = createSendChain({
    send: (c) =>
      c.kind === "undo"
        ? rpc("tracker.undoRemoveDetail", { id: c.removalId ?? "" })
        : rpc("tracker.changeDetail", c.op as DetailChange),
    settle: (c, out) => {
      settle(c, out);
      if (later) show(later);
    },
    asFailure,
  });

  // --- the list ---

  /** What the tracker's copy shows, with this page's own changes on top. */
  function list(): Detail[] {
    return chain.changes.reduce<Detail[]>(
      (l, c) => applyDetailOp(l, c.op),
      shownDetails(snapshot) ?? [],
    );
  }

  const makeRow = (saved: Detail | null): Row => newRow(++ids, saved);

  /** Brings the rows in line with the list. */
  function sync(): void {
    rows = alignRows(rows, list(), makeRow);
  }

  /**
   * A new copy of the tracker. While a change is on its way the copy waits for the answer:
   * only the answer tells whether a name in it is this page's own or somebody else's.
   */
  function update(s: TrackerSnapshot): void {
    const other = snapshot !== null && snapshot.source?.id !== s.source?.id;
    if (other) {
      // Another tracker: nothing typed or waiting here belongs to it.
      chain.remove(() => true);
      queue.clear();
      rows = [];
      clearMessages();
    }
    queue.see(s);
    if (chain.changes.some((c) => c.state === "sent")) later = s;
    else show(s);
  }

  function show(s: TrackerSnapshot): void {
    later = null;
    snapshot = s;
    for (const c of queue.left(s)) {
      if (!c.written) takeBack(c.op);
      if (c.id === announced) status = c.written ? doneText(c.op) : "";
    }
    known = s.details !== undefined;
    writable = canWrite(s);
    chain.remove((c) => c.state === "settled");
    if (!writable) {
      rows = [];
      undoable = null;
    }
    sync();
    tell(s);
  }

  /** A queued change that will not happen: its row belongs to the detail the sheet has, not to one with the new name. */
  function takeBack(op: DetailOp): void {
    const named = (name: string) =>
      rows.find((r) => r.saved !== null && sameDetail(r.saved.name, name));
    if (op.type === "renameDetail") {
      const r = named(op.to);
      const back = named(op.name);
      if (!r?.saved || (back && back !== r)) return;
      if (r.name === r.saved.name) r.name = op.name;
      r.saved = { name: op.name, value: r.saved.value };
    } else if (op.type === "addDetail") {
      const r = named(op.name);
      if (r && dirty(r)) r.saved = null;
      else rows = rows.filter((x) => x !== r);
    } else if (op.type === "removeDetail") {
      if (undoable?.id === op.id) undoable = null;
    } else if (op.type === "restoreDetail") {
      if (undone?.row.name === op.row.name) undoable = undone;
      const r = named(op.row.name);
      if (r && dirty(r)) r.saved = null;
    }
  }

  /** Says why changes were refused while nobody was waiting for them. */
  function tell(s: TrackerSnapshot): void {
    const news = (s.failedDetails ?? []).filter((f) => !told.has(f.id));
    if (news.length === 0) return;
    for (const f of news) told.add(f.id);
    for (const { error } of news) say(explain({ status: "failed", error }));
    rpc("tracker.ackFailed", { ids: news.map((f) => f.id) }).catch(() => {
      /* shown again the next time the section opens */
    });
  }

  /** Refusals add up until the user's next change: each one is told. */
  function say(reason: string): void {
    if (!problems.includes(reason)) problems.push(reason);
  }

  // --- answers ---

  type Restore = Extract<DetailOp, { type: "restoreDetail" }>;

  function settle(c: Change, out: WriteOutcome): void {
    if (out.status !== "failed") {
      status = out.status === "done" ? doneText(c.op) : explain(out);
      if (out.status === "queued") announced = out.id;
      sync();
      return;
    }
    if (c.kind === "undo") return undoRefused(c, out);
    refused(c, out);
  }

  /** The detail is not back, so what was changed in its row meanwhile has nowhere to go. */
  function undoRefused(c: Change, out: WriteOutcome): void {
    const behind = chain.remove(
      (x) => x.row === c.row && x.state === "waiting",
    );
    // Still offered: the removed row is not lost.
    undoable = {
      id: c.removalId ?? "",
      rowId: c.row,
      row: (c.op as Restore).row,
    };
    const again = behind.find((x) => x.op.type === "removeDetail");
    if (again) status = doneText(again.op);
    else say(explain(out));
    const r = rows.find((x) => x.id === c.row);
    if (r && (behind.length > 0 || dirty(r))) r.saved = null;
    else rows = rows.filter((x) => x !== r);
    sync();
  }

  /** Nothing was written: the list shows the detail as it was, the field keeps the typed text. */
  function refused(c: Change, out: WriteOutcome & { status: "failed" }): void {
    const { op } = c;
    const gone = out.error.code === "RowNotFound";
    // The changes behind it count on a name or a value that the sheet does not have.
    const behind = chain.remove(
      (x) =>
        x.row === c.row &&
        x.state === "waiting" &&
        // After a refused removal the detail is still there for what follows its Undo.
        (gone || (x.kind === "change" && op.type !== "removeDetail")),
    );
    if (op.type === "removeDetail") return notRemoved(op, out);
    const removal = behind.find((x) => x.op.type === "removeDetail")?.op;
    if (removal?.type === "removeDetail")
      return removedMeanwhile(c, removal.id, out);

    const r = rows.find((x) => x.id === c.row);
    if (r === undefined || gone) {
      rows = rows.filter((x) => x !== r);
      sync();
      say(explain(out));
      return;
    }
    const { name, value } = r;
    if (op.type === "addDetail") r.saved = null;
    else if (r.saved && op.type !== "restoreDetail")
      r.saved = { name: op.name, value: r.saved.value };
    sync();
    Object.assign(r, { name, value });
    if (out.error.code === "Duplicate")
      r.error = { field: "name", text: explain(out) };
    else say(explain(out));
  }

  function notRemoved(
    op: DetailOp & { type: "removeDetail" },
    out: WriteOutcome,
  ) {
    status = "";
    if (undoable?.id === op.id) undoable = null;
    sync();
    // Undo was pressed already and still runs: the detail stays, as the user wants.
    if (!chain.changes.some((x) => x.removalId === op.id)) say(explain(out));
  }

  /** The user removed the row while the refused change was on its way. */
  function removedMeanwhile(c: Change, id: string, out: WriteOutcome): void {
    const { op } = c;
    const inSheet =
      op.type === "setDetail" || op.type === "renameDetail" ? op.name : null;
    if (
      inSheet === null ||
      (out.status === "failed" && out.error.code === "RowNotFound")
    ) {
      status = "";
      undoable = null;
      sync();
      return;
    }
    // It is still in the sheet, under the name it had before the refused change.
    if (undoable?.id === id) undoable.row.name = inSheet;
    chain.push({
      row: c.row,
      kind: "change",
      op: { type: "removeDetail", name: inSheet, id },
    });
    sync();
  }

  // --- the user's changes ---

  /** A new change ends the message about the last one, and its Undo. */
  function clearMessages(): void {
    status = "";
    problems = [];
    undoable = null;
    undone = null;
    announced = "";
  }

  function send(r: Row, op: DetailChange): void {
    clearMessages();
    chain.push({ row: r.id, kind: "change", op });
  }

  function check(r: Row, name: string): Row["error"] {
    const wrong = (field: Field, text: string) => ({ field, text });
    if (name !== r.saved?.name) {
      if (fold(name) === "") return wrong("name", NAME_REQUIRED);
      if (name.length > DETAIL_NAME_MAX)
        return wrong("name", tooLong(DETAIL_NAME_MAX));
      const own = r.saved && fold(r.saved.name) === fold(name);
      const other = own ? undefined : findDetail(list(), name);
      if (other) return wrong("name", takenMessage(other.name));
    }
    if (r.value !== r.saved?.value && r.value.trim().length > DETAIL_VALUE_MAX)
      return wrong("value", tooLong(DETAIL_VALUE_MAX));
    return null;
  }

  /**
   * Saves what was typed in the row. With an error nothing of it is written; `quiet`
   * keeps the error to itself, for a field that still has the focus.
   */
  function commit(r: Row, opts: { quiet?: boolean } = {}): void {
    if (!writable || !rows.includes(r)) return;
    if (!dirty(r)) {
      r.error = null;
      return;
    }
    // An untouched field keeps its own text, also one the rules above would refuse.
    const name = r.name === r.saved?.name ? r.name : r.name.trim();
    const value = r.value === r.saved?.value ? r.value : r.value.trim();
    const error = check(r, name);
    if (error !== null) {
      if (!opts.quiet) r.error = error;
      return;
    }
    r.error = null;
    const old = r.saved;
    r.name = name;
    r.value = value;
    r.saved = { name, value };
    if (old === null) send(r, { type: "addDetail", name, value });
    else {
      // The value first, under the name the sheet has: it does not depend on the rename.
      if (value !== old.value)
        send(r, { type: "setDetail", name: old.name, value });
      if (name !== old.name)
        send(r, { type: "renameDetail", name: old.name, to: name, value });
    }
    sync();
  }

  /** The focus left the row: a new row without a name and a value disappears. */
  function leave(r: Row): void {
    if (r.saved === null && fold(r.name) === "" && r.value.trim() === "")
      rows = rows.filter((x) => x !== r);
    else commit(r);
  }

  /** An empty row at the end; an empty one that is there already is used again. */
  function add(): Row {
    const blank = rows.find((r) => r.saved === null && !dirty(r));
    if (blank) return blank;
    rows.push(makeRow(null));
    return rows.at(-1) as Row;
  }

  /** Takes the row out at once; true when there is something to undo. */
  function remove(r: Row): boolean {
    const at = rows.indexOf(r);
    if (!writable || at < 0) return false;
    rows = rows.filter((x) => x !== r);
    if (r.saved === null) return false;
    const { name, value } = r.saved;
    const id = crypto.randomUUID();
    const op: DetailChange = { type: "removeDetail", name, id };
    send(r, op);
    status = removingText(name);
    undoable = {
      id,
      rowId: r.id,
      row: {
        name,
        value,
        after: rows.slice(0, at).findLast((x) => x.saved)?.saved?.name ?? null,
        offset: 1,
        twins: 1,
        rowIndex: at + 1,
        cells: [name, value],
      },
    };
    sync();
    return true;
  }

  /** Puts the last removed detail back. */
  function undo(): void {
    if (undoable === null) return;
    const { id, rowId: old, row } = $state.snapshot(undoable);
    // The row that comes back is the one that left, unless typed text still stands in that one.
    const rowId = rows.some((r) => r.id === old) ? ++ids : old;
    clearMessages();
    undone = { id, rowId, row };
    const waiting = chain.remove(
      (c) =>
        c.state === "waiting" && c.op.type === "removeDetail" && c.op.id === id,
    );
    if (waiting.length > 0) status = `${row.name} restored.`;
    else
      chain.push({
        row: rowId,
        kind: "undo",
        removalId: id,
        op: { type: "restoreDetail", row },
      });
    // Changes made in the row wait for this Undo.
    rows = alignRows(rows, list(), (d) =>
      sameDetail(d.name, row.name) ? newRow(rowId, d) : makeRow(d),
    );
  }

  /** The page is closing or leaves Settings: saves what is typed. */
  function flush(): void {
    for (const r of [...rows]) commit(r, { quiet: true });
    chain.flush();
  }

  return {
    get rows() {
      return rows;
    },
    /** The tracker was read with this feature. */
    get known() {
      return known;
    },
    get writable() {
      return writable;
    },
    get status() {
      return status;
    },
    get problem() {
      return problems.join(" ");
    },
    get canUndo() {
      return undoable !== null;
    },
    get losesOnClose() {
      return chain.losesOnClose;
    },
    update,
    commit,
    leave,
    add,
    remove,
    undo,
    flush,
  };
}
