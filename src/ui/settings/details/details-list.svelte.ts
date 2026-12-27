/** my-details HLD §7.2: the rows of the section: what is saved, what is typed, saving, removal and Undo. */
import { untrack } from "svelte";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  DETAIL_LIMITS,
  UNDO_GONE,
  cleanText,
  gone,
  nameError,
  removed,
  restored,
  saved,
  shownDetails,
  tooLong,
  unsaved,
  type Detail,
  type DetailChange,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import { describeError } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";
import { describeOutcome } from "../shared/outcome";

export type Field = "name" | "value";

export interface ListRow {
  /** Stable while the row is on screen. */
  id: number;
  /** What the sheet has or a queued change will give it, not what a save on its way asks for; null for a row not written yet. */
  saved: Detail | null;
  /** The text in the fields. */
  name: string;
  value: string;
  /** Shown under the row; "" for none. */
  error: string;
  /** The field the error is about. */
  errorField: Field | null;
}

interface Row extends ListRow {
  /** Changed by the user and not sent. */
  typed: Record<Field, boolean>;
  /** Saves of the field on their way. */
  sending: Record<Field, number>;
  /** The names the saves on their way ask for, in the order they were sent. */
  asked: string[];
}

type Write = { add: Detail } | { field: Field; text: string };

/** How a change was answered: applied or queued, or not. */
type Answer =
  | { ok: true; outcome: WriteOutcome }
  | { ok: false; code: string; message: string };

export function createDetailsList(o: {
  rpc: Services["rpc"];
  snapshot: () => TrackerSnapshot;
  newUndoId?: () => string;
}) {
  const newUndoId = o.newUndoId ?? (() => crypto.randomUUID());
  let rows = $state<Row[] | undefined>(undefined);
  let message = $state("");
  let undo = $state<{
    name: string;
    undoId: string;
    row: Row;
    at: number;
    /** The number of its removal among the changes. */
    change: number;
  } | null>(null);

  let ids = 0;
  /** Changes asked for. The worker keeps a removed row only until the next one runs. */
  let changes = 0;
  let tracker: string | undefined;
  /** Rows taken off the screen whose removal has not been answered. */
  let removing: Row[] = [];
  const acked: string[] = [];
  let chain: Promise<unknown> = Promise.resolve();

  /** A new change: Undo is over, also for a removal that is still to be answered. */
  function changing(): number {
    undo = null;
    return ++changes;
  }

  function newRow(detail: Detail | null): Row {
    const row = $state<Row>({
      id: ++ids,
      saved: detail,
      name: detail?.name ?? "",
      value: detail?.value ?? "",
      error: "",
      errorField: null,
      typed: { name: false, value: false },
      sending: { name: 0, value: 0 },
      asked: [],
    });
    return row;
  }

  const find = (id: number) => rows?.find((r) => r.id === id);
  const unfinished = (r: Row) =>
    r.typed.name || r.typed.value || r.sending.name + r.sending.value > 0;
  const hasName = (r: Row, key: string) =>
    r.saved !== null && fold(r.saved.name) === key;
  const asksFor = (r: Row, key: string) => r.asked.some((n) => fold(n) === key);
  /** Whether the row is the one the list calls `key`. */
  const isCalled = (r: Row, key: string) => hasName(r, key) || asksFor(r, key);

  /** Takes the sheet's side of a row. A field on its way keeps what it had until it is answered. */
  function follow(row: Row, detail: Detail) {
    const had = row.saved;
    if (had === null) return;
    row.saved = {
      name: row.sending.name > 0 ? had.name : detail.name,
      value: row.sending.value > 0 ? had.value : detail.value,
    };
  }

  /** Lays the list of a snapshot under what is on the screen. */
  function merge(s: TrackerSnapshot) {
    if (s.source?.id !== tracker) {
      tracker = s.source?.id;
      rows = undefined;
      message = "";
      changing();
    }
    const list = shownDetails(s);
    if (list === undefined) {
      rows = undefined;
      return;
    }
    const before = rows ?? [];
    let left = [...before];
    const take = (row: Row | undefined) => {
      left = left.filter((r) => r !== row);
      return row;
    };
    const listed = list.filter(
      (d) => !removing.some((r) => isCalled(r, fold(d.name))),
    );
    // First by the name the sheet has, and only then by the name a save asks for: a row typed
    // into the sheet under that name must not take the place of the row being renamed.
    const own = listed.map((d) =>
      take(left.find((r) => hasName(r, fold(d.name)))),
    );
    const next = listed.map((detail, i) => {
      const named = own[i];
      if (named) follow(named, detail);
      const row =
        named ?? take(left.find((r) => asksFor(r, fold(detail.name))));
      if (row === undefined) return newRow(detail);
      for (const field of ["name", "value"] as const)
        if (!row.typed[field] && row.sending[field] === 0)
          row[field] = detail[field];
      return row;
    });
    // A row that left the sheet stays while it has unsaved text; new rows stay at the end.
    for (const row of left)
      if (row.saved !== null && unfinished(row))
        next.splice(before.indexOf(row), 0, row);
    for (const row of left) if (row.saved === null) next.push(row);
    rows = next;
  }

  function showFailed(s: TrackerSnapshot) {
    const fresh = (s.failed ?? []).filter(
      (f) => f.type === "changeDetails" && !acked.includes(f.id),
    );
    if (fresh.length === 0) return;
    acked.push(...fresh.map((f) => f.id));
    message = fresh
      .map((f) => unsaved(f.company, describeError(f.error).message))
      .join(" ");
    o.rpc("tracker.ackFailed", { ids: fresh.map((f) => f.id) }).catch(() => {});
  }

  $effect.pre(() => {
    const s = o.snapshot();
    untrack(() => {
      merge(s);
      showFailed(s);
    });
  });

  /** One call after another: a change takes the row's name when its turn comes. */
  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const result = chain.then(run);
    chain = result.catch(() => {});
    return result;
  }

  async function answer(call: () => Promise<WriteOutcome>): Promise<Answer> {
    try {
      const outcome = await call();
      return outcome.status === "failed"
        ? {
            ok: false,
            code: outcome.error.code,
            message: outcome.error.message,
          }
        : { ok: true, outcome };
    } catch (e) {
      return { ok: false, code: "", message: describeError(e).message };
    }
  }

  const change = (c: Exclude<DetailChange, { kind: "restore" }>) =>
    answer(() => o.rpc("tracker.changeDetails", { change: c }));

  /** The line for a failure that is not about the row's text. */
  const failure = (a: Answer & { ok: false }): string =>
    a.code === ""
      ? a.message
      : (describeOutcome({
          status: "failed",
          error: { code: a.code as never, message: a.message },
        }) ?? "");

  function drop(row: Row) {
    rows = rows?.filter((r) => r !== row);
  }

  function showError(row: Row, field: Field, error: string) {
    row.error = error;
    row.errorField = error === "" ? null : field;
  }

  /** Sends one change of the row: the add of a row not written yet, or one field. */
  function send(row: Row, write: Write) {
    const fields: Field[] = "add" in write ? ["name", "value"] : [write.field];
    const field = "add" in write ? "name" : write.field;
    for (const f of fields) {
      row.typed[f] = false;
      row.sending[f]++;
    }
    const name =
      "add" in write
        ? write.add.name
        : write.field === "name"
          ? write.text
          : null;
    if (name !== null) row.asked.push(name);
    changing();
    return inTurn(async () => {
      const target = row.saved?.name;
      let result: Answer | null = null;
      if ("add" in write) result = await change({ kind: "add", ...write.add });
      else if (target !== undefined)
        result = await change({ kind: "set", name: target, ...write });
      for (const f of fields) row.sending[f]--;
      if (name !== null) row.asked.shift();
      if (result?.ok) {
        const done =
          "add" in write
            ? write.add
            : { ...(row.saved as Detail), [write.field]: write.text };
        row.saved = { ...done };
        message = describeOutcome(result.outcome) ?? saved(done.name);
        return;
      }
      // The text stays in the field, to be sent again.
      for (const f of fields) row.typed[f] = true;
      // Null: the add before this change failed, and said so.
      if (result?.code === "RowNotFound" && target !== undefined) {
        message = gone(target);
        drop(row);
      } else if (
        result?.code === "Duplicate" ||
        (result?.code === "SchemaInvalid" && fields.includes("name"))
      )
        showError(row, field, result.message);
      else if (result) message = failure(result);
      // Laid out again: while the save ran, this row may have stood for the sheet's row of
      // the name it asked for.
      merge(o.snapshot());
    });
  }

  function others(row: Row): string[] {
    return (rows ?? [])
      .filter((r) => r !== row)
      .flatMap((r) => [r.name, ...(r.saved ? [r.saved.name] : [])])
      .filter((n) => n.trim() !== "");
  }

  /** Blur or Enter. */
  async function commit(id: number, field: Field): Promise<void> {
    const row = find(id);
    if (row === undefined || !row.typed[field]) return;
    const text = cleanText(row[field]);
    row[field] = text;
    const unwritten = row.saved === null && row.sending.name === 0;
    // A new row without a name is judged when focus leaves it.
    if (unwritten && field === "value") return commit(id, "name");
    if (unwritten && text === "") return showError(row, "name", "");
    if (field === "name") {
      const error =
        nameError(text, others(row)) ??
        (text.length > DETAIL_LIMITS.name ? tooLong(DETAIL_LIMITS.name) : null);
      if (error !== null) return showError(row, "name", error);
    } else if (row.errorField === "name") return;
    const value = field === "value" ? text : cleanText(row.value);
    if ((field === "value" || unwritten) && value.length > DETAIL_LIMITS.value)
      return showError(row, "value", tooLong(DETAIL_LIMITS.value));
    showError(row, field, "");
    if (unwritten) return send(row, { add: { name: text, value } });
    const same = row.sending[field] === 0 && text === row.saved?.[field];
    if (same) row.typed[field] = false;
    const sending = same ? undefined : send(row, { field, text });
    // A value typed while the name was refused goes after the name.
    if (field === "name") void commit(id, "value");
    return sending;
  }

  return {
    /** Undefined while the copy says nothing about the tab. */
    get rows(): ListRow[] | undefined {
      return rows;
    },
    /** The line under the list. */
    get message() {
      return message;
    },
    get undo() {
      return undo === null ? null : { name: undo.name };
    },
    input(id: number, field: Field, text: string) {
      const row = find(id);
      if (row === undefined) return;
      row[field] = text;
      row.typed[field] = true;
    },
    commit,
    /** Focus left the row. */
    leave(id: number) {
      const row = find(id);
      // Only a row that is not written and not on its way is judged.
      if (row === undefined || row.saved !== null || row.sending.name > 0)
        return;
      // A name can still be unsent: focus went from it to the remove button.
      if (cleanText(row.name) !== "") return void commit(id, "name");
      if (cleanText(row.value) === "") drop(row);
      else showError(row, "name", nameError("", []) ?? "");
    },
    /** Appends an empty row and returns its id. */
    add(): number {
      const row = newRow(null);
      rows = [...(rows ?? []), row];
      return row.id;
    },
    async remove(id: number): Promise<void> {
      const row = find(id);
      if (row === undefined) return;
      const at = (rows ?? []).indexOf(row);
      drop(row);
      if (row.saved === null && row.sending.name === 0) return;
      removing.push(row);
      const removal = changing();
      const settled = () => (removing = removing.filter((r) => r !== row));
      await inTurn(async () => {
        const name = row.saved?.name;
        // Its add failed: there is nothing to remove.
        if (name === undefined) return void settled();
        const undoId = newUndoId();
        const result = await change({ kind: "remove", name, undoId });
        settled();
        if (result.ok) {
          const later = describeOutcome(result.outcome);
          message =
            later === null ? removed(name) : `${removed(name)} ${later}`;
          // A change sent meanwhile runs after this removal and drops the kept row.
          if (removal === changes)
            undo = { name, undoId, row, at, change: removal };
        } else if (result.code === "RowNotFound") {
          message = gone(name);
          merge(o.snapshot());
        } else {
          rows?.splice(at, 0, row);
          message = failure(result);
        }
      });
    },
    /** Puts the removed row back; the row to focus, or null. */
    async undoRemove(): Promise<number | null> {
      const last = undo;
      if (last === null) return null;
      undo = null;
      return inTurn(async () => {
        const { name, undoId, row, at } = last;
        const result = await answer(() =>
          o.rpc("tracker.undoDetail", { undoId }),
        );
        if (!result.ok) {
          message = failure(result);
          // The worker still has the row, unless it says otherwise: offer it again.
          if (last.change === changes && result.message !== UNDO_GONE)
            undo = last;
          return null;
        }
        message = describeOutcome(result.outcome) ?? restored(name);
        // A push may have shown it again already.
        const there = rows?.find((r) => isCalled(r, fold(name)));
        if (there) return there.id;
        row.typed = { name: false, value: false };
        row.name = row.saved?.name ?? name;
        row.value = row.saved?.value ?? "";
        showError(row, "name", "");
        rows?.splice(at, 0, row);
        return row.id;
      });
    },
  };
}
