/** my-details HLD §7.2: the rows of the section: what is saved, what is typed, saving, removal and Undo. */
import { untrack } from "svelte";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  DETAIL_LIMITS,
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
  /** What the sheet has; null for a row not written yet. */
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
  /** The name the row has once the saves on their way land. */
  sentName: string | null;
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
  } | null>(null);

  let ids = 0;
  let tracker: string | undefined;
  /** Rows taken off the screen whose removal has not been answered. */
  let removing: Row[] = [];
  const acked: string[] = [];
  let chain: Promise<unknown> = Promise.resolve();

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
      sentName: null,
    });
    return row;
  }

  const find = (id: number) => rows?.find((r) => r.id === id);
  const unfinished = (r: Row) =>
    r.typed.name || r.typed.value || r.sending.name + r.sending.value > 0;
  /** Whether the row is the one the list calls `key`. */
  const isCalled = (r: Row, key: string) =>
    (r.saved !== null && fold(r.saved.name) === key) ||
    (r.sentName !== null && fold(r.sentName) === key);

  /** Lays the list of a snapshot under what is on the screen. */
  function merge(s: TrackerSnapshot) {
    if (s.source?.id !== tracker) {
      tracker = s.source?.id;
      rows = undefined;
      message = "";
      undo = null;
    }
    const list = shownDetails(s);
    if (list === undefined) {
      rows = undefined;
      return;
    }
    const before = rows ?? [];
    let left = [...before];
    const next: Row[] = [];
    for (const detail of list) {
      const key = fold(detail.name);
      if (removing.some((r) => isCalled(r, key))) continue;
      const row = left.find((r) => isCalled(r, key));
      if (row === undefined) {
        next.push(newRow(detail));
        continue;
      }
      left = left.filter((r) => r !== row);
      row.saved = detail;
      for (const field of ["name", "value"] as const)
        if (!row.typed[field] && row.sending[field] === 0)
          row[field] = detail[field];
      next.push(row);
    }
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
    if ("add" in write) row.sentName = write.add.name;
    else if (write.field === "name") row.sentName = write.text;
    undo = null;
    return inTurn(async () => {
      const target = row.saved?.name;
      let result: Answer | null = null;
      if ("add" in write) result = await change({ kind: "add", ...write.add });
      else if (target !== undefined)
        result = await change({ kind: "set", name: target, ...write });
      for (const f of fields) row.sending[f]--;
      if (row.sending.name + row.sending.value === 0) row.sentName = null;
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
      if (result === null) return;
      if (result.code === "RowNotFound" && target !== undefined) {
        message = gone(target);
        drop(row);
        merge(o.snapshot());
      } else if (
        result.code === "Duplicate" ||
        (result.code === "SchemaInvalid" && fields.includes("name"))
      )
        showError(row, field, result.message);
      else message = failure(result);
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
      undo = null;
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
          undo = { name, undoId, row, at };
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
