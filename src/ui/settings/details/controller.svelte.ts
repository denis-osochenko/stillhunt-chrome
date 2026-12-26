// my-details PRD §6, HLD §7: all rules of the My details section, without DOM.
import { untrack } from "svelte";
import { SvelteSet } from "svelte/reactivity";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  nameProblem,
  oneLine,
  valueProblem,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import { describeError } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";
import { describeOutcome } from "../outcome";
import {
  buildRows,
  createRowIds,
  currentDetails,
  pickBase,
  removedFrom,
  type Field,
  type OwnCopy,
  type Row,
  type Typed,
} from "./row-list";
import { createMessage, failureText, type Failed } from "./message.svelte";
import { createRowTexts } from "./row-texts.svelte";

export type { Field, Row };

/** How a field was left: Enter, to another control of its row, or out of the row. */
export type How = "enter" | "leaveField" | "leaveRow";

export type FocusTarget =
  | { kind: "undo" }
  | { kind: "field"; id: number; field: Field }
  | { kind: "remove"; id: number };

interface Undo {
  id: number;
  removed: RemovedDetail;
  /** The queue entry of a removal answered "queued": it can be taken back from there. */
  queued: string | null;
}

/** Ends a task whose tracker is no longer the connected one. */
const SWITCHED = Symbol("another tracker");

const NO_NAME = "Give this detail a name.";

const isRemoved = (v: unknown): v is RemovedDetail =>
  typeof v === "object" && v !== null && "name" in v && "cells" in v;

export function createDetails(o: {
  rpc: Services["rpc"];
  snapshot: () => TrackerSnapshot;
  readSnapshot: Services["snapshots"]["read"];
  focus: (target: FocusTarget) => void;
}) {
  let own = $state.raw<OwnCopy | null>(null);
  const texts = createRowTexts();
  const { typed, errors, held, sending, untype, clearTyped, setError } = texts;
  let drafts = $state<number[]>([]);
  const adding = new SvelteSet<number>();
  const hidden = new SvelteSet<number>();
  const line = createMessage();
  let undoState = $state.raw<Undo | null>(null);
  const ids = createRowIds();
  /** Counts registrations taken back: the ids are not reactive by themselves. */
  let reverted = $state(0);
  let chain: Promise<unknown> = Promise.resolve();
  let asked = false;
  /** Counts the trackers shown: a task of an earlier one does nothing more. */
  let tracker = 0;

  /** The section is gone; the changes that wait their turn are still made. */
  let left = false;
  $effect(() => () => (left = true));

  // Tasks read through these functions: a $derived keeps its last value once the section is gone.
  const readBase = () => pickBase(o.snapshot(), own);
  const readList = () => currentDetails(readBase());
  const readEntries = () => ids.assign(readList());

  const base = $derived(readBase());
  const known = $derived(base.details !== undefined);
  const list = $derived(currentDetails(base));
  const entries = $derived.by(() => {
    void reverted;
    return ids.assign(list);
  });
  const rows = $derived(
    buildRows({ entries, drafts, adding, hidden, typed, errors }),
  );

  // Typed text, errors and Undo belong to the tracker they were made on.
  const sourceId = $derived(o.snapshot().source?.id);
  let shownId = untrack(() => sourceId);
  $effect.pre(() => {
    if (sourceId === shownId) return;
    shownId = sourceId;
    untrack(reset);
  });

  // A queued change ends in a later copy: saved, refused or discarded.
  $effect(() => {
    const now = base;
    untrack(() => follow(now));
  });

  // A copy stored without details: ask for a fresh load, once.
  $effect(() => {
    if (asked || known || base.error) return;
    asked = true;
    void o
      .rpc("tracker.refresh", undefined)
      .then((s) => {
        if (Array.isArray(s?.rows)) take(s);
      })
      .catch(() => {});
  });

  function take(copy: TrackerSnapshot): void {
    own = { copy, seen: o.snapshot() };
  }

  function reset(): void {
    tracker += 1;
    texts.clear();
    adding.clear();
    hidden.clear();
    drafts = [];
    line.reset();
    undoState = null;
  }

  function follow(now: TrackerSnapshot): void {
    const { gone, failed } = line.follow(now);
    // The removal did not happen: there is nothing to undo.
    if (undoState?.queued && gone.includes(undoState.queued)) undoState = null;
    if (failed.length > 0)
      void o.rpc("tracker.ackFailed", { ids: failed }).catch(() => {});
  }

  /** Changes run one after another, on the tracker they were made on. */
  function enqueue(task: () => Promise<void>): void {
    const mine = tracker;
    chain = chain
      .then(() => (mine === tracker ? task() : undefined))
      .catch((e) => {
        if (e !== SWITCHED) console.error(e);
      });
  }

  const entry = (id: number) => readEntries().find((e) => e.id === id);
  const isDraft = (id: number) => drafts.includes(id);
  const others = (id: number) =>
    readEntries()
      .filter((e) => e.id !== id)
      .map((e) => e.detail);

  function type(id: number, field: Field, text: string): void {
    const saved = isDraft(id) ? "" : (entry(id)?.detail[field] ?? "");
    if (text === saved && !sending.has(`${id}:${field}`)) untype(id, field);
    else typed.set(id, { ...typed.get(id), [field]: text });
  }

  function dropDraft(id: number): void {
    drafts = drafts.filter((d) => d !== id);
    texts.forget(id);
  }

  /** Takes the stored copy: it can be newer than what the page was given. `mine`: the tracker the caller works on. */
  async function readCopy(mine: number): Promise<void> {
    const copy = await o.readSnapshot().catch(() => null);
    // No effect sees the switch any more.
    if (left && copy && copy.source?.id !== shownId) tracker += 1;
    if (mine !== tracker) throw SWITCHED;
    if (copy) take(copy);
  }

  /** Sends one change and takes the copy stored after it; `text` is its message once it is saved. */
  async function send(
    change: DetailChange,
    text: string,
  ): Promise<WriteOutcome> {
    undoState = null;
    line.start();
    const mine = tracker;
    let out: WriteOutcome;
    try {
      out = await o.rpc("tracker.changeDetails", { change });
    } catch (e) {
      out = { status: "failed", error: e as Failed["error"] };
    }
    await readCopy(mine);
    if (out.status === "failed") return out;
    line.say(describeOutcome(out) ?? text);
    if (out.status === "queued") {
      line.wait(out.id, change, text);
      // Its end can be in the copy already; once the section is gone, the next visit reports it.
      if (!left) follow(readBase());
    }
    return out;
  }

  function refused(
    id: number,
    out: Failed,
    unregister: (() => void) | null,
  ): void {
    if (unregister) {
      unregister();
      reverted += 1;
    }
    if (out.error.code === "Duplicate") setError(id, "name", out.error.message);
    else line.say(failureText(out));
  }

  /** Writes the texts that waited for the row's error to go. */
  async function release(id: number): Promise<void> {
    for (const field of ["name", "value"] as const)
      if (!errors.get(id) && held.delete(`${id}:${field}`))
        await save(id, field, typed.get(id)?.[field]);
  }

  /** One field of a saved row; `text` is what was typed when it was left. */
  async function save(
    id: number,
    field: Field,
    text: string | undefined,
  ): Promise<void> {
    const row = entry(id);
    if (!row) return;
    const key = `${id}:${field}`;
    const saved = row.detail[field];
    if (text === undefined || text === saved || oneLine(text) === saved) {
      clearTyped(id, field, text);
      held.delete(key);
      if (errors.get(id)?.field !== field) return;
      errors.delete(id);
      return release(id);
    }
    const problem =
      field === "name" ? nameProblem(text, others(id)) : valueProblem(text);
    if (problem !== null) return setError(id, field, problem);
    const error = errors.get(id);
    if (error && error.field !== field) {
      held.add(key);
      return;
    }
    errors.delete(id);
    held.delete(key);
    const sent = oneLine(text);
    const { name } = row.detail;
    const unregister = field === "name" ? ids.register(sent, id) : null;
    sending.add(key);
    const out = await send(
      field === "name"
        ? { kind: "rename", name, to: sent }
        : { kind: "setValue", name, value: sent },
      `${field === "name" ? sent : name} saved.`,
    );
    sending.delete(key);
    if (out.status === "failed") return refused(id, out, unregister);
    clearTyped(id, field, text);
    await release(id);
  }

  async function addRow(id: number, field: Field, left: Typed): Promise<void> {
    // An earlier run added it: this is a change of a saved row.
    if (!isDraft(id)) return save(id, field, left[field]);
    const { name = "", value = "" } = left;
    const nameError = nameProblem(name, others(id));
    if (nameError !== null) return setError(id, "name", nameError);
    const valueError = valueProblem(value);
    if (valueError !== null) return setError(id, "value", valueError);
    errors.delete(id);
    const sent = oneLine(name);
    const unregister = ids.register(sent, id);
    adding.add(id);
    sending.add(`${id}:name`).add(`${id}:value`);
    const out = await send(
      { kind: "add", name: sent, value: oneLine(value) },
      `${sent} saved.`,
    );
    sending.delete(`${id}:name`);
    sending.delete(`${id}:value`);
    adding.delete(id);
    if (out.status === "failed") return refused(id, out, unregister);
    drafts = drafts.filter((d) => d !== id);
    clearTyped(id, "name", left.name);
    clearTyped(id, "value", left.value);
  }

  function commit(id: number, field: Field, how: How): void {
    const left: Typed = { ...typed.get(id) };
    if (!isDraft(id) || adding.has(id)) {
      enqueue(() => save(id, field, left[field]));
      return;
    }
    if (oneLine(left.name ?? "") !== "") {
      enqueue(() => addRow(id, field, left));
      return;
    }
    if (how === "leaveField") return;
    if (how === "leaveRow" && oneLine(left.value ?? "") === "") dropDraft(id);
    else setError(id, "name", NO_NAME);
  }

  function add(): void {
    const id = ids.next();
    drafts = [...drafts, id];
    o.focus({ kind: "field", id, field: "name" });
  }

  async function removeRow(id: number): Promise<void> {
    // Its add failed: nothing is in the sheet.
    if (isDraft(id)) return dropDraft(id);
    const row = entry(id);
    if (!row) {
      hidden.delete(id);
      return;
    }
    const { name } = row.detail;
    const local = removedFrom(readList(), row.detail);
    const out = await send({ kind: "remove", name }, `${name} removed.`);
    if (out.status === "failed") {
      hidden.delete(id);
      line.say(failureText(out));
      return;
    }
    texts.forget(id);
    hidden.delete(id);
    undoState = {
      id,
      removed:
        out.status === "done" && isRemoved(out.result) ? out.result : local,
      queued: out.status === "queued" ? out.id : null,
    };
    o.focus({ kind: "undo" });
  }

  function remove(id: number): void {
    if (isDraft(id) && !adding.has(id)) return dropDraft(id);
    hidden.add(id);
    enqueue(() => removeRow(id));
  }

  async function restore(u: Undo): Promise<void> {
    const { name } = u.removed;
    const back = `${name} is back in the list.`;
    ids.register(name, u.id);
    const cancelled = u.queued === null ? false : await cancel(u, u.queued);
    if (cancelled === null) return;
    // As the sheet had it, when the removal went out: the page knows less.
    const record = u.queued === null ? undefined : line.takenBy(u.queued);
    if (cancelled && !record) line.say(back);
    else {
      const out = await send(
        { kind: "restore", removed: record ?? u.removed },
        back,
      );
      // The removal did not reach the sheet: the row is there, with another value by now.
      const there =
        cancelled && out.status === "failed" && out.error.code === "Duplicate";
      if (there) line.say(back);
      else if (out.status === "failed") {
        // Nothing changed, so it can be tried again.
        undoState = u;
        line.say(failureText(out));
        return;
      }
    }
    o.focus({ kind: "remove", id: u.id });
  }

  /** Takes a waiting removal out of the queue; false: it is not there any more; null: this failed and Undo stays. */
  async function cancel(u: Undo, id: string): Promise<boolean | null> {
    const mine = tracker;
    let answer: "cancelled" | "notFound";
    try {
      answer = await o.rpc("tracker.cancelPending", { id });
    } catch (e) {
      if (mine !== tracker) throw SWITCHED;
      line.say(describeError(e).message);
      undoState = u;
      return null;
    }
    line.start();
    await readCopy(mine);
    return answer === "cancelled";
  }

  function undo(): void {
    const u = undoState;
    if (!u) return;
    undoState = null;
    line.clear();
    enqueue(() => restore(u));
  }

  return {
    get rows() {
      return rows;
    },
    get known() {
      return known;
    },
    get message() {
      return line.text;
    },
    get undoable() {
      return undoState !== null;
    },
    add,
    type,
    commit,
    remove,
    undo,
  };
}
