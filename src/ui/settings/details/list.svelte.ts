// my-details HLD §4: the editable list of Settings → My details: commits, removal, Undo.
import { untrack } from "svelte";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  applyChanges,
  cleanDetailText,
  nameProblem,
  valueProblem,
  type Detail,
  type DetailChange,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import type { Services } from "@/ui/shared/services";
import { createLine, problem } from "./line.svelte";
import { createSendQueue, type Answer, type Job } from "./queue";
import {
  count,
  isBlank,
  isNewRow,
  keepTyped,
  mergeRows,
  newRow,
  type FieldName,
  type Row,
} from "./rows.svelte";

interface Removal {
  /** The change's id: Undo refers to it. */
  id: string;
  row: Row;
  name: string;
  index: number;
  after: string | null;
  state: "waiting" | "sending" | "done" | "queued" | "failed";
  queuedId?: string;
  /** The snapshot the page had when the removal was sent. */
  key?: string;
}

export function createDetailsList(o: {
  rpc: Services["rpc"];
  /** False once the page shows another tracker: nothing more may be sent. */
  current?: () => boolean;
}) {
  let rows = $state.raw<Row[]>([]);
  const line = createLine(o.rpc);
  let offer = $state.raw<Removal | null>(null);

  let snapshot: TrackerSnapshot | null = null;
  let seenKey = "";
  /** Own changes answered since the last snapshot: the answer may come before its push. */
  let settled: DetailChange[] = [];
  /** Removals not answered yet: their rows stay out. */
  let removals: Removal[] = [];
  const sending = createSendQueue({
    ...o,
    known: () => ({
      details: snapshot?.details ?? [],
      pending: snapshot?.pendingDetails ?? [],
      settled,
    }),
  });
  /** The row that has focus: its place must not move. */
  let focused: Row | null = null;

  function reconcile() {
    const hidden = removals.flatMap((r) =>
      [r.name, r.row.saved ?? r.name].map(fold),
    );
    const details = applyChanges(snapshot?.details ?? [], [
      ...settled,
      ...(snapshot?.pendingDetails ?? []),
    ]).filter((d) => !hidden.includes(fold(d.name)));
    rows = mergeRows(rows, details, focused);
  }

  function sync(s: TrackerSnapshot) {
    snapshot = s;
    const key = JSON.stringify([s.details ?? null, s.pendingDetails ?? []]);
    if (key !== seenKey) {
      seenKey = key;
      settled = [];
      reconcile();
    }
    line.sync(s);
  }

  /** A new change ends the Undo offer and replaces the line under the list; the job gets its turn there. */
  function enqueue(job: (turn: number) => Job): number {
    offer = null;
    const turn = line.next();
    sending.push(job(turn));
    return turn;
  }

  /** Common end of a field change; `typed` marks the fields it carried. */
  function settleFields(
    row: Row,
    typed: FieldName[],
    answer: Answer,
    change: DetailChange,
    assume: () => void,
    turn: number,
  ) {
    count(row, typed, -1);
    if (answer.status === "done" || answer.status === "queued") {
      settled.push(change);
      assume();
      const saved = `${row.saved} saved.`;
      if (answer.status === "done") line.say(turn, saved);
      else line.waits(turn, answer, change, saved);
      reconcile();
      return;
    }
    keepTyped(row, typed);
    const code = answer.status === "failed" ? answer.error.code : null;
    if (answer.status === "failed" && code === "Duplicate") {
      row.nameError = answer.error.message;
      reconcile();
    } else if (answer.status === "failed" && code === "RowNotFound") {
      line.alert = answer.error.message;
      row.nameTouched = row.valueTouched = false;
      row.name = row.nameBase = row.saved ?? "";
      row.value = row.valueBase = row.stored;
      row.nameError = row.valueError = null;
      reconcile();
    } else line.alert = problem(answer);
  }

  function fieldJob(
    row: Row,
    typed: FieldName[],
    build: () => DetailChange | null,
    assume: () => void,
  ) {
    count(row, typed, 1);
    return (turn: number): Job => ({
      build,
      assume,
      skip: () => {
        count(row, typed, -1);
        keepTyped(row, typed);
      },
      settle: (a, change) => settleFields(row, typed, a, change, assume, turn),
    });
  }

  const others = (row: Row): Detail[] =>
    rows
      .filter((r) => r !== row)
      .flatMap((r) => [r.saved, r.target])
      .flatMap((name) => (name === null ? [] : [{ name, value: "" }]));

  function add(row: Row, explicit: boolean) {
    const name = cleanDetailText(row.name);
    const value = cleanDetailText(row.value);
    if (name === "") {
      if (explicit) row.nameError = nameProblem(name, []);
      return;
    }
    row.nameError = nameProblem(name, others(row));
    row.valueError = valueProblem(value);
    if (row.nameError || row.valueError) return;
    row.name = row.nameBase = name;
    row.value = row.valueBase = value;
    row.nameTouched = row.valueTouched = false;
    row.target = name;
    row.aliases.push(name);
    enqueue(
      fieldJob(
        row,
        ["name", "value"],
        () => ({ kind: "add", name, value }),
        () => {
          row.saved = name;
          row.stored = value;
        },
      ),
    );
  }

  /** False when the name is wrong: then nothing of the row may be sent. */
  function commitName(row: Row): boolean {
    const name = cleanDetailText(row.name);
    if (row.name === row.nameBase || name === row.nameBase) {
      // Typed back: show what the sheet has, or what is on its way there.
      row.name = row.nameBase =
        row.sendingName > 0 ? row.nameBase : (row.saved ?? row.nameBase);
      row.nameTouched = false;
      row.nameError = null;
      return true;
    }
    row.nameError = nameProblem(name, others(row));
    if (row.nameError) return false;
    row.name = row.nameBase = name;
    row.nameTouched = false;
    // Only the first rename on its way starts from the saved name.
    if (row.target === null && row.saved !== null) row.aliases.push(row.saved);
    row.aliases.push(name);
    row.target = name;
    enqueue(
      fieldJob(
        row,
        ["name"],
        () =>
          row.saved === null
            ? null
            : { kind: "rename", name: row.saved, to: name },
        () => (row.saved = name),
      ),
    );
    return true;
  }

  function commitValue(row: Row) {
    const value = cleanDetailText(row.value);
    if (row.value === row.valueBase || value === row.valueBase) {
      row.value = row.valueBase =
        row.sendingValue > 0 ? row.valueBase : row.stored;
      row.valueTouched = false;
      row.valueError = null;
      return;
    }
    row.valueError = valueProblem(value);
    if (row.valueError) return;
    row.value = row.valueBase = value;
    row.valueTouched = false;
    enqueue(
      fieldJob(
        row,
        ["value"],
        () =>
          row.saved === null
            ? null
            : { kind: "setValue", name: row.saved, value },
        () => (row.stored = value),
      ),
    );
  }

  /** `explicit`: Enter, which also reports a missing name on a new row. */
  function commit(row: Row, explicit = false) {
    if (!rows.includes(row)) return;
    if (isNewRow(row)) return add(row, explicit);
    if (row.nameTouched && !commitName(row)) return;
    if (row.valueTouched) commitValue(row);
  }

  const without = (row: Row) => rows.filter((r) => r !== row);
  function putBack(row: Row, index: number) {
    if (rows.includes(row)) return;
    rows = [...rows.slice(0, index), row, ...rows.slice(index)];
  }

  function forget(removal: Removal) {
    removals = removals.filter((r) => r !== removal);
  }

  function removalSettled(
    removal: Removal,
    a: Answer,
    change: DetailChange,
    turn: number,
  ) {
    forget(removal);
    // A later snapshot has the removal: once more would hide a lower row of that name.
    if (
      (a.status === "done" || a.status === "queued") &&
      removal.key === seenKey
    )
      settled.push(change);
    if (a.status === "done") {
      removal.state = "done";
      reconcile();
    } else if (a.status === "queued") {
      removal.state = "queued";
      if (a.id !== "") removal.queuedId = a.id;
      reconcile();
      line.say(turn, "");
      line.waits(turn, a, change, `${removal.name} removed.`);
    } else {
      removal.state = "failed";
      if (offer === removal) offer = null;
      line.say(turn, "");
      const gone = a.status === "failed" && a.error.code === "RowNotFound";
      line.alert = gone ? a.error.message : problem(a);
      if (!gone) putBack(removal.row, removal.index);
      reconcile();
    }
  }

  function remove(row: Row) {
    if (isNewRow(row)) {
      rows = without(row);
      return;
    }
    const index = rows.indexOf(row);
    const above = rows.slice(0, index).findLast((r) => !isNewRow(r));
    const removal: Removal = {
      id: crypto.randomUUID(),
      row,
      name: row.saved ?? row.target ?? "",
      index,
      after: above?.saved ?? above?.target ?? null,
      state: "waiting",
    };
    removals.push(removal);
    rows = without(row);
    if (focused === row) focused = null;
    const turn = enqueue((turn) => ({
      removal,
      build: () => {
        if (row.saved === null) return null;
        removal.key = seenKey;
        removal.name = row.saved;
        return { kind: "remove", name: row.saved, id: removal.id };
      },
      skip: () => {
        forget(removal);
        removal.state = "failed";
      },
      settle: (a, change) => removalSettled(removal, a, change, turn),
    }));
    offer = removal;
    line.say(turn, `${removal.name} removed.`);
  }

  /** Puts the offered row back; answers it so the page can focus it. */
  function undo(): Row | null {
    const removal = offer;
    if (!removal) return null;
    const { row, name } = removal;
    forget(removal);
    row.nameTouched = row.valueTouched = false;
    row.nameError = row.valueError = null;
    row.name = row.nameBase = row.saved ?? name;
    row.value = row.valueBase = row.stored;
    putBack(row, removal.index);
    // Never sent: dropping it is the whole undo.
    if (sending.cancel(removal)) {
      offer = null;
      line.say(line.next(), `${name} is back.`);
      return row;
    }
    // Held while the restore is on the way: a waiting removal must not hide it.
    const hold = (by: 1 | -1) => {
      row.sendingName += by;
      row.sendingValue += by;
    };
    hold(1);
    enqueue((turn) => ({
      prepare: () =>
        removal.state === "queued" && removal.queuedId !== undefined
          ? o.rpc("tracker.cancelPending", { id: removal.queuedId })
          : undefined,
      build: () =>
        removal.state === "failed"
          ? null
          : {
              kind: "restore",
              follows: removal.id,
              name: removal.name,
              value: row.stored,
              after: removal.after,
            },
      skip: () => hold(-1),
      settle: (a, change) => {
        hold(-1);
        if (a.status === "done" || a.status === "queued") {
          settled.push(change);
          const back = `${row.saved} is back.`;
          if (a.status === "done") line.say(turn, back);
          else line.waits(turn, a, change, back);
        } else {
          rows = without(row);
          line.alert = problem(a);
          reconcile();
        }
      },
    }));
    return row;
  }

  return {
    get rows() {
      return rows;
    },
    get status() {
      return line.status;
    },
    get alert() {
      return line.alert;
    },
    get canUndo() {
      return offer !== null;
    },
    // Untracked: the caller's effect must depend on the snapshot only.
    sync: (s: TrackerSnapshot) => untrack(() => sync(s)),
    input(row: Row, field: FieldName, text: string) {
      row[field] = text;
      if (field === "name") row.nameTouched = true;
      else row.valueTouched = true;
    },
    commit,
    focus(row: Row) {
      focused = row;
    },
    /** Focus went outside the row; `outside`: of the whole list, so rows may take the sheet's order. */
    leave(row: Row, outside = false) {
      if (focused === row) focused = null;
      if (outside) reconcile();
      if (!rows.includes(row) || !isNewRow(row)) return;
      if (isBlank(row)) rows = without(row);
      else if (cleanDetailText(row.name) === "")
        row.nameError = nameProblem("", []);
    },
    /** The empty row to type into; a second call answers the same one. */
    add(): Row {
      const empty = rows.find((r) => isNewRow(r) && isBlank(r));
      if (empty) return empty;
      const row = newRow(null);
      rows = [...rows, row];
      return row;
    },
    remove,
    undo,
    /** The page closes: everything typed is sent at once. */
    flush() {
      sending.flush(() => {
        if (focused) commit(focused);
      });
      sending.attend(false);
    },
    /** The section is on the page. */
    show: () => sending.attend(true),
    /** The page shows something else; the list and its Undo offer wait for the section to come back. */
    hide() {
      const row = focused;
      if (row) {
        commit(row);
        this.leave(row, true);
      }
      sending.attend(false);
    },
  };
}

export type DetailsList = ReturnType<typeof createDetailsList>;
