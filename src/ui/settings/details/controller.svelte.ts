/** My details in Settings (PRD §6): save on leave, remove with Undo, and what to say about each. */
import { toErrorInfo, type TrackerErrorInfo } from "@/errors";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { callRpc } from "@/service/contract/tracker-rpc";
import {
  applyDetailChange,
  missingNameError,
  nameError,
  sameName,
  shownDetails,
  type Detail,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import { describeOutcome } from "../shared/outcome";
import { dependents, link, type Later, type Sent } from "./links";
import {
  blankRow,
  keepTyped,
  reclaim,
  reconcile,
  revert,
  type Row,
} from "./rows";
import { createWaiting } from "./waiting";

export type Field = "name" | "value";

interface Undo {
  detail: Detail;
  position: number;
  after: string;
  entry: Sent;
  outcome: Promise<WriteOutcome>;
}

/** Errors whose message is the whole story; any other one is a failed save. */
const VERBATIM = new Set<TrackerErrorInfo["code"]>([
  "RowNotFound",
  "Duplicate",
]);

export function createDetails(
  rpc: typeof callRpc,
  snapshot: () => TrackerSnapshot,
) {
  let rows = $state<Row[]>([]);
  let message = $state("");
  let note = $state("");
  let undo = $state<Undo | null>(null);
  let sent: Sent[] = [];
  /** The tracker this section shows: nothing typed here goes to another. */
  const tracker = snapshot().source?.id;
  // Changes still queued when the section opens are reported too.
  const waiting = createWaiting(snapshot);
  /** Why changes were refused, since the user's last change. */
  let refusals: string[] = [];
  let ids = 0;
  /** Counts the changes: only the latest one reports a success. */
  let latest = 0;

  const fromSnapshot = (): Detail[] => {
    const s = snapshot();
    return shownDetails(
      s.details,
      s.pendingDetails?.map((p) => p.change),
    );
  };

  function refresh(): void {
    const list = sent.reduce(
      (l, s) => applyDetailChange(l, s.change),
      fromSnapshot(),
    );
    rows = reconcile(rows, list, () => ++ids);
  }

  /** A success line, kept behind what was refused meanwhile. */
  const say = (text: string) => {
    message = [...refusals, text].join(" ");
  };

  /** A refusal stays in the line until the user's next change. */
  function refuse(why: string): void {
    if (!refusals.includes(why)) refusals.push(why);
    message = refusals.join(" ");
  }

  function report(change: DetailChange, error?: TrackerErrorInfo): void {
    if (error) {
      refuse(failure({ status: "failed", error }));
      if (undo?.entry.change === change) undo = null;
      if (error.code !== "RowNotFound")
        keepTyped(rows, change, error, () => ++ids);
    } else if (change.kind === "rename") say(`${change.to} saved.`);
    else if (change.kind === "value") say(`${change.name} saved.`);
    else if (change.kind === "add") say(`${change.detail.name} saved.`);
    else if (change.kind === "restore") say(`${change.detail.name} restored.`);
  }

  /** Shows the list again, with the queued changes the snapshot now tells the end of. */
  function settleWaiting(): void {
    const { ended, idle } = waiting.settle();
    for (const { change, error } of [...ended]) {
      if (error)
        ended.push(...drop(change).entries.map((e) => ({ ...e, error })));
    }
    // Latest first: a row renamed twice goes back twice.
    for (const { change, error } of [...ended].reverse())
      if (error) revert(rows, change, error.code !== "RowNotFound");
    refresh();
    for (const { change, error } of ended) report(change, error);
    if (idle) note = "";
  }

  function forget(entry: Sent): void {
    sent = sent.filter((s) => s !== entry);
  }

  /** The changes sent after a refused one that cite it: they are refused too. */
  function drop(root: DetailChange) {
    const fallen = dependents(root, sent);
    for (const entry of fallen.entries) {
      entry.covered = true;
      forget(entry);
    }
    return fallen;
  }

  /** Sends one change, shown at once; the caller puts a refused one back. */
  function send(entry: Sent): Promise<WriteOutcome> {
    if (!sent.includes(entry)) sent.push(entry);
    refresh();
    return rpc("tracker.changeDetail", {
      change: entry.change,
      ...(tracker !== undefined ? { tracker } : {}),
    })
      .catch((e: unknown): WriteOutcome => ({
        status: "failed",
        error: toErrorInfo(e),
      }))
      .then((outcome) => {
        if (outcome.status === "failed") {
          forget(entry);
          entry.later = drop(entry.change).later;
          // Refused before the page heard of the one it cites: told after that.
          if (!entry.covered && waiting.holds(entry.change.needs)) {
            entry.covered = true;
            waiting.add("", entry.change);
          }
        } else {
          entry.answered = true;
          if (outcome.status === "queued" && !entry.covered)
            waiting.add(outcome.id, entry.change);
        }
        return outcome;
      });
  }

  const sending = (change: DetailChange): Sent => ({
    change: link(change, snapshot().pendingDetails, sent),
    answered: false,
  });

  function failure(o: WriteOutcome & { status: "failed" }): string {
    return VERBATIM.has(o.error.code)
      ? o.error.message
      : (describeOutcome(o) ?? "");
  }

  /** One typed change: says "saved", or why not, and puts the typed text back. */
  async function save(
    change: DetailChange,
    name: string,
    rowId: number,
    putBack: (row: Row, later: Later) => void,
  ): Promise<void> {
    const mine = ++latest;
    refusals = [];
    undo = null;
    message = "";
    note = "";
    const row = byId(rowId);
    const entry = sending(change);
    const outcome = await send(entry);
    if (entry.covered) return refresh();
    if (outcome.status === "failed") {
      const later = entry.later ?? {};
      // A gone row has nowhere to keep the text: the current list shows instead.
      if (outcome.error.code === "RowNotFound") {
        if (change.kind === "rename" && row) row.saved = change.name;
      } else if (row && !(change.kind === "add" && later.removed)) {
        putBack(row, later);
        rows = reclaim(rows, row);
        if (outcome.error.code === "Duplicate" && later.name === undefined) {
          row.error = outcome.error.message;
          refresh();
          return;
        }
      }
      refuse(failure(outcome));
    } else if (mine === latest) {
      if (outcome.status === "done") say(`${name} saved.`);
      else note = describeOutcome(outcome) ?? "";
    }
    refresh();
  }

  const byId = (id: number) => rows.find((r) => r.id === id);
  const othersThan = (row: Row) =>
    rows.flatMap((r) => (r.id !== row.id && r.saved !== null ? [r.saved] : []));

  /** A new row is written once it has a name. */
  function commitNew(row: Row): void {
    const name = (row.nameDraft ?? "").trim();
    if (name === "") return;
    const error = nameError(name, othersThan(row));
    row.error = error ?? "";
    if (error !== null) return;
    const typed = { name: row.nameDraft, value: row.valueDraft };
    const value = (row.valueDraft ?? "").trim();
    row.saved = name;
    row.savedValue = value;
    row.nameDraft = row.valueDraft = null;
    const add: DetailChange = { kind: "add", detail: { name, value } };
    // `later`: saved while the add was on its way, so newer than what it carried.
    void save(add, name, row.id, (r, later) => {
      r.saved = null;
      r.savedValue = "";
      r.nameDraft ??= later.name ?? typed.name;
      r.valueDraft ??= later.value ?? typed.value;
    });
  }

  function commitValue(row: Row): void {
    if (row.saved === null) return commitNew(row);
    // A refused name holds the row's value too.
    if (row.valueDraft === null || row.error !== "") return;
    const typed = row.valueDraft;
    const value = typed.trim();
    row.valueDraft = null;
    if (value === row.savedValue) return;
    const before = row.savedValue;
    row.savedValue = value;
    const name = row.saved;
    void save({ kind: "value", name, value }, name, row.id, (r) => {
      if (r.savedValue !== value) return; // a later save speaks for the field
      r.savedValue = before;
      r.valueDraft ??= typed;
    });
  }

  function commitName(row: Row): void {
    if (row.saved === null) return commitNew(row);
    if (row.nameDraft === null) return;
    const typed = row.nameDraft;
    const to = typed.trim();
    const from = row.saved;
    if (to === from) {
      row.nameDraft = null;
      row.error = "";
      return commitValue(row);
    }
    const error = nameError(to, othersThan(row));
    row.error = error ?? "";
    if (error !== null) return;
    row.saved = to;
    row.nameDraft = null;
    void save({ kind: "rename", name: from, to }, to, row.id, (r, later) => {
      if (r.saved === null || !sameName(r.saved, later.name ?? to)) return; // renamed again
      r.saved = from;
      r.nameDraft ??= later.name ?? typed;
      r.valueDraft ??= later.value ?? null;
    });
    commitValue(row);
  }

  function remove(id: number): void {
    const row = byId(id);
    if (!row) return;
    // What is typed is saved first, so Undo brings it back.
    if (row.saved !== null) {
      commitName(row);
      commitValue(row);
    }
    const position = rows.indexOf(row);
    rows = rows.filter((r) => r.id !== id);
    if (row.saved === null) return;
    const name = row.saved;
    const mine = ++latest;
    refusals = [];
    const value = row.savedValue;
    const entry = sending({ kind: "remove", name, value });
    const outcome = send(entry);
    const removal: Undo = {
      detail: { name, value: row.savedValue },
      position,
      after: rows[position - 1]?.saved ?? "",
      entry,
      outcome,
    };
    undo = removal;
    message = `${name} removed.`;
    note = "";
    void outcome.then((o) => {
      if (o.status === "failed") {
        if (undo?.entry === entry) undo = null;
        refuse(failure(o));
      } else if (o.status === "queued" && mine === latest && !entry.covered)
        note = describeOutcome(o) ?? "";
      refresh();
    });
  }

  async function restore(): Promise<void> {
    const u = undo;
    if (!u) return;
    undo = null;
    const mine = ++latest;
    refusals = [];
    message = note = "";
    const { detail, position } = u;
    // Shown back at once; what the removal answers says how to write it.
    const entry = sending({
      kind: "restore",
      detail,
      after: u.after,
      position,
    });
    sent.push(entry);
    refresh();
    const removal = await u.outcome;
    const said = `${detail.name} restored.`;
    if (removal.status === "failed") {
      forget(entry);
      return refresh();
    }
    if (removal.status === "queued") {
      const cancelled = await rpc("tracker.cancelPending", {
        id: removal.id,
      }).catch(() => "notFound" as const);
      if (cancelled === "cancelled") {
        waiting.drop(removal.id);
        forget(u.entry);
        forget(entry);
        if (mine === latest) say(said);
        return refresh();
      }
      // It ran meanwhile: the worker holds the row it took out.
      entry.change = {
        ref: entry.change.ref,
        kind: "restore",
        detail,
        position,
        after: u.after,
        removal: removal.id,
      };
    }
    const removed =
      removal.status === "done"
        ? (removal.result as RemovedDetail | null)
        : null;
    if (removed)
      entry.change = {
        ref: entry.change.ref,
        kind: "restore",
        detail,
        position,
        after: removed.after,
        index: removed.index,
        cells: removed.cells,
        ...(removed.twins ? { twins: removed.twins } : {}),
      };
    const outcome = await send(entry);
    if (outcome.status === "failed") refuse(failure(outcome));
    else if (mine === latest) {
      if (outcome.status === "done") say(said);
      else note = describeOutcome(outcome) ?? "";
    }
    refresh();
  }

  refresh();

  return {
    get rows() {
      return rows;
    },
    /** The outcome line under the list. */
    get message() {
      return message;
    },
    /** A second line: a change that waits for the sheet. */
    get note() {
      return note;
    },
    get canUndo() {
      return undo !== null;
    },
    /** A new snapshot: it now speaks for every answered change. */
    snapshotChanged(): void {
      sent = sent.filter((s) => !s.answered);
      settleWaiting();
    },
    type(id: number, field: Field, text: string): void {
      const row = byId(id);
      if (!row) return;
      if (field === "name") row.nameDraft = text;
      else row.valueDraft = text;
    },
    /** The field was left, or Enter pressed in it. */
    commit(id: number, field: Field, enter = false): void {
      const row = byId(id);
      if (!row) return;
      if (field === "value") return commitValue(row);
      if (enter && row.saved === null && !row.nameDraft?.trim())
        row.error = missingNameError;
      commitName(row);
    },
    /** Focus left the whole row: an empty new row goes, a nameless one says so. */
    leave(id: number): void {
      const row = byId(id);
      if (!row || row.saved !== null || row.nameDraft?.trim()) return;
      if (row.valueDraft?.trim()) row.error = missingNameError;
      else rows = rows.filter((r) => r.id !== id);
    },
    /** A new empty row at the end, or the one already there; returns its id. */
    add(): number {
      const empty = rows.find(
        (r) =>
          r.saved === null && !r.nameDraft?.trim() && !r.valueDraft?.trim(),
      );
      if (empty) return empty.id;
      const row = blankRow(++ids);
      rows.push(row);
      return row.id;
    },
    remove,
    undo: restore,
    /** Saves whatever is typed (the page is going away). */
    flush(): void {
      for (const row of [...rows]) commitName(row);
      for (const row of [...rows]) commitValue(row);
    },
  };
}
