/** my-details HLD §6: the rules of the My details section: one row per detail, saved field by field, with one write at a time. */
import type { TrackerErrorInfo } from "@/errors";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  cleanDetailText,
  detailGone,
  detailNameError,
  detailsOrDefault,
  sameDetailName,
  type Detail,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import { describeError } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";
import { describeOutcome } from "../shared/outcome";

export interface EditRow {
  /** Stable while the row lives, so its fields keep focus across saves and loads. */
  readonly key: number;
  /** The name the row has in the sheet; null for a new row that is not written yet. */
  saved: string | null;
  /** The text in the Name and Value fields. */
  name: string;
  value: string;
  /** The text last written or read: a field is saved only when it differs. */
  sentName: string;
  sentValue: string;
  /** Shown under the row; nothing is written while it stands. */
  error: string;
}

/** What Undo needs: the removed row as the sheet had it, and its place in the list. */
interface Undo {
  removed: RemovedDetail;
  name: string;
  value: string;
  index: number;
}

/** Codes whose message belongs to the row that was typed in. */
const ROW_ERRORS: ReadonlySet<string> = new Set(["Duplicate", "SchemaInvalid"]);

export function createDetailsEditor(deps: {
  rpc: Services["rpc"];
  snapshot: () => TrackerSnapshot;
}) {
  let nextKey = 0;
  let rows = $state<EditRow[]>([]);
  let message = $state("");
  let undo = $state<Undo | null>(null);
  let busy = false;
  let synced = false;
  let behind = false;
  /** Ids of the failed changes already said. */
  const reported: string[] = [];
  let chain: Promise<unknown> = Promise.resolve();

  const rowOf = (d: Detail, saved: string | null): EditRow => ({
    key: nextKey++,
    saved,
    name: d.name,
    value: d.value,
    sentName: d.name,
    sentValue: d.value,
    error: "",
  });
  // Rows are found again by key: a write may settle after the list was rebuilt.
  const find = (key: number): EditRow | undefined =>
    rows.find((r) => r.key === key);
  const othersOf = (row: EditRow): string[] =>
    rows.flatMap((r) =>
      r.key !== row.key && r.saved !== null ? [r.saved] : [],
    );

  /**
   * A change that waited in the queue and was refused later has no caller left to tell, so the snapshot carries it
   * (my-details HLD §6.1). Each is said once in the line under the list, then acknowledged.
   */
  function report(s: TrackerSnapshot): void {
    const fresh = (s.failed ?? []).filter(
      (f) => f.type === "changeDetail" && !reported.includes(f.id),
    );
    const newest = fresh[0];
    if (newest === undefined) return;
    reported.push(...fresh.map((f) => f.id));
    const { error } = newest;
    message =
      error.code === "RowNotFound"
        ? error.message
        : (describeOutcome({ status: "failed", error }) ?? "");
    deps
      .rpc("tracker.ackFailed", { ids: fresh.map((f) => f.id) })
      .catch(() => undefined);
  }

  /**
   * Takes the list of the current snapshot. A field the user changed keeps
   * its text and unsaved new rows stay at the end. While a write runs or
   * waits in the queue the list on screen is ahead of the snapshot, so the
   * snapshot waits, unless `force` says the sheet turned out to differ. Then
   * the row `reset` (the one whose write was refused) takes the sheet's text;
   * what is typed in every other row stays.
   */
  function take(force: boolean, reset: number | null): void {
    const s = deps.snapshot();
    report(s);
    if (!force && synced && (busy || s.pendingWrites > 0)) {
      behind = true;
      return;
    }
    behind = false;
    synced = true;
    const next = detailsOrDefault(s.details).map((d) => {
      const row = rows.find(
        (r) => r.saved !== null && sameDetailName(r.saved, d.name),
      );
      if (row === undefined) return rowOf(d, d.name);
      const fresh = row.key === reset;
      if (fresh || row.name === row.sentName) row.name = d.name;
      if (fresh || row.value === row.sentValue) row.value = d.value;
      if (fresh) row.error = "";
      row.saved = d.name;
      row.sentName = d.name;
      row.sentValue = d.value;
      return row;
    });
    // A detail the user was typing in is gone from the sheet: say so, never drop the text in silence.
    const lost = rows.find(
      (r) =>
        r.saved !== null &&
        r.key !== reset &&
        !next.includes(r) &&
        (r.name !== r.sentName || r.value !== r.sentValue),
    );
    if (lost?.saved != null) message = detailGone(lost.saved);
    rows = [...next, ...rows.filter((r) => r.saved === null)];
  }
  const sync = (): void => take(false, null);

  /** One write at a time, in the order asked: each job sees what the one before it left. */
  function run<T>(job: () => Promise<T>): Promise<T> {
    const next = chain.then(async () => {
      busy = true;
      try {
        return await job();
      } finally {
        busy = false;
        if (behind) sync();
      }
    });
    chain = next.catch(() => undefined);
    return next;
  }

  async function send(change: DetailChange): Promise<WriteOutcome> {
    // Undo is offered until the next change in the section.
    undo = null;
    message = "";
    try {
      return await deps.rpc("tracker.changeDetail", { change });
    } catch (e) {
      const error: TrackerErrorInfo = {
        code: "Unknown",
        message: describeError(e).message,
      };
      return { status: "failed", error };
    }
  }

  /** Reports a write that did not go through: under its row when the typed text is the reason, else in the line under the list. */
  function refused(out: WriteOutcome, key: number | null): void {
    if (out.status === "done") return;
    if (out.status === "queued") {
      message = describeOutcome(out) ?? "";
      return;
    }
    const row = key === null ? undefined : find(key);
    if (out.error.code === "RowNotFound") {
      // The detail is gone from the sheet: show the current list and say so. Only this row gives way to the sheet.
      take(true, key);
      message = out.error.message;
    } else if (row !== undefined && ROW_ERRORS.has(out.error.code)) {
      row.error = out.error.message;
    } else {
      message = describeOutcome(out) ?? "";
    }
  }

  async function writeNew(row: EditRow, name: string, value: string) {
    const out = await send({ kind: "add", name, value });
    const now = find(row.key);
    if (out.status === "failed" || now === undefined)
      return refused(out, row.key);
    // Written, or waiting in the queue ahead of any later change to it.
    now.saved = name;
    now.sentName = name;
    now.sentValue = value;
    // Text typed while the write ran stays as typed.
    if (cleanDetailText(now.name) === name) now.name = name;
    if (cleanDetailText(now.value) === value) now.value = value;
    if (out.status === "done") message = `${name} saved.`;
    else refused(out, row.key);
  }

  async function writeField(
    row: EditRow,
    change: Extract<DetailChange, { kind: "rename" | "value" }>,
  ): Promise<boolean> {
    const out = await send(change);
    const now = find(row.key);
    if (out.status === "failed" || now === undefined) {
      refused(out, row.key);
      return false;
    }
    if (change.kind === "rename") {
      now.saved = change.to;
      now.sentName = change.to;
      if (cleanDetailText(now.name) === change.to) now.name = change.to;
    } else {
      now.sentValue = change.value;
      if (cleanDetailText(now.value) === change.value) now.value = change.value;
    }
    if (out.status === "done") message = `${now.saved ?? ""} saved.`;
    else refused(out, row.key);
    return true;
  }

  /** Saves what changed in a row. `leaving`: keyboard focus left the row. */
  async function commitNow(key: number, leaving: boolean, asked: boolean) {
    const row = find(key);
    if (row === undefined) return;
    const name = cleanDetailText(row.name);
    const value = cleanDetailText(row.value);
    if (row.saved === null) {
      if (name === "") {
        // A new row left without a name and a value disappears; one that is still being filled in waits.
        if (value === "" && leaving) rows = rows.filter((r) => r.key !== key);
        else if (leaving || asked) row.error = detailNameError(name, []) ?? "";
        return;
      }
      row.error = detailNameError(name, othersOf(row)) ?? "";
      if (row.error === "") await writeNew(row, name, value);
      return;
    }
    // Untouched text is never written, even where it differs from what Settings would store (a line break typed in the sheet).
    if (row.name !== row.sentName && name !== row.sentName) {
      row.error = detailNameError(name, othersOf(row)) ?? "";
      if (row.error !== "") return;
      if (
        !(await writeField(row, { kind: "rename", name: row.saved, to: name }))
      )
        return;
    } else {
      row.error = "";
      row.name = row.sentName;
    }
    const now = find(key);
    if (now === undefined || now.saved === null) return;
    if (now.value !== now.sentValue && value !== now.sentValue)
      await writeField(now, { kind: "value", name: now.saved, value });
    else if (cleanDetailText(now.value) === value) now.value = now.sentValue;
  }

  async function removeNow(key: number): Promise<boolean> {
    const row = find(key);
    if (row === undefined) return false;
    const index = rows.indexOf(row);
    const drop = () => {
      rows = rows.filter((r) => r.key !== key);
    };
    if (row.saved === null) {
      drop();
      return false;
    }
    const name = row.saved;
    const out = await send({ kind: "remove", name });
    if (out.status === "failed") {
      refused(out, key);
      return false;
    }
    drop();
    if (out.status === "queued") {
      refused(out, null);
      return false;
    }
    message = `${name} removed.`;
    const removed = out.result as RemovedDetail | null;
    if (removed === null) return false;
    undo = { removed, name, value: row.sentValue, index };
    return true;
  }

  async function undoNow(): Promise<number | null> {
    const last = undo;
    if (last === null) return null;
    const out = await send({ kind: "restore", ...last.removed });
    if (out.status === "failed") {
      refused(out, null);
      // Nothing changed: Undo stays on offer, or the removed detail could never be brought back.
      undo = last;
      return null;
    }
    const row = rowOf({ name: last.name, value: last.value }, last.name);
    rows = [...rows.slice(0, last.index), row, ...rows.slice(last.index)];
    if (out.status === "done") message = `${last.name} restored.`;
    else refused(out, null);
    return row.key;
  }

  return {
    get rows() {
      return rows;
    },
    /** The line under the list: what was saved or removed, or why not. */
    get message() {
      return message;
    },
    /** The name Undo would put back; null when there is nothing to undo. */
    get undoable() {
      return undo?.name ?? null;
    },
    sync,
    /** The user typed in a field. */
    type(key: number, field: "name" | "value", text: string): void {
      const row = find(key);
      if (row !== undefined) row[field] = text;
    },
    /** Appends an empty row; nothing is written until it has a name. Returns its key. */
    add(): number {
      const row = rowOf({ name: "", value: "" }, null);
      rows = [...rows, row];
      return row.key;
    },
    /** A field lost focus (`leaving`: focus left the row), or Enter was pressed in it (`asked`). */
    commit: (key: number, o: { leaving?: boolean; asked?: boolean } = {}) =>
      run(() => commitNow(key, o.leaving === true, o.asked === true)),
    /** Takes the detail out at once. Resolves true when Undo is offered. */
    remove: (key: number) => run(() => removeNow(key)),
    /** Puts the removed detail back in its place. Resolves the key of its row, or null. */
    undo: () => run(() => undoNow()),
  };
}

export type DetailsEditor = ReturnType<typeof createDetailsEditor>;
