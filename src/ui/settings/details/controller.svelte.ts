/**
 * my-details HLD §6: the list behind Settings → My details. The rows follow the
 * sheet; a row whose write is on its way keeps what the user sees until a load
 * that includes the write arrives.
 */
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  detailNameError,
  detailValueError,
  NAME_MISSING,
  oneLine,
  PREDEFINED_DETAILS,
  sameDetail,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import type { Detail } from "@/tracker/types";
import type { Services } from "@/ui/shared/services";
import { describeOutcome } from "../shared/outcome";

/** A write under way, or written but not in a load yet: loads leave the row alone. */
interface Hold {
  /** Names the sheet may have for this row now. */
  names: string[];
  inflight: boolean;
  queued: boolean;
  /** `loadedAt` of the newest load when the write began. */
  since: number;
}

let nextId = 1;

/** One row of the list: what the sheet has, and what its two fields hold. */
export class Row {
  readonly id = nextId++;
  /** Null for a row that is not in the sheet yet. */
  saved = $state.raw<Detail | null>(null);
  name = $state("");
  value = $state("");
  error = $state("");
  /** The field the error is about; null when it is about the write. */
  wrong = $state<"name" | "value" | null>(null);
  /** Removed: out of sight, and out of the list once the sheet agrees. */
  gone = $state(false);
  /** The texts last sent and not answered: Enter and then leaving the field is one write. */
  sent: Detail | null = null;
  hold: Hold | null = null;

  constructor(saved: Detail | null) {
    this.saved = saved;
    this.name = saved?.name ?? "";
    this.value = saved?.value ?? "";
  }

  get current(): Detail | null {
    return this.sent ?? this.saved;
  }
  /** A new row without a name and a value: nothing to keep. */
  get blank(): boolean {
    return (
      this.current === null &&
      oneLine(this.name) === "" &&
      oneLine(this.value) === ""
    );
  }
  get sheetNames(): string[] {
    return this.hold?.names ?? (this.saved ? [this.saved.name] : []);
  }
  fail(error: string, wrong: Row["wrong"] = null): void {
    this.error = error;
    this.wrong = error === "" ? null : wrong;
  }
  /** Takes over what the sheet has; a field with other text typed in it keeps that text. */
  refresh(d: Detail): void {
    const was = this.saved;
    this.saved = d;
    if (was === null) return;
    if (d.name !== was.name && oneLine(this.name) === was.name)
      this.name = d.name;
    if (d.value !== was.value && oneLine(this.value) === was.value)
      this.value = d.value;
  }
}

interface Removal {
  row: Row;
  detail: Detail;
  /** What the backend took out; null while the removal waits in the queue. */
  removed: RemovedDetail | null;
  /** What held the row before the removal. */
  before: Hold | null;
  /** Queue entry of a removal that waits. */
  pendingId?: string;
}

/** Enter in a field; focus going to the row's other field; focus leaving the row. */
export type CommitReason = "enter" | "move" | "leave";

export function createMyDetails(o: {
  rpc: Services["rpc"];
  /** The stored snapshot: the worker stores a load before it answers a write. */
  read: Services["snapshots"]["read"];
}) {
  let rows = $state.raw<Row[]>([]);
  let message = $state("");
  let undoable = $state.raw<Removal | null>(null);
  let source: string | undefined;
  let seen = -1;
  let readOnly = false;
  let tail: Promise<void> = Promise.resolve();

  const visible = $derived(rows.filter((r) => !r.gone));
  const drop = (row: Row) => (rows = rows.filter((r) => r !== row));

  /** The rows in the sheet's order; rows the sheet does not have (yet) keep their place. */
  function reconcile(base: readonly Detail[]): void {
    const left = [...rows];
    const out = base.map((d) => {
      const i = left.findIndex((r) =>
        r.sheetNames.some((n) => sameDetail(n, d.name)),
      );
      const [row] = i < 0 ? [] : left.splice(i, 1);
      if (row === undefined) return new Row(d);
      if (row.hold === null) row.refresh(d);
      return row;
    });
    rows.forEach((row, i) => {
      if (!left.includes(row)) return;
      if (row.saved === null) out.push(row);
      else if (row.hold !== null) {
        const above = rows.slice(0, i).findLast((r) => out.includes(r));
        out.splice(above ? out.indexOf(above) + 1 : 0, 0, row);
      }
    });
    rows = out;
  }

  /** A write that waited in the queue is over; the sheet tells whether it got through. */
  function checkQueued(row: Row, base: readonly Detail[]): void {
    const want = row.saved;
    if (!row.hold?.queued || want === null) return;
    const now = base.find((d) => sameDetail(d.name, want.name));
    if ((now?.value === want.value) !== row.gone) return;
    message = `Could not save the change to ${want.name}. The list shows what your sheet has.`;
    row.gone = false;
  }

  /** Takes in a snapshot; one older than the newest seen is ignored. */
  function take(s: TrackerSnapshot): void {
    if (s.source?.id !== source) {
      source = s.source?.id;
      seen = -1;
      rows = [];
      message = "";
      undoable = null;
    }
    const at = s.loadedAt ?? 0;
    if (at < seen) return;
    seen = at;
    readOnly = s.readOnly;
    if (!s.schema) return;
    const base = s.schema.details ?? PREDEFINED_DETAILS;
    for (const row of rows) {
      const h = row.hold;
      if (h === null || h.inflight || at <= h.since) continue;
      if (h.queued && s.pendingWrites > 0) continue;
      checkQueued(row, base);
      row.hold = null;
      // Out of the sheet: the name can now belong to a repeat it was hiding.
      if (row.gone) drop(row);
    }
    reconcile(base);
  }

  async function reread(): Promise<void> {
    const s = await o.read().catch(() => null);
    if (s !== null) take(s);
  }

  async function send(change: DetailChange): Promise<WriteOutcome> {
    try {
      return await o.rpc("tracker.editDetails", { change });
    } catch (e) {
      return { status: "failed", error: e as never };
    }
  }

  /** One write at a time: a later one uses the name an earlier one left. */
  function enqueue(job: () => Promise<void>): void {
    tail = tail.then(job).catch((e: unknown) => console.warn(e));
  }

  const holdFor = (row: Row, names: string[]): Hold => ({
    names: [...row.sheetNames, ...names],
    inflight: true,
    queued: row.hold?.queued ?? false,
    since: seen,
  });

  /** Sends the change and takes in the load that follows it. `apply` runs unless the write was refused; its name is the one the row then has. */
  async function write(
    row: Row,
    change: DetailChange,
    apply?: { name: string; run: () => void },
  ): Promise<WriteOutcome> {
    const hold = holdFor(row, apply ? [apply.name] : []);
    row.hold = hold;
    const out = await send(change);
    if (out.status === "failed") row.hold = null;
    else {
      apply?.run();
      row.hold = { ...hold, inflight: false, queued: out.status === "queued" };
    }
    await reread();
    return out;
  }

  /** The reason a write was refused; a missing row's own sentence says it all. */
  const refusal = (out: Extract<WriteOutcome, { status: "failed" }>): string =>
    out.error.code === "RowNotFound"
      ? out.error.message
      : (describeOutcome(out) ?? "");

  /** Says why a write was refused: at its row, or under the list when the row has gone or has no fields any more (view-only). */
  function refused(
    row: Row,
    out: Extract<WriteOutcome, { status: "failed" }>,
  ): void {
    if (rows.includes(row) && out.error.code !== "RowNotFound" && !readOnly)
      row.fail(refusal(out));
    else message = refusal(out);
  }

  /** Writes one new text. `make` sees the row as earlier writes left it: the change, and the row after it. */
  function save(
    row: Row,
    make: (saved: Detail | null) => [DetailChange, Detail] | null,
  ): void {
    enqueue(async () => {
      const made = rows.includes(row) ? make(row.saved) : null;
      if (made === null) return;
      const [change, after] = made;
      undoable = null;
      const out = await write(row, change, {
        name: after.name,
        run: () => (row.saved = after),
      });
      if (out.status === "failed") {
        row.sent = null;
        refused(row, out);
        return;
      }
      if (row.sent?.name === after.name && row.sent.value === after.value)
        row.sent = null;
      message = describeOutcome(out) ?? `${after.name} saved.`;
    });
  }

  /** A field was left, or Enter pressed: checks the row and writes what changed. */
  function commit(row: Row, reason: CommitReason): void {
    if (row.gone || !rows.includes(row)) return;
    const name = oneLine(row.name);
    const value = oneLine(row.value);
    const now = row.current;
    if (now === null && name === "") {
      if (reason === "move") return;
      if (reason === "leave" && value === "") drop(row);
      else row.fail(NAME_MISSING, "name");
      return;
    }
    row.name = name;
    row.value = value;
    const renamed = name !== now?.name;
    const changed = value !== (now?.value ?? "");
    const others = visible.flatMap((r) =>
      r !== row && r.current ? [r.current] : [],
    );
    const nameError = renamed ? detailNameError(name, others) : null;
    const valueError = changed ? detailValueError(value) : null;
    row.fail(nameError ?? valueError ?? "", nameError ? "name" : "value");
    if (row.error !== "" || (!renamed && !changed)) return;

    message = "";
    undoable = null;
    row.sent = { name, value };
    if (now === null) {
      save(row, () => [
        { kind: "add", name, value },
        { name, value },
      ]);
      return;
    }
    // `saved` is null here only after a refused add: nothing in the sheet to change.
    if (renamed)
      save(
        row,
        (saved) =>
          saved && [
            { kind: "rename", name: saved.name, to: name },
            { ...saved, name },
          ],
      );
    if (changed)
      save(
        row,
        (saved) =>
          saved && [
            { kind: "setValue", name: saved.name, value },
            { ...saved, value },
          ],
      );
  }

  /** Blank new rows go, except the one with the id `keep`. */
  function dropBlank(keep?: number): void {
    const goes = (r: Row) => r.blank && r.id !== keep;
    if (rows.some(goes)) rows = rows.filter((r) => !goes(r));
  }

  /** A new row at the end, or the one that is still blank. */
  function add(): Row {
    const blank = rows.find((r) => r.blank);
    if (blank) return blank;
    const row = new Row(null);
    rows = [...rows, row];
    return row;
  }

  function remove(row: Row): void {
    if (row.current === null) {
      drop(row);
      return;
    }
    message = "";
    undoable = null;
    row.gone = true;
    row.fail("");
    enqueue(async () => {
      const detail = row.saved;
      if (detail === null || !rows.includes(row)) {
        drop(row);
        return;
      }
      const before = row.hold;
      const out = await write(row, { kind: "remove", name: detail.name });
      if (out.status === "failed") {
        row.gone = false;
        refused(row, out);
        return;
      }
      message = [`${detail.name} removed.`, describeOutcome(out) ?? ""]
        .join(" ")
        .trim();
      undoable = {
        row,
        detail,
        removed:
          out.status === "done" ? (out.result as RemovedDetail | null) : null,
        before,
        ...(out.status === "queued" && out.id ? { pendingId: out.id } : {}),
      };
    });
  }

  /** What Undo sends when the removal waited in the queue and got through meanwhile. */
  function rebuilt({ row, detail }: Removal): RemovedDetail {
    const at = rows.indexOf(row);
    const above = rows.slice(0, at).findLast((r) => !r.gone && r.saved);
    return {
      ...detail,
      index: at + 1,
      previous: above?.saved ? { name: above.saved.name, index: at } : null,
      others: 0,
      cells: [],
    };
  }

  /** Puts the removed row back and returns it; it is on the page at once. */
  function undo(): Row | null {
    const u = undoable;
    if (u === null) return null;
    const { row, detail } = u;
    undoable = null;
    message = "";
    dropBlank();
    if (!rows.includes(row)) {
      const name = u.removed?.previous?.name;
      const above =
        name === undefined
          ? -1
          : rows.findIndex((r) =>
              r.sheetNames.some((n) => sameDetail(n, name)),
            );
      rows = rows.toSpliced(above + 1, 0, row);
    }
    row.saved = detail;
    row.sent = null;
    row.name = detail.name;
    row.value = detail.value;
    row.gone = false;
    row.hold = holdFor(row, []);
    enqueue(async () => {
      if (!rows.includes(row)) return;
      if (u.pendingId !== undefined) {
        const cancelled = await o
          .rpc("tracker.cancelPending", { id: u.pendingId })
          .catch(() => "notFound" as const);
        if (cancelled === "cancelled") {
          row.hold = u.before;
          await reread();
          message = `${detail.name} put back.`;
          return;
        }
      }
      const removed = u.removed ?? rebuilt(u);
      const out = await write(row, { kind: "restore", removed });
      if (out.status !== "failed") {
        message = describeOutcome(out) ?? `${detail.name} put back.`;
        return;
      }
      message = refusal(out);
      if (out.error.code === "Duplicate") return;
      drop(row);
      undoable = u;
    });
    return row;
  }

  return {
    /** The rows to show, in order. */
    get rows() {
      return visible;
    },
    /** The line under the list. */
    get message() {
      return message;
    },
    get canUndo() {
      return undoable !== null;
    },
    take,
    commit,
    add,
    dropBlank,
    remove,
    undo,
  };
}
