/** my-details PRD §6: the My details section's rows and writes. The component renders this; the rules live in my-details-rows.ts. */
import { untrack } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { callRpc } from "@/service/contract/tracker-rpc";
import type { Detail } from "@/tracker/details";
import { cleanDetailName, cleanDetailValue } from "@/tracker/details";
import type { TrackerErrorInfo } from "@/errors";
import { describeError } from "@/ui/shared/error-text";
import { describeOutcome } from "../sections/outcome";
import {
  GIVE_NAME,
  namesOthers,
  nameProblem,
  restoreIndex,
  resyncRows,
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

export function createMyDetails(rpc: typeof callRpc) {
  let rows = $state<DetailRow[]>([]);
  let message = $state("");
  let undo = $state<Undo | null>(null);
  let loaded = false;
  let nextId = 1;
  // Commits of one row run one after another, so a name and a value saved together both land.
  const chains = new SvelteMap<number, Promise<void>>();
  const newId = () => nextId++;

  const find = (id: number) => rows.find((r) => r.id === id);

  /** Brings the rows to the sheet's list. A queued write is not in the sheet yet, so the rows stay. */
  function sync(details: readonly Detail[], pendingWrites: number): void {
    untrack(() => {
      if (loaded && pendingWrites > 0) return;
      loaded = true;
      rows = resyncRows(rows, details, newId);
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

  /** Shows the outcome's words. Returns whether the write reached the sheet or the queue. */
  async function settle(
    out: WriteOutcome,
    name: string,
    doneText: string,
  ): Promise<boolean> {
    if (isGone(out)) {
      message = gone(name);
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

  function serial(id: number, job: () => Promise<void>): Promise<void> {
    const next = (chains.get(id) ?? Promise.resolve()).then(job);
    chains.set(
      id,
      next.catch(() => {}),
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
    r.error = "";
    const clean = cleanDetailName(r.name);
    if (r.saved !== null && clean === r.saved.name) return;
    if (r.saved === null && clean === "" && leaving && r.value === "") {
      dropEmpty(id);
      return;
    }
    if (clean === "") {
      r.error = GIVE_NAME;
      return;
    }
    const problem = nameProblem(r.name, namesOthers(rows, id));
    if (problem !== null) {
      r.error = problem;
      return;
    }
    undo = null;
    if (r.saved === null) {
      const value = cleanDetailValue(r.value);
      const vp = valueProblem(value);
      if (vp !== null) {
        r.error = vp;
        return;
      }
      const out = await attempt(() =>
        rpc("tracker.addDetail", { name: clean, value }),
      );
      if (await settle(out, clean, savedText(clean))) {
        r.saved = { name: clean, value };
        r.name = clean;
        r.value = value;
      }
      return;
    }
    const old = r.saved;
    const out = await attempt(() =>
      rpc("tracker.renameDetail", { name: old.name, newName: clean }),
    );
    if (await settle(out, clean, savedText(clean))) {
      r.saved = { name: clean, value: old.value };
      r.name = clean;
    }
  }

  /** Value commit for a written row; a new row keeps its value until it has a name. */
  function commitValue(id: number): Promise<void> {
    return serial(id, () => writeValue(id));
  }

  async function writeValue(id: number): Promise<void> {
    const r = find(id);
    if (r === undefined || r.saved === null) return;
    r.error = "";
    const clean = cleanDetailValue(r.value);
    if (clean === r.saved.value) return;
    const vp = valueProblem(clean);
    if (vp !== null) {
      r.error = vp;
      return;
    }
    undo = null;
    const name = r.saved.name;
    const out = await attempt(() =>
      rpc("tracker.setDetailValue", { name, value: clean }),
    );
    if (await settle(out, name, savedText(name))) {
      r.saved = { name, value: clean };
      r.value = clean;
    }
  }

  /** Adds an empty row at the end; returns its id so the caller can focus its Name. */
  function addRow(): number {
    undo = null;
    message = "";
    const row: DetailRow = {
      id: newId(),
      name: "",
      value: "",
      saved: null,
      error: "",
    };
    rows.push(row);
    return row.id;
  }

  /** Removes a row at once. Returns true when Undo is offered (the focus then moves to it). */
  async function remove(id: number): Promise<boolean> {
    const idx = rows.findIndex((r) => r.id === id);
    const r = rows[idx];
    if (r === undefined) return false;
    undo = null;
    if (r.saved === null) {
      rows.splice(idx, 1);
      return false;
    }
    const saved = r.saved;
    const above = rows
      .slice(0, idx)
      .filter((x) => x.saved !== null)
      .at(-1);
    const after = above?.saved?.name ?? null;
    rows.splice(idx, 1);
    const out = await attempt(() =>
      rpc("tracker.removeDetail", { name: saved.name }),
    );
    if (out.status === "failed" && !isGone(out)) {
      // Not removed in the sheet: the row is still there.
      rows.splice(Math.min(idx, rows.length), 0, r);
      message = describeOutcome(out) ?? "";
      return false;
    }
    if (isGone(out)) {
      message = gone(saved.name);
      await reload();
      return false;
    }
    const note = out.status === "done" ? "" : ` ${describeOutcome(out)}`;
    message = removedText(saved.name) + note;
    undo = { name: saved.name, value: saved.value, after };
    return true;
  }

  /** Puts the last removed detail back in its place. */
  async function restore(): Promise<void> {
    const u = undo;
    if (u === null) return;
    undo = null;
    const out = await attempt(() =>
      rpc("tracker.restoreDetail", {
        name: u.name,
        value: u.value,
        after: u.after,
      }),
    );
    if (out.status === "failed") {
      message = describeOutcome(out) ?? "";
      return;
    }
    const at = restoreIndex(rows, u.after);
    rows.splice(at, 0, {
      id: newId(),
      name: u.name,
      value: u.value,
      saved: { name: u.name, value: u.value },
      error: "",
    });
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
