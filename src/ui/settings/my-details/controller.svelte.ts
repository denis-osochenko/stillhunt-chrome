/**
 * State of the My details section (my-details HLD §9, LLD §8.2): what leaving a field, adding,
 * removing and Undo send, at once and in order, and what their outcomes show.
 */
/* eslint-disable svelte/prefer-svelte-reactivity -- the maps and sets are plain bookkeeping; what shows is $state */
import { untrack } from "svelte";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  detailNameError,
  detailValueError,
  duplicateDetail,
  missingDetail,
  removedAt,
  type Detail,
  type DetailChange,
  type DetailEdit,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import { describeError } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";
import { shownDetails } from "@/ui/shared/shown-details";
import { wordsFor } from "@/ui/storage/words";
import { accepted, refusal, type Answer } from "./answers";
import {
  adopt,
  isEmptyNew,
  newRow,
  withoutName,
  type Field,
  type Row,
} from "./detail-rows";
import {
  failedLaterText,
  putBackText,
  removedText,
  savedText,
} from "./detail-text";
import { createLayoutHold } from "./layout-hold";
import { createSender } from "./sender";
import { createStatusLine } from "./status-line.svelte";

/** Where the focus goes; `name` is the Name field of a row. */
export type FocusTarget =
  { at: "name"; id: number } | { at: "undo" } | { at: "add" };

/** How a field is left: Enter, to another control of its row, out of the row, or with the whole window. */
export type Leave = "enter" | "field" | "row" | "window";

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

export function createDetailsController(o: {
  rpc: Services["rpc"];
  snapshot: () => TrackerSnapshot;
  /** Moves the focus after the next render; `ifOnUndo`: only when it is on Undo now, which is about to go. */
  focus: (to: FocusTarget, ifOnUndo?: boolean) => void;
}) {
  let ids = 0;
  const nextId = () => ++ids;
  /** The list on screen: the last one adopted. */
  let list: Detail[] = untrack(() => shownDetails(o.snapshot()));
  let rows = $state<Row[]>(adopt([], list, nextId));
  const line = createStatusLine();
  let undo = $state.raw<Removal | null>(null);

  /** Rows whose removal has not run yet; the list still has their details. */
  const leaving = new Map<number, Row>();
  /** Per row, the texts already on their way to the sheet. */
  const sent = new Map<number, Partial<Detail>>();
  /** New rows whose `add` is on its way. */
  const adding = new Set<number>();
  const place = () => wordsFor(o.snapshot().backend).place;
  const announced = new Set<string>(); // failed changes already shown

  const find = (id: number): Row | undefined =>
    rows.find((r) => r.id === id) ?? leaving.get(id);
  const isChange = (row: Row, field: Field): boolean =>
    row[field].trim() !== (sent.get(row.id)?.[field] ?? row.saved?.[field]);

  const layout = createLayoutHold();
  /** The status text while the pointer is down: Undo stands beside it. */
  let heldText = $state<string | null>(null);
  let focused: number | null = null;
  /** The errors as they will show; `rows` follows when the pointer is up. */
  const errors = new Map<number, { field: Field; text: string }>();

  function setError(id: number, field: Field | null, text = ""): void {
    if (field === null) errors.delete(id);
    else errors.set(id, { field, text });
    layout.settle(() => showError(id));
  }
  function showError(id: number): void {
    const row = find(id);
    const e = errors.get(id);
    if (row === undefined) return;
    row.error = e?.text ?? "";
    row.wrong = e?.field ?? null;
  }

  // ---- Changes go out at once, the worker keeps their order; snapshots wait for the last answer.

  let waiting: TrackerSnapshot | null = null;
  const sender = createSender(
    o.rpc,
    // The section is made anew for another tracker.
    untrack(() => o.snapshot().source?.id ?? ""),
    {
      // It also wakes the worker, which then writes what it has stored.
      lost: () =>
        void o.rpc("tracker.load", undefined).then(takeSnapshot, () => {}),
      idle() {
        const s = waiting;
        waiting = null;
        if (s !== null) adoptSnapshot(s);
      },
    },
  );
  function takeSnapshot(s: TrackerSnapshot): void {
    line.synced((s.pendingDetails ?? []).length > 0);
    if (sender.busy) waiting = s;
    else adoptSnapshot(s);
  }

  function adoptList(next: readonly Detail[]): void {
    list = [...next];
    const gone = new Set(
      [...leaving.values()].map((r) => fold(r.saved?.name ?? "")),
    );
    const listed = new Set(list.map((d) => fold(d.name)));
    for (const row of rows)
      if (row.saved !== null && !listed.has(fold(row.saved.name)))
        // The row goes; what was typed in it must not go without a word.
        if (isChange(row, "name") || isChange(row, "value"))
          line.refuse(missingDetail(row.saved.name, place()));
    rows = adopt(
      rows,
      list.filter((d) => !gone.has(fold(d.name))),
      nextId,
    );
  }

  function adoptSnapshot(s: TrackerSnapshot): void {
    const failed = (s.failed ?? []).filter(
      (f) => f.type === "detail" && !announced.has(f.id),
    );
    for (const f of failed.toReversed()) {
      announced.add(f.id);
      line.refuse(failedLaterText(f.company, f.error));
      sender.forget(f.id);
      if (undo?.id === f.id) withdraw(undo, { at: "add" });
      if (f.gave !== undefined) rows = withoutName(rows, f.gave, f.company);
    }
    adoptList(shownDetails(s));
    if (failed.length === 0) return;
    o.rpc("tracker.ackFailed", { ids: failed.map((f) => f.id) }).catch(
      () => {},
    );
  }

  $effect(() => {
    const s = o.snapshot();
    untrack(() => takeSnapshot(s));
  });

  /** Shows a refused `add` or `set`: under the row when its text is to blame. */
  function refused(id: number, field: Field, answer: Answer): void {
    const code = answer.status === "failed" ? answer.error.code : "";
    if (
      answer.status === "failed" &&
      find(id) !== undefined &&
      (code === "Duplicate" || code === "SchemaInvalid")
    )
      setError(id, field, describeError(answer.error).message);
    else line.refuse(refusal(answer));
  }

  /** A change of a row begins: the last message and Undo go. When the click on Undo is what saves the field, that Undo is still done. */
  function startChange(): number {
    const last = undo;
    layout.settle(() => {
      if (undo === last && last?.undoing !== true) undo = null;
    });
    return line.begin();
  }
  function onItsWay(id: number, texts: Partial<Detail>): void {
    sent.set(id, { ...sent.get(id), ...texts });
  }
  /** The text is no longer on its way, so leaving the field again sends it again. */
  function arrived(id: number, texts: Partial<Detail>): void {
    const left = { ...sent.get(id) };
    if (left.name === texts.name) delete left.name;
    if (left.value === texts.value) delete left.value;
    sent.set(id, left);
  }

  /** The name the row has once everything sent so far is written. */
  const nameToBe = (row: Row): string =>
    sent.get(row.id)?.name ?? row.saved?.name ?? row.name.trim();

  function sendAdd(id: number, detail: Detail): void {
    const action = startChange();
    adding.add(id);
    onItsWay(id, detail);
    const change: DetailEdit = { kind: "add", ...detail };
    sender.change(id, crypto.randomUUID(), change, (answer) => {
      adding.delete(id);
      arrived(id, detail);
      const ok = accepted(answer, change, list);
      if (ok === null) return refused(id, "name", answer);
      const row = find(id);
      if (row) row.saved = detail;
      adoptList(ok.next);
      line.tell(action, ok.note ?? savedText(detail.name), ok.waits);
    });
  }

  function sendSet(row: Row, field: Field, text: string): void {
    const { id } = row;
    const texts = { [field]: text };
    const name = nameToBe(row);
    const change: DetailEdit = { kind: "set", name, field, text };
    const action = startChange();
    onItsWay(id, texts);
    sender.change(id, crypto.randomUUID(), change, (answer) => {
      arrived(id, texts);
      const now = find(id);
      // It built on a refused `add`, which is told already.
      if (now?.saved === null) return;
      // The name the row has: a rename before it may have been refused.
      const as = now?.saved.name ?? name;
      const ok = accepted(answer, { ...change, name: as }, list);
      if (ok === null) return refused(id, field, answer);
      if (now) now.saved = { ...now.saved, ...texts };
      adoptList(ok.next);
      line.tell(
        action,
        ok.note ?? savedText(field === "name" ? text : as),
        ok.waits,
      );
    });
  }

  // ---- Remove and Undo.

  /** Ends the offer of an Undo that has nothing to undo. */
  function withdraw(removal: Removal, to: FocusTarget): void {
    removal.refused = true;
    if (undo !== removal) return;
    o.focus(to, true);
    undo = null;
  }

  function sendRemoval(removal: Removal, action: number): void {
    const { id: rowId } = removal.row;
    line.tell(action, removedText(removal.name));
    const sent: DetailEdit = { kind: "remove", name: removal.name };
    sender.change(rowId, removal.id, sent, (answer) => {
      const row = find(rowId) ?? removal.row;
      leaving.delete(rowId);
      // The `add` before it was refused: there is nothing to remove.
      if (row.saved === null) {
        line.withdraw(action);
        return withdraw(removal, { at: "add" });
      }
      const { name } = row.saved;
      const ok = accepted(answer, { kind: "remove", name }, list);
      if (ok !== null) {
        removal.back = { kind: "restore", ...removedAt(list, name) };
        adoptList(ok.next);
        // A rename before it may have been refused.
        if (name !== removal.name) line.tell(action, removedText(name));
        removal.name = name;
        if (ok.note !== null) line.tell(action, ok.note, ok.waits);
        return;
      }
      line.withdraw(action);
      line.refuse(refusal(answer));
      const gone =
        answer.status === "failed" && answer.error.code === "RowNotFound";
      if (!gone) {
        rows.push(row);
        showError(rowId);
        adoptList(list);
      }
      withdraw(removal, gone ? { at: "add" } : { at: "name", id: rowId });
    });
  }

  function sendUndo(removal: Removal, action: number): void {
    sender.undo(removal.id, (answer) => {
      removal.undoing = false;
      const { back } = removal;
      if (removal.refused || back === null) return;
      const ok = accepted(answer, back, list);
      if (ok === null) return line.refuse(refusal(answer));
      adoptList(ok.next);
      line.tell(action, ok.note ?? putBackText(removal.name), ok.waits);
      // It may not have reached the worker: Undo stays.
      if (undo !== removal || answer.status === "lost") return;
      const row = rows.find((r) => fold(r.saved?.name) === fold(back.name));
      if (row) o.focus({ at: "name", id: row.id }, true);
      undo = null;
    });
  }

  // ---- What the user does.

  function nameProblem(row: Row): string | null {
    const name = row.name.trim();
    const taken = rows.some(
      (r) =>
        r.id !== row.id &&
        fold(sent.get(r.id)?.name ?? r.saved?.name ?? "") === fold(name),
    );
    return detailNameError(name) ?? (taken ? duplicateDetail(name) : null);
  }

  /** Saves what changed in the row, or shows why it cannot be saved. */
  function commit(row: Row, field: Field, how: Leave): void {
    const { id } = row;
    row[field] = row[field].trim();
    // A name with an error holds the row's value back.
    if (field === "value" && errors.get(id)?.field === "name") return;
    const isNew = row.saved === null && !adding.has(id);
    // The limits bind what is written: a name as the sheet has it is never refused.
    if (isNew || (field === "name" && isChange(row, "name"))) {
      const problem = nameProblem(row);
      if (problem !== null) {
        // The name of a new row can still come.
        const unfinished =
          fold(row.name) === "" &&
          (how === "window" || (how === "field" && isNew));
        if (!unfinished) setError(id, "name", problem);
        return;
      }
    }
    setError(id, null);
    row.value = row.value.trim();
    const valueProblem =
      isNew || isChange(row, "value") ? detailValueError(row.value) : null;
    if (valueProblem !== null) setError(id, "value", valueProblem);
    if (isNew) {
      if (valueProblem === null)
        sendAdd(id, { name: row.name, value: row.value });
      return;
    }
    if (field === "name" && isChange(row, "name"))
      sendSet(row, "name", row.name);
    // Also a value that waited for the name.
    if (valueProblem === null && isChange(row, "value"))
      sendSet(row, "value", row.value);
  }

  return {
    get rows() {
      return rows;
    },
    get status() {
      return heldText ?? line.text;
    },
    get canUndo() {
      return undo !== null;
    },

    type(id: number, field: Field, text: string): void {
      const row = rows.find((r) => r.id === id);
      if (row) row[field] = text;
    },
    /** The focus came into the row. */
    enter(id: number): void {
      focused = id;
    },
    /** Enter was pressed in the field, or the focus left it; `field` is null for the row's button. */
    leave(id: number, field: Field | null, how: Leave): void {
      if (how === "row") focused = null;
      const row = rows.find((r) => r.id === id);
      if (row === undefined) return;
      if (how === "row" && isEmptyNew(row) && !adding.has(id)) {
        layout.settle(() => {
          if (focused === id) return; // the click came back to it
          rows = rows.filter((r) => r.id !== id || !isEmptyNew(r));
        });
        return;
      }
      if (field !== null) commit(row, field, how);
      // Left by its button: a new row still has to say what it lacks.
      else if (how === "row" && row.saved === null) commit(row, "name", how);
    },
    pointer(down: boolean): void {
      heldText = down ? line.text : null;
      layout.pointer(down);
    },

    add(): void {
      let row = rows.find((r) => isEmptyNew(r) && !adding.has(r.id));
      if (row === undefined) {
        row = newRow(nextId());
        rows.push(row);
      }
      o.focus({ at: "name", id: row.id });
    },

    remove(id: number): void {
      const row = rows.find((r) => r.id === id);
      if (row === undefined) return;
      const name = nameToBe(row);
      rows = rows.filter((r) => r.id !== id);
      if (row.saved === null && !adding.has(id)) {
        o.focus({ at: "add" });
        return;
      }
      leaving.set(id, row);
      const removal: Removal = {
        id: crypto.randomUUID(),
        name,
        row,
        back: null,
        refused: false,
        undoing: false,
      };
      undo = removal;
      o.focus({ at: "undo" });
      sendRemoval(removal, line.begin());
    },

    undo(): void {
      const removal = undo;
      if (removal === null || removal.undoing) return;
      removal.undoing = true;
      sendUndo(removal, line.begin());
    },
  };
}
