/** my-details PRD §6: the My details section's rows and writes. The component renders this; the rules live in my-details-rows.ts. */
import { untrack } from "svelte";
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { callRpc } from "@/service/contract/tracker-rpc";
import type { Detail } from "@/tracker/details";
import { cleanDetailName, cleanDetailValue } from "@/tracker/details";
import type { TrackerErrorInfo } from "@/errors";
import { isDetailFailure, type FailedWrite } from "@/service/contract/snapshot";
import { describeError } from "@/ui/shared/error-text";
import { describeOutcome } from "../sections/outcome";
import {
  nameChanged,
  namesOthers,
  nameProblem,
  newRow,
  restoreIndex,
  resyncRows,
  valueChanged,
  valueProblem,
  type DetailRow,
} from "./my-details-rows";

/** What Undo puts back: the removed detail, its value and the name of the row above it (null: first). */
export interface Undo {
  name: string;
  value: string;
  after: string | null;
}

const gone = (name: string) => `“${name}” is no longer in your sheet.`;
const removedText = (name: string) => `${name} removed.`;
const restoredText = (name: string) => `${name} restored.`;
const savedText = (name: string) => `${name} saved.`;
const refusedText = (name: string, reason: string) =>
  `Could not save “${name}”: ${reason}`;

/** A write whose try never got an outcome (the call threw) is a failed one. */
async function attempt(
  call: () => Promise<WriteOutcome>,
): Promise<WriteOutcome> {
  try {
    return await call();
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    const error: TrackerErrorInfo = {
      code:
        typeof code === "string"
          ? (code as TrackerErrorInfo["code"])
          : "Unknown",
      message: describeError(e).message,
    };
    return { status: "failed", error };
  }
}

const isGone = (o: WriteOutcome): boolean =>
  o.status === "failed" && o.error.code === "RowNotFound";

/** The row's write, with the names it may hold meanwhile (see DetailRow.pending). */
async function inFlight(
  r: DetailRow,
  names: string[],
  call: () => Promise<WriteOutcome>,
): Promise<WriteOutcome> {
  r.pending = names;
  try {
    return await attempt(call);
  } finally {
    r.pending = [];
  }
}

export function createMyDetails(rpc: typeof callRpc) {
  let rows = $state<DetailRow[]>([]);
  let message = $state("");
  let undo = $state<Undo | null>(null);
  let loaded = false;
  // Failed writes this section has reported; the ids are acknowledged, so each is shown once.
  const reported = new SvelteSet<string>();
  let nextId = 1;
  // Commits of one row run one after another, so a name and a value saved together both land.
  const chains = new SvelteMap<number, Promise<void>>();
  const newId = () => nextId++;

  const find = (id: number) => rows.find((r) => r.id === id);

  /** The words for one refused detail write: a row the sheet no longer has, or the reason. */
  function refusedWords(f: FailedWrite): string {
    const name = f.name ?? f.key;
    if (f.error.code === "RowNotFound") return gone(name);
    return refusedText(name, describeError(f.error).message);
  }

  /** Shows the refused detail writes not shown yet, oldest first, and acknowledges them all. */
  function reportRefused(failed: readonly FailedWrite[]): void {
    const fresh = failed
      .filter((f) => isDetailFailure(f) && !reported.has(f.id))
      .sort((a, b) => a.at - b.at);
    if (fresh.length === 0) return;
    for (const f of fresh) reported.add(f.id);
    message = fresh.map(refusedWords).join(" ");
    rpc("tracker.ackFailed", { ids: fresh.map((f) => f.id) }).catch(() => {});
  }

  /**
   * Brings the rows to the sheet's list. A queued write is not in the sheet yet, so
   * the rows stay. Refused detail writes are reported.
   */
  function sync(
    details: readonly Detail[],
    pendingWrites: number,
    failed: readonly FailedWrite[] = [],
  ): void {
    untrack(() => {
      reportRefused(failed);
      if (loaded && pendingWrites > 0) return;
      loaded = true;
      const next = resyncRows(rows, details, newId);
      // A row with typed text the sheet has dropped: its text cannot be saved, so it says so.
      const lost = rows.find(
        (r) =>
          r.saved !== null &&
          r.pending.length === 0 &&
          (nameChanged(r) || valueChanged(r)) &&
          !next.some((x) => x.id === r.id),
      );
      rows = next;
      if (lost?.saved) message = gone(lost.saved.name);
    });
  }

  /** The sheet's current list, after a write found its row gone. */
  async function reload(): Promise<void> {
    try {
      const s = await rpc("tracker.refresh", undefined);
      rows = resyncRows(rows, s.details, newId);
    } catch {
      /* the list stays as it is */
    }
  }

  /**
   * Shows the outcome's words. `missing` is the name the row had in the sheet, for the
   * "no longer in your sheet" message. Returns whether the write reached the sheet or the queue.
   */
  async function settle(
    out: WriteOutcome,
    missing: string,
    doneText: string,
  ): Promise<boolean> {
    if (isGone(out)) {
      message = gone(missing);
      await reload();
      return false;
    }
    if (out.status === "done") {
      message = doneText;
      return true;
    }
    message = describeOutcome(out) ?? "";
    return out.status === "queued";
  }

  /** Drops a new row that has neither a name nor a value. */
  function dropEmpty(id: number): void {
    const i = rows.findIndex((x) => x.id === id);
    const r = rows[i];
    if (
      r !== undefined &&
      r.saved === null &&
      r.name === "" &&
      r.value === ""
    ) {
      rows.splice(i, 1);
    }
  }

  function serial<T>(id: number, job: () => Promise<T>): Promise<T> {
    const next = (chains.get(id) ?? Promise.resolve()).then(job);
    chains.set(
      id,
      next.then(
        () => {},
        () => {},
      ),
    );
    return next;
  }

  /** Name commit: `leaving` is a blur (a new row left empty then disappears). */
  function commitName(id: number, leaving: boolean): Promise<void> {
    return serial(id, () => writeName(id, leaving));
  }

  async function writeName(id: number, leaving: boolean): Promise<void> {
    const r = find(id);
    if (r === undefined) return;
    r.nameError = "";
    const clean = cleanDetailName(r.name);
    if (r.saved !== null && clean === r.saved.name) return;
    if (r.saved === null && clean === "" && r.value === "") {
      // Nothing typed yet: a new row left empty disappears, one that is only being passed through waits.
      if (leaving) dropEmpty(id);
      return;
    }
    const problem = nameProblem(r.name, namesOthers(rows, id));
    if (problem !== null) {
      r.nameError = problem;
      return;
    }
    undo = null;
    if (r.saved === null) {
      const value = cleanDetailValue(r.value);
      const vp = valueProblem(value);
      if (vp !== null) {
        r.valueError = vp;
        return;
      }
      const out = await inFlight(r, [clean], () =>
        rpc("tracker.addDetail", { name: clean, value }),
      );
      if (await settle(out, clean, savedText(clean))) {
        // The text typed meanwhile stays: only the saved copy moves on.
        r.saved = { name: clean, value };
      }
      return;
    }
    const old = r.saved;
    const out = await inFlight(r, [old.name, clean], () =>
      rpc("tracker.renameDetail", { name: old.name, newName: clean }),
    );
    // The row is gone under its old name: that is the name the message names.
    if (await settle(out, old.name, savedText(clean))) {
      r.saved = { name: clean, value: old.value };
    }
  }

  /** Value commit for a written row; a new row keeps its value until it has a name. */
  function commitValue(id: number): Promise<void> {
    return serial(id, () => writeValue(id));
  }

  async function writeValue(id: number): Promise<void> {
    const r = find(id);
    if (r === undefined || r.saved === null) return;
    r.valueError = "";
    const clean = cleanDetailValue(r.value);
    if (clean === cleanDetailValue(r.saved.value)) return;
    // The value is saved under the row's name, so a name the list refuses holds the value back.
    const blocked = nameChanged(r)
      ? nameProblem(r.name, namesOthers(rows, id))
      : null;
    if (blocked !== null) {
      r.nameError = blocked;
      return;
    }
    const vp = valueProblem(clean);
    if (vp !== null) {
      r.valueError = vp;
      return;
    }
    undo = null;
    const name = r.saved.name;
    const out = await inFlight(r, [name], () =>
      rpc("tracker.setDetailValue", { name, value: clean }),
    );
    if (await settle(out, name, savedText(name))) {
      r.saved = { name, value: clean };
    }
  }

  /** Adds an empty row at the end; returns its id so the caller can focus its Name. */
  function addRow(): number {
    undo = null;
    message = "";
    const row = newRow(newId(), "", "", null);
    rows.push(row);
    return row.id;
  }

  /**
   * Removes a row at once. Returns true when Undo is offered (the focus then moves to it).
   * The row stays on the page until the sheet answers, so a refused removal leaves it as it was.
   */
  async function remove(id: number): Promise<boolean> {
    undo = null;
    return serial(id, () => removeRow(id));
  }

  async function removeRow(id: number): Promise<boolean> {
    const idx = rows.findIndex((r) => r.id === id);
    const r = rows[idx];
    if (r === undefined) return false;
    if (r.saved === null) {
      rows.splice(idx, 1);
      return false;
    }
    const saved = r.saved;
    // Undo goes back after the nearest row above that is not being removed itself.
    const above = rows
      .slice(0, idx)
      .filter((x) => x.saved !== null && !x.removing)
      .at(-1);
    const after = above?.saved?.name ?? null;
    r.removing = true;
    const out = await inFlight(r, [saved.name], () =>
      rpc("tracker.removeDetail", { name: saved.name }),
    );
    if (isGone(out)) {
      r.removing = false;
      message = gone(saved.name);
      await reload();
      return false;
    }
    if (out.status === "failed") {
      // Not removed in the sheet: the row stays as it was.
      r.removing = false;
      message = describeOutcome(out) ?? "";
      return false;
    }
    const at = rows.findIndex((x) => x.id === id);
    if (at >= 0) rows.splice(at, 1);
    const note = out.status === "done" ? "" : ` ${describeOutcome(out)}`;
    message = removedText(saved.name) + note;
    undo = { name: saved.name, value: saved.value, after };
    return true;
  }

  /**
   * Puts the last removed detail back in its place. The row is shown at once, as it
   * will be, and stays only when the sheet accepts it. A refused undo keeps Undo offered.
   */
  async function restore(): Promise<void> {
    const u = undo;
    if (u === null) return;
    undo = null;
    const r = newRow(
      newId(),
      u.name,
      u.value,
      { name: u.name, value: u.value },
      [u.name],
    );
    const id = r.id;
    rows.splice(restoreIndex(rows, u.after), 0, r);
    const out = await attempt(() =>
      rpc("tracker.restoreDetail", {
        name: u.name,
        value: u.value,
        after: u.after,
      }),
    );
    // Rows in the list are proxies: find them by id, not by the object pushed.
    const shown = find(id);
    if (shown !== undefined) shown.pending = [];
    if (out.status === "failed") {
      const at = rows.findIndex((x) => x.id === id);
      if (at >= 0) rows.splice(at, 1);
      undo = u;
      message = describeOutcome(out) ?? "";
      return;
    }
    const note = out.status === "done" ? "" : ` ${describeOutcome(out)}`;
    message = restoredText(u.name) + note;
  }

  return {
    get rows(): DetailRow[] {
      return rows;
    },
    get message(): string {
      return message;
    },
    get undo(): Undo | null {
      return undo;
    },
    sync,
    commitName,
    commitValue,
    addRow,
    remove,
    restore,
  };
}
