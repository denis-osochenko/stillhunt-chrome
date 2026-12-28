// my-details HLD §9: the rows of the My details section, each change sent at once unless it depends on an unanswered one.
import { untrack } from "svelte";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  parseDetails,
  type DetailChange,
  type DetailResult,
  type RemovedDetail,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import { describeError } from "@/ui/shared/error-text";
import { describeOutcome } from "../shared/outcome";
import { removed, restored, saved } from "./detail-text";
import {
  Row,
  inUse,
  listed,
  mergeRows,
  refused,
  same,
  type EditorRow,
  type Field,
  type Removal,
  type Texts,
} from "./editor-row.svelte";

export type { EditorRow };

interface Deps {
  change(change: DetailChange): Promise<WriteOutcome>;
  cancel(id: string): Promise<"cancelled" | "notFound">;
  snapshot(): TrackerSnapshot;
}

/** An answer, or the failure of the call itself: the change may be stored in the queue (my-details HLD §9.2). */
type Answer = WriteOutcome | { status: "lost"; error: unknown };

export function createDetailsEditor(deps: Deps) {
  let rows = $state.raw<Row[]>([]);
  let status = $state("");
  let alert = $state("");
  let offer = $state.raw<Removal | null>(null);

  let lastId = 0;
  /** `undefined` until the first sync. */
  let source: string | null | undefined;
  /** The newest load the rows came from, or that was passed over for a waiting change. */
  let loadedAt: number | null = null;
  /** Grows with every change of tracker: answers and turns of an earlier one are dropped. */
  let epoch = 0;
  /** Changes asked for and not finished. */
  let open = 0;
  /** A change was answered `queued` since the last rebuild. */
  let holding = false;
  /** The number of the last change asked for. */
  let order = 0;
  /** `order` when `alert` was set. */
  let alertOrder = 0;

  const find = (id: number) => rows.find((r) => r.id === id);

  function rebuild(s: TrackerSnapshot) {
    const details = s.details ?? parseDetails(undefined);
    rows = mergeRows(rows, details, () => new Row(++lastId));
    holding = false;
  }

  function follow(s: TrackerSnapshot) {
    const id = s.source?.id ?? null;
    if (id !== source) {
      // Another tracker's details are a separate list: no text or answer crosses over.
      source = id;
      loadedAt = s.loadedAt;
      epoch++;
      open = 0;
      offer = null;
      status = alert = "";
      rows = [];
      rebuild(s);
      return;
    }
    // A failed load only repeats the last good one, which can be older than a change answered since.
    if (open > 0 || s.stale || s.loadedAt === null || s.loadedAt === loadedAt)
      return;
    // Used up also when passed over: the end of the wait alone must not bring back its older state.
    loadedAt = s.loadedAt;
    if (!holding || s.pendingWrites === 0) rebuild(s);
  }

  function sync() {
    const s = deps.snapshot();
    untrack(() => follow(s));
  }

  /** The page's snapshot can be of another tracker before the section calls `sync`. */
  function followTracker() {
    const s = deps.snapshot();
    if ((s.source?.id ?? null) !== source) follow(s);
  }

  /**
   * Runs `job` once the row's earlier changes, and those of `other`, are finished; at once when there are none,
   * so the worker has it stored even if the page closes (my-details HLD §13.4). Dropped when the tracker changed by then.
   */
  function enqueue(
    row: Row,
    job: (turn: number) => Promise<void>,
    other?: Row,
  ): Promise<void> {
    const mine = epoch;
    const turn = ++order;
    open++;
    row.open++;
    const finished = Promise.all([row.last, other?.last]).then(async () => {
      try {
        followTracker();
        if (epoch === mine) await job(turn);
      } finally {
        row.open--;
        if (epoch === mine) {
          open--;
          sync();
        }
      }
    });
    row.last = finished.catch(() => {});
    return finished;
  }

  function warn(message: string) {
    alert = message;
    alertOrder = order;
  }

  /** A change starts. What came up after it was asked for stays: the user has not seen it. */
  function begin(turn: number) {
    status = "";
    if (alertOrder < turn) alert = "";
    if (offer !== null && offer.order < turn) offer = null;
  }

  /** Null: the tracker changed meanwhile, so the answer is nobody's. */
  async function ask(change: DetailChange): Promise<Answer | null> {
    const mine = epoch;
    let answer: Answer;
    try {
      answer = await deps.change(change);
    } catch (error) {
      answer = { status: "lost", error };
    }
    followTracker();
    return epoch === mine ? answer : null;
  }

  /** The row shows the change until a load made after this answer finds the queue empty. */
  function hold(answer: WriteOutcome) {
    status = describeOutcome(answer) ?? "";
    holding = true;
    loadedAt = deps.snapshot().loadedAt;
  }

  function refuse(answer: Answer) {
    if (answer.status === "done") return;
    const alone =
      answer.status === "lost" ||
      (answer.status === "failed" && answer.error.code === "DetailNotFound");
    warn(
      alone
        ? describeError(answer.error).message
        : (describeOutcome(answer) ?? ""),
    );
  }

  /** Sends one row's change; `texts` is what the row holds after it. */
  async function save(
    turn: number,
    row: Row,
    change: DetailChange,
    texts: Texts,
  ) {
    begin(turn);
    const answer = await ask(change);
    if (answer === null) return;
    if (answer.status !== "failed") row.mayBe(texts.name);
    if (answer.status === "done" || answer.status === "queued") {
      row.saved = texts;
      if (change.kind === "add") row.fresh = true;
      if (answer.status === "done") status = saved(texts.name);
      else hold(answer);
    } else if (
      answer.status === "failed" &&
      answer.error.code === "DetailExists" &&
      change.kind !== "setValue"
    ) {
      // Text typed since then is checked when its field is left.
      if (same(row.name, texts.name))
        row.errors.name = describeError(answer.error).message;
    } else refuse(answer);
  }

  async function saveField(turn: number, row: Row, field: Field, texts: Texts) {
    const { name, value } = texts;
    const was = row.saved;
    if (was === null) {
      if (name === "") {
        if (field === "name" && value !== "") refused(rows, row, "name", name);
      } else if (field === "value" && row.errors.name !== "") {
        // Refused already; the value waits for another name.
      } else if (
        !refused(rows, row, "name", name) &&
        !refused(rows, row, "value", value)
      )
        await save(turn, row, { kind: "add", name, value }, texts);
      return;
    }
    const text = texts[field];
    if (same(text, was[field]) || refused(rows, row, field, text)) return;
    await save(
      turn,
      row,
      field === "name"
        ? { kind: "rename", name: was.name, to: name }
        : { kind: "setValue", name: was.name, value },
      { ...was, [field]: text },
    );
  }

  /** The field was left, or Enter was pressed: what it holds now is saved when its turn comes. */
  async function commit(id: number, field: Field): Promise<void> {
    followTracker();
    const row = find(id);
    if (!row) return;
    const texts = { name: row.name.trim(), value: row.value.trim() };
    const text = texts[field];
    // Enter, then leaving the field: one edit, whatever its answer.
    const before = row.asked[field];
    if (before?.text === text) return before.finished;
    row.errors[field] = "";
    if (row.local && texts.name === "") {
      if (field === "value" || texts.value !== "")
        refused(rows, row, field, text);
      return;
    }
    const adding = row.saved === null;
    if (adding) row.adds++;
    const others = rows.filter((r) => r !== row);
    const job = async (turn: number) => {
      // A later commit of this field carries its newer text.
      if (row.asked[field] === mine) await saveField(turn, row, field, texts);
    };
    const naming = adding || field === "name";
    const mine = {
      text,
      finished: enqueue(
        row,
        job,
        naming ? inUse(others, texts.name) : undefined,
      ).finally(() => {
        if (adding) row.adds--;
        if (row.asked[field] === mine) row.asked[field] = undefined;
      }),
    };
    row.asked[field] = mine;
    return mine.finished;
  }

  function type(id: number, field: Field, text: string) {
    const row = find(id);
    if (!row) return;
    row[field] = text;
    row.errors[field] = "";
  }

  function leaveRow(id: number) {
    const row = find(id);
    if (!row?.local || row.name.trim() !== "") return;
    if (row.value.trim() === "") rows = rows.filter((r) => r !== row);
    else refused(rows, row, "name", "");
  }

  function add(): number {
    followTracker();
    const row = new Row(++lastId);
    rows = [...rows, row];
    return row.id;
  }

  /** Back in its place among the rows as they are; never a rebuild (LLD §1 rule 11). */
  function putBack({ row, above }: Removal) {
    // A load may have listed it again meanwhile.
    if (row.saved !== null && listed(rows, row.saved.name)) return;
    const i = rows.findLastIndex((r) => above.includes(r.id)) + 1;
    rows = [...rows.slice(0, i), row, ...rows.slice(i)];
  }

  /** The page's copy of a row, for when no answer brings the sheet's. */
  function copyOf(above: number[], { name, value }: Texts): RemovedDetail {
    const before = rows.findLast((r) => r.saved && above.includes(r.id));
    const detail = deps
      .snapshot()
      .details?.find((d) => fold(d.name) === fold(name));
    return {
      name,
      value,
      row: detail?.row ?? 0,
      after: before?.saved?.name ?? null,
    };
  }

  async function remove(id: number): Promise<void> {
    followTracker();
    const row = find(id);
    if (!row) return;
    const above = rows.slice(0, rows.indexOf(row)).map((r) => r.id);
    rows = rows.filter((r) => r !== row);
    if (row.local) return;
    const removal: Removal = {
      row,
      above,
      order: order + 1,
      state: "asked",
      detail: { name: "", value: "", row: 0, after: null },
    };
    offer = removal;
    status = "";
    return enqueue(row, async (turn) => {
      // Its add failed: there is nothing to remove, and Undo gives the typed text back.
      if (row.saved === null) {
        removal.state = "unsent";
        return;
      }
      const { name } = row.saved;
      begin(turn);
      removal.detail = copyOf(above, row.saved);
      const answer = await ask({ kind: "remove", name });
      if (answer === null) return;
      // The row above may have got its new name meanwhile.
      const { after } = copyOf(above, row.saved);
      removal.detail = { ...removal.detail, after };
      if (answer.status === "done") {
        removal.state = "confirmed";
        const result = answer.result as DetailResult | null | undefined;
        removal.detail = result?.removed ?? removal.detail;
        status = removed(name);
      } else if (answer.status === "queued") {
        removal.state = "waiting";
        removal.entry = answer.id;
        hold(answer);
      } else {
        if (answer.status === "failed") {
          removal.state = "back";
          putBack(removal);
          if (offer === removal) offer = null;
        } else removal.state = "waiting";
        refuse(answer);
      }
    });
  }

  async function restore(turn: number, removal: Removal): Promise<void> {
    const close = () => {
      if (offer === removal) offer = null;
    };
    if (removal.state === "back") return;
    if (removal.state === "unsent") {
      putBack(removal);
      return close();
    }
    begin(turn);
    const waiting = removal.state === "waiting";
    if (removal.entry !== undefined) {
      const mine = epoch;
      // Whatever it answers, the restore finds out whether the row is there (my-details HLD §9.3).
      await deps.cancel(removal.entry).catch(() => {});
      followTracker();
      if (epoch !== mine) return;
    }
    const { detail, row } = removal;
    const answer = await ask({ kind: "restore", ...detail });
    if (answer === null) return;
    const exists =
      answer.status === "failed" && answer.error.code === "DetailExists";
    if (
      answer.status === "done" ||
      answer.status === "queued" ||
      (exists && waiting)
    ) {
      row.take({ name: detail.name, value: detail.value });
      row.fresh = true;
      putBack(removal);
      close();
      if (answer.status === "queued") hold(answer);
      else status = restored(detail.name);
      return;
    }
    if (exists) warn(describeError(answer.error).message);
    else refuse(answer);
    // Changes asked for meanwhile do not end the offer of a row that is still gone.
    removal.order = order;
    offer ??= removal;
  }

  async function undo(): Promise<void> {
    followTracker();
    const removal = offer;
    if (removal === null) return;
    if (removal.undoing) return removal.undoing;
    // Changes asked for before this click do not end the offer it uses.
    removal.order = order + 1;
    removal.undoing = enqueue(removal.row, (turn) =>
      restore(turn, removal),
    ).finally(() => {
      delete removal.undoing;
    });
    return removal.undoing;
  }

  sync();

  return {
    get rows(): EditorRow[] {
      return rows;
    },
    /** The role="status" line. */
    get status() {
      return status;
    },
    /** The role="alert" line. */
    get alert() {
      return alert;
    },
    get undoable() {
      return offer !== null;
    },
    /** The snapshot changed. */
    sync,
    setName: (id: number, text: string) => type(id, "name", text),
    setValue: (id: number, text: string) => type(id, "value", text),
    commit,
    leaveRow,
    add,
    remove,
    undo,
  };
}
