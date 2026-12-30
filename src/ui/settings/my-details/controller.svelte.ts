/**
 * State of the My details section (my-details HLD §9, LLD §8.2): what leaving a field, adding,
 * removing and Undo send, one change after another, and what their outcomes show.
 */
/* eslint-disable svelte/prefer-svelte-reactivity -- the maps and sets are plain bookkeeping; what shows is $state */
import { untrack } from "svelte";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  applyDetailChange,
  detailNameError,
  detailValueError,
  duplicateDetail,
  type Detail,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import { describeError } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";
import { shownDetails } from "@/ui/shared/shown-details";
import { accepted, ask, refusal, type Answer } from "./answers";
import { adopt, isEmptyNew, newRow, type Field, type Row } from "./detail-rows";
import {
  failedLaterText,
  putBackText,
  removedText,
  savedText,
} from "./detail-text";

/** Where the focus goes; `name` is the Name field of a row. */
export type FocusTarget =
  { at: "name"; id: number } | { at: "undo" } | { at: "add" };

/** How a field is left: Enter, to another control of its row, out of the row, or with the whole window. */
export type Leave = "enter" | "field" | "row" | "window";

/** A removal and what its Undo needs. */
interface Removal {
  name: string;
  row: Row;
  /** Unknown while the removal runs. */
  outcome:
    /** `entry`: the queue entry of a removal that waited. */
    { back: RemovedDetail; entry: string | undefined } | "refused" | null;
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
  let status = $state("");
  let undo = $state.raw<Removal | null>(null);

  /** Rows whose removal has not run yet; the list still has their details. */
  const leaving = new Map<number, Row>();
  /** Per row, the texts already on their way to the sheet. */
  const sent = new Map<number, Partial<Detail>>();
  /** New rows whose `add` is on its way. */
  const adding = new Set<number>();
  const announced = new Set<string>(); // failed changes already shown

  const find = (id: number): Row | undefined =>
    rows.find((r) => r.id === id) ?? leaving.get(id);
  const isChange = (row: Row, field: Field): boolean =>
    row[field].trim() !== (sent.get(row.id)?.[field] ?? row.saved?.[field]);

  // ---- Layout changes wait for the pointer: a button that moves under it loses the click.

  let pointerDown = false;
  let held: Array<() => void> = [];
  let focused: number | null = null;
  /** The errors as they will show; `rows` follows when the pointer is up. */
  const errors = new Map<number, { field: Field; text: string }>();

  function settleLayout(change: () => void): void {
    if (pointerDown) held.push(change);
    else change();
  }
  function setError(id: number, field: Field | null, text = ""): void {
    if (field === null) errors.delete(id);
    else errors.set(id, { field, text });
    settleLayout(() => showError(id));
  }
  function showError(id: number): void {
    const row = find(id);
    const e = errors.get(id);
    if (row === undefined) return;
    row.error = e?.text ?? "";
    row.wrong = e?.field ?? null;
  }

  // ---- The status line. A success never replaces the text of a later action.

  let actions = 0;
  let told = 0;
  function tell(action: number, text: string): void {
    if (action < told) return;
    told = action;
    status = text;
  }

  // ---- The chain: sends run one after another; snapshots wait for its end.

  let chain = Promise.resolve();
  let running = 0;
  let waiting: TrackerSnapshot | null = null;

  function enqueue(run: () => Promise<void>): void {
    running++;
    chain = chain.then(run).finally(() => {
      running--;
      if (running > 0 || waiting === null) return;
      const s = waiting;
      waiting = null;
      adoptSnapshot(s);
    });
  }

  function adoptList(next: readonly Detail[]): void {
    list = [...next];
    const gone = new Set(
      [...leaving.values()].map((r) => fold(r.saved?.name ?? "")),
    );
    rows = adopt(
      rows,
      list.filter((d) => !gone.has(fold(d.name))),
      nextId,
    );
  }

  function adoptSnapshot(s: TrackerSnapshot): void {
    adoptList(shownDetails(s));
    const failed = (s.failed ?? []).filter(
      (f) => f.type === "detail" && !announced.has(f.id),
    );
    if (failed.length === 0) return;
    for (const f of failed) announced.add(f.id);
    status = failed
      .toReversed()
      .map((f) => failedLaterText(f.company, f.error))
      .join(" ");
    o.rpc("tracker.ackFailed", { ids: failed.map((f) => f.id) }).catch(
      () => {},
    );
  }

  $effect(() => {
    const s = o.snapshot();
    untrack(() => {
      if (running > 0) waiting = s;
      else adoptSnapshot(s);
    });
  });

  /** Shows a refused `add` or `set`: under the row when its text is to blame. */
  function refused(id: number, field: Field, answer: Answer): void {
    const code = answer.status === "failed" ? answer.error.code : "";
    if (
      answer.status === "failed" &&
      (code === "Duplicate" || code === "SchemaInvalid")
    )
      setError(id, field, describeError(answer.error).message);
    else status = refusal(answer);
  }

  /** A change of a row begins: the last message and Undo go. */
  function startChange(id: number, texts: Partial<Detail>): number {
    sent.set(id, { ...sent.get(id), ...texts });
    status = "";
    undo = null;
    return ++actions;
  }
  /** The text is no longer on its way, so leaving the field again sends it again. */
  function arrived(id: number, texts: Partial<Detail>): void {
    const left = { ...sent.get(id) };
    if (left.name === texts.name) delete left.name;
    if (left.value === texts.value) delete left.value;
    sent.set(id, left);
  }

  function sendAdd(id: number, detail: Detail): void {
    const action = startChange(id, detail);
    adding.add(id);
    enqueue(async () => {
      const change: DetailChange = { kind: "add", ...detail };
      const answer = await ask(o.rpc, change);
      adding.delete(id);
      arrived(id, detail);
      const ok = accepted(answer, change, list);
      if (ok === null) return refused(id, "name", answer);
      const row = find(id);
      if (row) row.saved = detail;
      adoptList(ok.next);
      tell(action, ok.note ?? savedText(detail.name));
    });
  }

  function sendSet(id: number, field: Field, text: string): void {
    const texts = { [field]: text };
    const action = startChange(id, texts);
    enqueue(async () => {
      const saved = find(id)?.saved ?? null;
      // A refused `add` has nothing in the sheet to change.
      if (saved === null || saved[field] === text) return arrived(id, texts);
      const change: DetailChange = {
        kind: "set",
        name: saved.name,
        field,
        text,
      };
      const answer = await ask(o.rpc, change);
      arrived(id, texts);
      const ok = accepted(answer, change, list);
      if (ok === null) return refused(id, field, answer);
      const now = { ...saved, ...texts };
      const row = find(id);
      if (row) row.saved = now;
      adoptList(ok.next);
      tell(action, ok.note ?? savedText(now.name));
    });
  }

  // ---- Remove and Undo.

  /** Ends the offer of an Undo that has nothing to undo. */
  function withdraw(removal: Removal, to: FocusTarget): void {
    removal.outcome = "refused";
    if (undo !== removal) return;
    o.focus(to, true);
    undo = null;
  }

  async function runRemoval(removal: Removal, action: number): Promise<void> {
    const { row } = removal;
    const { saved } = find(row.id) ?? row;
    if (saved === null) {
      // The `add` before it was refused: there is nothing to remove.
      leaving.delete(row.id);
      withdraw(removal, { at: "add" });
      return;
    }
    const at = list.findIndex((d) => fold(d.name) === fold(saved.name));
    const place = {
      ...saved,
      after: list[at - 1]?.name ?? null,
      offset: 1,
      row: Math.max(at, 0) + 1,
    };
    const change: DetailChange = { kind: "remove", name: saved.name };
    const answer = await ask(o.rpc, change);
    leaving.delete(row.id);
    const ok = accepted(answer, change, list);
    if (ok !== null) {
      removal.outcome = { back: ok.removed ?? place, entry: ok.entry };
      adoptList(ok.next);
      if (ok.note !== null) tell(action, ok.note);
      return;
    }
    status = refusal(answer);
    const gone =
      answer.status === "failed" && answer.error.code === "RowNotFound";
    if (!gone) {
      rows.push(row);
      showError(row.id);
      adoptList(list);
    }
    withdraw(removal, gone ? { at: "add" } : { at: "name", id: row.id });
  }

  async function runUndo(removal: Removal, action: number): Promise<void> {
    const { outcome } = removal;
    if (outcome === null || outcome === "refused") return;
    const change: DetailChange = { kind: "restore", ...outcome.back };
    let next: readonly Detail[] | null = null;
    let note: string | null = null;
    if (outcome.entry !== undefined) {
      const { entry } = outcome;
      try {
        const answer = await o.rpc("tracker.cancelPending", { id: entry });
        if (answer === "cancelled") next = applyDetailChange(list, change);
      } catch (e) {
        status = describeError(e).message;
        return;
      }
    }
    if (next === null) {
      const answer = await ask(o.rpc, change);
      const ok = accepted(answer, change, list);
      if (ok === null) {
        status = refusal(answer);
        return;
      }
      next = ok.next;
      note = ok.note;
    }
    adoptList(next);
    tell(action, note ?? putBackText(removal.name));
    const back = rows.find(
      (r) => fold(r.saved?.name ?? "") === fold(outcome.back.name),
    );
    if (undo !== removal) return;
    if (back) o.focus({ at: "name", id: back.id }, true);
    undo = null;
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
        const unfinished = how === "window" && fold(row.name) === "";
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
      sendSet(id, "name", row.name);
    // Also a value that waited for the name.
    if (valueProblem === null && isChange(row, "value"))
      sendSet(id, "value", row.value);
  }

  return {
    get rows() {
      return rows;
    },
    get status() {
      return status;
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
        settleLayout(() => {
          if (focused === id) return; // the click came back to it
          rows = rows.filter((r) => r.id !== id || !isEmptyNew(r));
        });
        return;
      }
      if (field !== null) commit(row, field, how);
    },
    /** The pointer went down, or its click is over. */
    pointer(down: boolean): void {
      pointerDown = down;
      if (down) return;
      const changes = held;
      held = [];
      for (const change of changes) change();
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
      const name = sent.get(id)?.name ?? row.saved?.name ?? row.name.trim();
      rows = rows.filter((r) => r.id !== id);
      if (row.saved === null && !adding.has(id)) {
        o.focus({ at: "add" });
        return;
      }
      leaving.set(id, row);
      const removal: Removal = { name, row, outcome: null, undoing: false };
      undo = removal;
      tell(++actions, removedText(name));
      const action = actions;
      o.focus({ at: "undo" });
      enqueue(() => runRemoval(removal, action));
    },

    undo(): void {
      const removal = undo;
      if (removal === null || removal.undoing) return;
      removal.undoing = true;
      status = "";
      const action = ++actions;
      enqueue(async () => {
        await runUndo(removal, action);
        removal.undoing = false;
      });
    },
  };
}
