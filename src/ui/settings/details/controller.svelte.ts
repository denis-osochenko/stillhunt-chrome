/** My details in Settings (PRD §6): save on leave, remove with Undo, and what to say about each. */
import { toErrorInfo, type TrackerErrorInfo } from "@/errors";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { callRpc } from "@/service/contract/tracker-rpc";
import {
  applyDetailChange,
  goneError,
  missingNameError,
  nameError,
  sameName,
  shownDetails,
  type Detail,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import { describeOutcome } from "../shared/outcome";
import { blankRow, reconcile, type Row } from "./rows";

export type Field = "name" | "value";

/**
 * A change sent from this page that the snapshot may not show yet. It is laid
 * over the list, in order, until a snapshot arrives after its answer.
 */
interface Sent {
  change: DetailChange;
  /** Answered: the next snapshot speaks for it. */
  answered: boolean;
}

/** A change answered `queued`, until the snapshot says how it ended. */
interface Waiting {
  id: string;
  change: DetailChange;
  /** The snapshot has listed it. */
  seen: boolean;
}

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
  let waiting: Waiting[] = [];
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

  const reflected = (change: DetailChange, list: Detail[]): boolean =>
    JSON.stringify(applyDetailChange(list, change)) === JSON.stringify(list);

  /** A queued change that left the queue: saved, or its row was gone by then. */
  function settleWaiting(): void {
    const pending = snapshot().pendingDetails ?? [];
    const list = fromSnapshot();
    const has = (name: string) => list.some((d) => sameName(d.name, name));
    waiting = waiting.filter((w) => {
      if (pending.some((p) => p.id === w.id && !p.written)) {
        w.seen = true;
        return true;
      }
      if (!w.seen) return true;
      const c = w.change;
      note = "";
      if (c.kind === "value" && !has(c.name)) message = goneError(c.name);
      else if (c.kind === "rename" && !has(c.name) && !has(c.to))
        message = goneError(c.name);
      else if (c.kind !== "remove" && reflected(c, list))
        message = `${c.kind === "rename" ? c.to : c.kind === "value" ? c.name : c.detail.name} saved.`;
      return false;
    });
  }

  function forget(entry: Sent): void {
    sent = sent.filter((s) => s !== entry);
  }

  /** Sends one change, shown at once; the caller puts a refused one back. */
  function send(entry: Sent): Promise<WriteOutcome> {
    if (!sent.includes(entry)) sent.push(entry);
    refresh();
    return rpc("tracker.changeDetail", { change: entry.change })
      .catch((e: unknown): WriteOutcome => ({
        status: "failed",
        error: toErrorInfo(e),
      }))
      .then((outcome) => {
        if (outcome.status === "failed") forget(entry);
        else {
          entry.answered = true;
          if (outcome.status === "queued") {
            const id = outcome.id;
            const pending = snapshot().pendingDetails ?? [];
            waiting.push({
              id,
              change: entry.change,
              seen: pending.some((p) => p.id === id),
            });
          }
        }
        return outcome;
      });
  }

  const sending = (change: DetailChange): Sent => ({
    change,
    answered: false,
  });

  const failure = (o: WriteOutcome & { status: "failed" }): string =>
    VERBATIM.has(o.error.code) ? o.error.message : (describeOutcome(o) ?? "");

  /** One typed change: says "saved", or why not, and puts the typed text back. */
  async function save(
    change: DetailChange,
    name: string,
    rowId: number,
    putBack: (row: Row) => void,
  ): Promise<void> {
    const mine = ++latest;
    undo = null;
    message = "";
    note = "";
    const row = byId(rowId);
    const outcome = await send(sending(change));
    if (outcome.status === "failed") {
      // A gone row has nowhere to keep the text: the current list shows instead.
      if (outcome.error.code !== "RowNotFound" && row) {
        putBack(row);
        reclaim(row);
        if (outcome.error.code === "Duplicate") {
          row.error = outcome.error.message;
          refresh();
          return;
        }
      }
      message = failure(outcome);
    } else if (mine === latest) {
      if (outcome.status === "done") message = `${name} saved.`;
      else note = describeOutcome(outcome) ?? "";
    }
    refresh();
  }

  /** Keeps a refused row as the one that holds its name. */
  function reclaim(row: Row): void {
    const clash = rows.find(
      (r) =>
        r.id !== row.id &&
        row.saved !== null &&
        r.saved !== null &&
        sameName(r.saved, row.saved),
    );
    if (clash) {
      rows = rows.filter((r) => r.id !== row.id);
      rows[rows.findIndex((r) => r.id === clash.id)] = row;
    } else if (!rows.some((r) => r.id === row.id)) rows.push(row);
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
    void save({ kind: "add", detail: { name, value } }, name, row.id, (r) => {
      r.saved = null;
      r.savedValue = "";
      r.nameDraft = typed.name;
      r.valueDraft = typed.value;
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
      r.savedValue = before;
      r.valueDraft = typed;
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
    void save({ kind: "rename", name: from, to }, to, row.id, (r) => {
      r.saved = from;
      r.nameDraft = typed;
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
    const entry = sending({ kind: "remove", name });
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
        message = failure(o);
      } else if (o.status === "queued" && mine === latest)
        note = describeOutcome(o) ?? "";
      refresh();
    });
  }

  async function restore(): Promise<void> {
    const u = undo;
    if (!u) return;
    undo = null;
    const mine = ++latest;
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
        waiting = waiting.filter((w) => w.id !== removal.id);
        forget(u.entry);
        forget(entry);
        if (mine === latest) message = said;
        return refresh();
      }
    }
    const removed =
      removal.status === "done"
        ? (removal.result as RemovedDetail | null)
        : null;
    if (removed)
      entry.change = {
        kind: "restore",
        detail,
        position,
        after: removed.after,
        index: removed.index,
        cells: removed.cells,
      };
    const outcome = await send(entry);
    if (outcome.status === "failed") message = failure(outcome);
    else if (mine === latest) {
      if (outcome.status === "done") message = said;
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
      refresh();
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
