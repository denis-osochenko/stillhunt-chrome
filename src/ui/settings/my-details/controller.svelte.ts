/**
 * State of the My details section (my-details HLD §9, LLD §8.2): what leaving a field, adding,
 * removing and Undo send, and what their outcomes show. While a row's name is under way, its other
 * changes are kept here (HLD §6.3).
 */
/* eslint-disable svelte/prefer-svelte-reactivity -- the maps and sets are plain bookkeeping; what shows is $state */
import type { TrackerErrorInfo } from "@/errors";
import {
  isOlder,
  type PendingDetail,
  type TrackerSnapshot,
} from "@/service/contract/snapshot";
import {
  detailNameError,
  detailValueError,
  duplicateDetail,
  missingDetail,
  type Detail,
  type DetailEdit,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import { describeError } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";
import { settledDetails } from "@/ui/shared/shown-details";
import { wordsFor } from "@/ui/storage/words";
import { accepted, refusal, type Answer } from "./answers";
import {
  adopt,
  endNaming,
  isEmptyNew,
  isSettled,
  isSaved,
  newRow,
  NOTHING_KEPT,
  standing,
  withWaiting,
  type Field,
  type Row,
} from "./detail-rows";
import { failedLaterText, savedText } from "./detail-text";
import { createLayoutHold } from "./layout-hold";
import { createRemovals, type MoveFocus } from "./removals.svelte";
import { createRowErrors } from "./row-errors";
import { createSender } from "./sender";
import { createStatusLine } from "./status-line.svelte";

/** How a field is left: Enter, to another control of its row, out of the row, or with the whole window. */
export type Leave = "enter" | "field" | "row" | "window";

/** `snapshot`: the tracker as the page has it now; later copies come through `take`. */
export function createDetailsController(o: {
  rpc: Services["rpc"];
  snapshot: TrackerSnapshot;
  focus: MoveFocus;
}) {
  let ids = 0;
  const nextId = () => ++ids;
  /** The sheet's list with the values and removals that wait, but no name that does. */
  let list: Detail[] = [];
  let rows = $state<Row[]>([]);
  const line = createStatusLine();

  /** Per row, the value already on its way to the sheet. */
  const sent = new Map<number, string>();
  /** Values that wait in the queue, by change. */
  const queued = new Map<string, { row: number; text: string }>();
  const announced = new Set<string>(); // failed changes already shown

  const find = (id: number): Row | undefined =>
    rows.find((r) => r.id === id) ?? removals.leaving(id);
  /** The text the field has once everything sent is written. */
  const sentText = (row: Row, field: Field): string | undefined =>
    (field === "value" ? sent.get(row.id) : undefined) ??
    row.naming?.[field] ??
    row.saved?.[field];
  const isChange = (row: Row, field: Field): boolean =>
    row[field].trim() !== sentText(row, field);
  const isTyped = (row: Row): boolean =>
    isChange(row, "name") || isChange(row, "value");
  const layout = createLayoutHold();
  /** The status text while the pointer is down: Undo stands beside it. */
  let heldText = $state<string | null>(null);
  let focused: number | null = null;
  const errors = createRowErrors((change) => layout.settle(change), find);
  const setError = errors.set;
  const drop = (id: number): void => {
    rows = rows.filter((r) => r.id !== id);
  };

  // ---- Changes go out at once, the worker keeps their order; snapshots wait for the last answer.

  let waiting: TrackerSnapshot | null = null;
  let newest = o.snapshot;
  const sender = createSender(o.rpc, o.snapshot.source?.id ?? "", {
    // It also wakes the worker, which then writes what it has stored.
    lost(id) {
      const seen = (): void => {
        const row = rows.find((r) => r.naming?.id === id);
        if (row?.naming) row.naming.seen = true;
      };
      o.rpc("tracker.load", undefined).then((s) => {
        seen();
        take(isOlder(s, newest) ? newest : s);
      }, seen);
    },
    idle() {
      const s = waiting;
      waiting = null;
      if (s !== null) adoptSnapshot(s);
    },
  });
  const removals = createRemovals({
    line,
    sender,
    focus: o.focus,
    list: () => list,
    adoptList,
    showWaiting,
    drop,
    bringBack(row) {
      rows.push(row);
      errors.show(row.id);
      adoptList(list);
    },
    named: (name) => rows.find((r) => fold(r.name) === fold(name))?.id,
  });
  function take(s: TrackerSnapshot): void {
    if (isOlder(s, newest)) return;
    newest = s;
    line.synced((s.pendingDetails ?? []).length > 0);
    if (sender.busy) waiting = s;
    else adoptSnapshot(s);
  }

  function showList(): void {
    const shown = list.filter((d) => !removals.runs(d.name));
    rows = adopt(rows, shown, nextId);
  }
  function adoptList(next: readonly Detail[]): void {
    list = [...next];
    const listed = new Set(list.map((d) => fold(d.name)));
    for (const row of rows)
      if (
        row.saved !== null &&
        row.naming === null &&
        !listed.has(fold(row.saved.name)) &&
        // The row goes; what was typed in it must not go without a word.
        isTyped(row)
      )
        line.refuse(
          missingDetail(row.saved.name, wordsFor(newest.backend).place),
        );
    showList();
  }

  function showWaiting(pending: readonly PendingDetail[]): void {
    rows = withWaiting(rows, pending, nextId);
    showList(); // a row that Undo puts back takes its place
  }

  function adoptSnapshot(s: TrackerSnapshot): void {
    const failed = (s.failed ?? []).filter(
      (f) => f.type === "detail" && !announced.has(f.id),
    );
    for (const f of failed.toReversed()) {
      announced.add(f.id);
      line.refuse(failedLaterText(f.company, f.error));
      removals.refusedLater(f.id);
    }
    const pending = s.pendingDetails ?? [];
    const over: number[] = [];
    for (const row of [...rows]) {
      if (row.naming === null) continue;
      const { id } = row.naming;
      const now = standing(row.naming, pending, s.endedNames ?? []);
      if (now === "unknown") continue;
      if (now === "waits")
        Object.assign(row.naming, { waits: true, seen: true });
      else if (now === "doubt") {
        if (row.after !== undefined && !isTyped(row)) drop(row.id);
        row.kept = { ...NOTHING_KEPT };
        endNaming(row);
      } else {
        if (now === "written") nameWritten(row);
        else nameRefused(row, now.refused, announced.has(id));
        over.push(row.id);
      }
    }
    adoptList(settledDetails(s));
    showWaiting(pending);
    for (const { id } of failed) {
      const value = queued.get(id);
      const row = value && find(value.row);
      if (row && !isChange(row, "value")) row.value = value.text;
    }
    for (const id of over) release(id);
    if (failed.length === 0) return;
    o.rpc("tracker.ackFailed", { ids: failed.map((f) => f.id) }).catch(
      () => {},
    );
  }

  /** A change of a row begins: the last message and Undo go. When the click on Undo is what saves the field, that Undo is still done. */
  function startChange(): number {
    layout.settle(removals.offerEnds());
    return line.begin();
  }

  // ---- A row's name: one change at a time, and the rest of the row waits for its end.

  /** Sends a rename, or a new detail with the value it has. */
  function sendName(row: Row, name: string, action: number): void {
    const { id: rowId, saved } = row;
    const value = saved === null ? row.value.trim() : null;
    const change: DetailEdit =
      saved === null
        ? { kind: "add", name, value: value ?? "" }
        : { kind: "set", name: saved.name, field: "name", text: name };
    const id = crypto.randomUUID();
    row.naming = { id, name, value, waits: false, seen: false };
    sender.change(id, change, (answer) => {
      const now = find(rowId);
      const ok = accepted(answer, change, list);
      if (ok === null) {
        if (now && answer.status === "failed") nameRefused(now, answer.error);
        return release(rowId);
      }
      line.tell(action, ok.note ?? savedText(name), ok.waits);
      if (answer.status !== "done") {
        if (now?.naming) now.naming.waits = true;
        return;
      }
      if (now) nameWritten(now);
      adoptList(ok.next);
      release(rowId);
    });
  }

  function nameWritten(row: Row): void {
    if (row.naming === null) return;
    const { name } = row.naming;
    // The list may have shown it already, as a row of its own.
    const twin = rows.find((r) => r.id !== row.id && isSaved(r, name));
    if (twin) {
      if (isChange(twin, "value") && !isChange(row, "value"))
        row.value = twin.value;
      drop(twin.id);
    }
    endNaming(row, true);
  }

  /** `told`: the status line has it already. */
  function nameRefused(row: Row, error: TrackerErrorInfo, told = false): void {
    if (row.naming === null) return;
    const { name } = row.naming;
    const restored = row.after !== undefined && !isTyped(row);
    endNaming(row);
    if (restored) drop(row.id);
    else if (
      (error.code === "Duplicate" || error.code === "SchemaInvalid") &&
      fold(row.name) === fold(name)
    )
      return setError(row.id, "name", describeError(error).message);
    if (!told) line.refuse(refusal({ status: "failed", error }));
  }

  /** The row's name is settled: what was kept for it goes out. */
  function release(id: number): void {
    const row = rows.find((r) => r.id === id);
    if (row === undefined || row.naming !== null) return;
    const { name, value, remove, action } = row.kept;
    row.kept = { ...NOTHING_KEPT };
    if (remove) return removals.takeOut(row, action, id);
    if (row.saved !== null && value !== null && value !== row.saved.value)
      sendValue(row, value, action);
    if (name === null || name === row.saved?.name) return;
    const problem = nameProblem(id, name);
    if (problem !== null) setError(id, "name", problem);
    else sendName(row, name, action);
  }

  function sendValue(row: Row, text: string, action: number): void {
    if (row.saved === null) return;
    const { id } = row;
    const { name } = row.saved;
    const change: DetailEdit = { kind: "set", name, field: "value", text };
    const changeId = crypto.randomUUID();
    sent.set(id, text);
    sender.change(changeId, change, (answer) => {
      // Leaving the field again sends a refused text again.
      if (sent.get(id) === text) sent.delete(id);
      const now = find(id);
      const ok = accepted(answer, change, list);
      if (ok === null) return valueRefused(now, answer);
      if (now?.saved) now.saved = { ...now.saved, value: text };
      adoptList(ok.next);
      line.tell(action, ok.note ?? savedText(name), ok.waits);
      if (ok.waits) queued.set(changeId, { row: id, text });
    });
  }
  /** Under the row when the text is to blame. */
  function valueRefused(row: Row | undefined, answer: Answer): void {
    if (
      row !== undefined &&
      answer.status === "failed" &&
      answer.error.code === "SchemaInvalid"
    )
      setError(row.id, "value", describeError(answer.error).message);
    else line.refuse(refusal(answer));
  }

  // ---- What the user does.

  function nameProblem(id: number, name: string): string | null {
    const taken = rows.some(
      (r) => r.id !== id && fold(sentText(r, "name") ?? "") === fold(name),
    );
    return detailNameError(name) ?? (taken ? duplicateDetail(name) : null);
  }

  /** Saves what changed in the row, keeps it until the row's name is settled, or shows why it cannot be saved. */
  function commit(row: Row, field: Field, how: Leave): void {
    const { id } = row;
    row[field] = row[field].trim();
    // A name with an error holds the row's value back.
    if (field === "value" && errors.field(id) === "name") return;
    const isNew = row.saved === null && row.naming === null;
    // The limits bind what is written: a name as the sheet has it is never refused.
    if (isNew || (field === "name" && isChange(row, "name"))) {
      const problem = nameProblem(id, row.name);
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
    const problem =
      isNew || isChange(row, "value") ? detailValueError(row.value) : null;
    if (problem !== null) setError(id, "value", problem);
    if (isNew) {
      // Name and value go together, once the row is left.
      if (problem === null && (how === "enter" || how === "row"))
        sendName(row, row.name, startChange());
      return;
    }
    const value = problem === null && isChange(row, "value") ? row.value : null;
    const name = field === "name" && isChange(row, "name") ? row.name : null;
    if (row.naming !== null) return keep(row, field, { name, value });
    if (name === null && value === null) return;
    const action = startChange();
    // The value first: it need not wait for the name.
    if (value !== null) sendValue(row, value, action);
    if (name !== null) sendName(row, name, action);
  }

  function keep(row: Row, field: Field, texts: Pick<Row["kept"], Field>): void {
    const { kept } = row;
    const name = field === "name" ? texts.name : kept.name;
    if (name === kept.name && texts.value === kept.value) return;
    row.kept = { ...kept, name, value: texts.value, action: startChange() };
  }

  function pointer(down: boolean): void {
    heldText = down ? line.text : null;
    layout.pointer(down);
  }

  adoptSnapshot(o.snapshot);

  return {
    take,
    get rows() {
      return rows;
    },
    get status() {
      return heldText ?? line.text;
    },
    get canUndo() {
      return removals.canUndo;
    },
    /** After `close`: the page still has something to send, to show or to say. */
    get keeps() {
      return line.refused || rows.some((r) => !isSettled(r) || isTyped(r));
    },
    /** Text would be lost with the page. What is being typed is not: the page saves it when it closes. */
    get keepsText() {
      if (newest.readOnly) return false; // the page shows no fields
      const left = (r: Row) =>
        r.naming !== null || r.error !== "" || r.id !== focused;
      return rows.some((r) => left(r) && isTyped(r) && !isEmptyNew(r));
    },
    /** The section goes from the screen. What could not be saved yet stays in its field. */
    close(): void {
      removals.close();
      line.begin();
      focused = null;
      pointer(false); // its end does not come any more
      rows = rows.filter((r) => !isEmptyNew(r));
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
      if (how === "row" && isEmptyNew(row)) {
        layout.settle(() => {
          if (focused === id) return; // the click came back to it
          rows = rows.filter((r) => r.id !== id || !isEmptyNew(r));
        });
        return;
      }
      if (field !== null) commit(row, field, how);
      // Left by its button: a new row still has to say what it lacks.
      else if (how === "row" && row.saved === null && row.naming === null)
        commit(row, "name", how);
    },
    pointer,

    add(): void {
      const row = rows.find(isEmptyNew) ?? newRow(nextId());
      if (find(row.id) === undefined) rows.push(row);
      o.focus({ at: "name", id: row.id });
    },

    remove(id: number): void {
      const row = rows.find((r) => r.id === id);
      if (row === undefined || row.kept.remove) return;
      if (row.naming === null)
        return removals.takeOut(row, isEmptyNew(row) ? 0 : line.begin());
      row.kept = { ...row.kept, remove: true, action: startChange() };
    },

    undo: () => removals.undo(),
  };
}

export type DetailsController = ReturnType<typeof createDetailsController>;
