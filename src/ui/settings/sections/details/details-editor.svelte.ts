/** my-details HLD §7: the My details list of Settings as a controller; the component only renders it. */
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { callRpc } from "@/service/contract/tracker-rpc";
import {
  cleanDetailText,
  detailNameProblem,
  detailValueProblem,
  noLongerListed,
  overlayDetail,
  type Detail,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import { shownDetails } from "@/ui/shared/details";
import { describeError } from "@/ui/shared/error-text";
import { describeOutcome } from "../outcome";
import {
  givesName,
  heldBack,
  type Draft,
  type Op,
  type Removal,
} from "./detail-ops";
import { createRowIds } from "./row-ids";

export type Field = "name" | "value";

/** One line of the list: the text its fields hold and what is wrong with it. */
export interface EditorRow {
  /** Stays the same through a rename, so the row keeps its focus. */
  id: number;
  /** The name the row is listed under; null for a new row. */
  saved: string | null;
  name: string;
  value: string;
  nameError: string;
  valueError: string;
}

export interface EditorDeps {
  rpc: typeof callRpc;
  snapshot: () => TrackerSnapshot;
  /** Puts keyboard focus on a field of a row, on Undo or on Add a detail; `ifLost`: only when nothing has it. */
  focus: (
    target: { row: number; field: Field } | "undo" | "add",
    ifLost?: boolean,
  ) => void;
}

/** A field shows a value on one line: what the browser drops is not a change. */
const oneLine = (s: string): string => s.replace(/[\r\n]/g, "");

export function createDetailsEditor({ rpc, snapshot, focus }: EditorDeps) {
  let ops = $state.raw<Op[]>([]);
  let drafts = $state.raw<readonly Draft[]>([]);
  let message = $state("");
  let removal = $state.raw<Removal | null>(null);
  let chain: Promise<unknown> = Promise.resolve(); // answers are taken in the order of the changes

  const ids = createRowIds();
  const draftOf = (id: number) => drafts.find((d) => d.row === id);

  /** The list as it will be once every change is saved. */
  const list = $derived.by(() => {
    const now = snapshot();
    const shown = ops
      .filter((o) => o.settledOn === undefined || o.settledOn === now)
      .reduce<Detail[]>(
        (l, o) => overlayDetail(l, o.change),
        shownDetails(now),
      );
    return ids.assign(shown);
  });

  const rows = $derived<EditorRow[]>([
    ...list.map((d) => toRow(d.id, d.name, d.name, d.value)),
    ...drafts
      .filter((d) => d.of === null)
      .map((d) => toRow(d.row, null, "", "")),
  ]);

  function toRow(
    id: number,
    saved: string | null,
    name: string,
    value: string,
  ): EditorRow {
    const draft = draftOf(id);
    return {
      id,
      saved,
      name: draft?.name ?? name,
      value: draft?.value ?? value,
      nameError: draft?.nameError ?? "",
      valueError: draft?.valueError ?? "",
    };
  }

  const dropDraft = (id: number): void => {
    drafts = drafts.filter((d) => d.row !== id);
  };
  /** Replaces the row's draft in its place: new rows keep their order. */
  function setDraft(draft: Draft): void {
    drafts =
      draftOf(draft.row) === undefined
        ? [...drafts, draft]
        : drafts.map((d) => (d.row === draft.row ? draft : d));
  }

  /** A row with unsent text left the list: the sheet changed meanwhile. */
  $effect(() => {
    for (const draft of drafts) {
      if (draft.of === null || list.some((d) => d.id === draft.row)) continue;
      dropDraft(draft.row);
      message = noLongerListed(draft.of);
      removal = null;
    }
  });

  const dropOp = (op: Op): void => {
    ops = ops.filter((o) => o !== op);
  };

  function settle(op: Op, waiting?: string): void {
    const settled: Op = {
      ...op,
      settledOn: snapshot(),
      ...(waiting !== undefined ? { waiting } : {}),
    };
    ops = ops.map((o) => (o === op ? settled : o));
  }

  /** Puts what a failed change held back into the row's fields; newer text stays. */
  function giveBack(op: Op, error: { name?: string; value?: string }): void {
    const now = draftOf(op.row);
    const { text, listedAs } = heldBack(op.change);
    const of = listedAs === undefined ? (now?.of ?? null) : listedAs;
    setDraft({
      ...text,
      ...now,
      row: op.row,
      of,
      ...(error.name !== undefined ? { nameError: error.name } : {}),
      ...(error.value !== undefined ? { valueError: error.value } : {}),
    });
  }

  function failed(op: Op, code: string | undefined, text: string): void {
    const { change, row } = op;
    const after = ops.filter((o) => o !== op && o.row === row && !o.settledOn);
    // Later changes of the row were made to the name or the row this one failed to give it: refused too.
    const later = givesName(change) ? after : [];
    // A newer value, or the row's removal, has taken this one's place.
    const replaced =
      change.kind === "setValue" &&
      after.some((o) => ["setValue", "remove"].includes(o.change.kind));
    if (change.kind === "add") ids.forget(change.name, row);
    if (change.kind === "rename") {
      ids.forget(change.to, row);
      ids.set(change.name, row);
    }
    const gone = code === "RowNotFound";
    if (gone && "name" in change) {
      dropDraft(row);
      message = noLongerListed(change.name);
    } else if (change.kind === "remove" || change.kind === "restore") {
      message = text;
    } else {
      const refused = code === "Duplicate" || code === "SchemaInvalid";
      for (const o of [...later].reverse()) giveBack(o, {});
      if (!replaced)
        giveBack(
          op,
          !refused
            ? {}
            : change.kind === "setValue"
              ? { value: text }
              : { name: text },
        );
      if (!refused) message = text;
    }
    ops = ops.filter((o) => o !== op && !later.includes(o));
  }

  /** Takes the answer to one change; `saved` runs when it was written or waits to be. */
  async function run(
    op: Op,
    saved: (out: Exclude<WriteOutcome, { status: "failed" }>) => void,
  ): Promise<void> {
    if (!ops.includes(op)) return; // given back when an earlier change of the row failed
    let out: WriteOutcome;
    try {
      out = await op.answer;
    } catch (e) {
      failed(op, undefined, describeError(e).message);
      return;
    }
    if (out.status === "failed") {
      const { code } = out.error;
      const own =
        code === "Duplicate" ||
        code === "SchemaInvalid" ||
        code === "RowNotFound";
      failed(
        op,
        code,
        own ? describeError(out.error).message : (describeOutcome(out) ?? ""),
      );
      return;
    }
    settle(op, out.status === "queued" ? out.id : undefined);
    saved(out);
  }

  const waits = (op: Op): boolean =>
    op.waiting !== undefined &&
    snapshot().pendingDetails?.some((p) => p.id === op.waiting) === true;

  /** The change that gives the row its name, while it may still be refused. */
  const naming = (row: number): string | undefined =>
    ops.findLast(
      (o) => o.row === row && givesName(o.change) && (!o.settledOn || waits(o)),
    )?.ref;

  /**
   * Sends a change at once: the worker keeps it even when the page is closed now.
   * It ends Undo and the line about the last change.
   */
  function start(
    row: number,
    change: DetailChange,
    needs: string | undefined = naming(row),
  ): Op {
    message = "";
    removal = null;
    const ref = crypto.randomUUID();
    const answer = rpc("tracker.changeDetail", {
      change,
      ref,
      ...(needs !== undefined ? { needs } : {}),
    });
    answer.catch(() => undefined); // `run` reports it, after the answers before it
    const op: Op = { row, change, ref, answer };
    const now = snapshot();
    ops = [...ops.filter((o) => (o.settledOn ?? now) === now || waits(o)), op];
    return op;
  }

  function enqueue(job: () => Promise<void>): void {
    chain = chain.then(job).catch(console.error);
  }

  function save(row: number, change: DetailChange, name: string): void {
    const op = start(row, change);
    enqueue(() =>
      run(op, (out) => {
        if (change.kind === "rename" && fold(change.name) !== fold(name))
          ids.forget(change.name, row);
        // A removal made since then has its own line.
        if (removal === null)
          message = describeOutcome(out) ?? `${name} saved.`;
      }),
    );
  }

  const rowOf = (id: number) => rows.find((r) => r.id === id);

  /** Sends what changed in the row; nothing while something in it is wrong. */
  function commit(id: number): void {
    const row = rowOf(id);
    const draft = draftOf(id);
    if (row === undefined || draft === undefined) return;
    const listed = list.find((d) => d.id === id);
    const changed = (field: Field): boolean =>
      listed === undefined ||
      (draft[field] !== undefined &&
        draft[field] !== oneLine(listed[field]) &&
        cleanDetailText(draft[field]) !== listed[field]);
    const name = changed("name") ? cleanDetailText(row.name) : null;
    const value = changed("value") ? cleanDetailText(row.value) : null;
    const others = list.filter((d) => d.id !== id).map((d) => d.name);
    const nameError = name === null ? null : detailNameProblem(name, others);
    const valueError = value === null ? null : detailValueProblem(value);
    if (nameError !== null || valueError !== null) {
      setDraft({
        row: id,
        of: draft.of,
        name: row.name,
        value: row.value,
        ...(nameError !== null ? { nameError } : {}),
        ...(valueError !== null ? { valueError } : {}),
      });
      return;
    }
    dropDraft(id);
    if (listed === undefined) {
      ids.set(name ?? "", id);
      const added = { name: name ?? "", value: value ?? "" };
      save(id, { kind: "add", ...added }, added.name);
      return;
    }
    if (name !== null) {
      ids.set(name, id);
      save(id, { kind: "rename", name: listed.name, to: name }, name);
    }
    if (value !== null) {
      const now = name ?? listed.name;
      save(id, { kind: "setValue", name: now, value }, now);
    }
  }

  /** Focus left a field; `left` says that it left the whole row. */
  function leave(id: number, left: boolean): void {
    const row = rowOf(id);
    if (row === undefined) return;
    if (row.saved === null && cleanDetailText(row.name) === "") {
      // A new row may get its value first.
      if (!left) return;
      if (cleanDetailText(row.value) === "") {
        dropDraft(id);
        return;
      }
    }
    commit(id);
  }

  function type(id: number, field: Field, text: string): void {
    const row = rowOf(id);
    if (row === undefined) return;
    setDraft({
      ...draftOf(id),
      row: id,
      of: row.saved,
      [field]: text,
      [`${field}Error`]: "",
    });
  }

  function add(): void {
    const empty = rows.find(
      (r) => r.saved === null && r.name === "" && r.value === "",
    );
    const id = empty?.id ?? ids.next();
    if (!empty) setDraft({ row: id, of: null });
    focus({ row: id, field: "name" });
  }

  function remove(id: number): void {
    const i = list.findIndex((d) => d.id === id);
    const listed = list[i];
    dropDraft(id);
    if (listed === undefined) {
      focus("add");
      return;
    }
    const { name, value } = listed;
    const detail = { name, value, after: list[i - 1]?.name ?? null };
    const op = start(id, { kind: "remove", name });
    const mine: Removal = { row: id, detail, ref: op.ref };
    removal = mine;
    message = `${name} removed.`;
    focus("undo");
    enqueue(async () => {
      mine.failed = true;
      await run(op, (out) => {
        mine.failed = false;
        if (out.status === "queued") {
          if (removal === mine) message = describeOutcome(out) ?? "";
        } else if (out.result !== null)
          mine.detail = out.result as RemovedDetail;
      });
      if (!mine.failed || removal !== mine) return;
      removal = null; // Undo goes, and may have had the focus
      focus({ row: id, field: "name" }, true);
    });
  }

  /** Puts the last removed detail back. The worker knows the whole row, and what to do when the removal still waits. */
  function undo(): void {
    const mine = removal;
    if (mine === null) return;
    const { detail, row } = mine;
    const op = start(row, { kind: "restore", detail }, mine.ref);
    focus({ row, field: "name" });
    enqueue(async () => {
      // The removal has its answer by now; refused, it has said why.
      if (mine.failed) dropOp(op);
      else
        await run(op, (out) => {
          if (removal === null)
            message = describeOutcome(out) ?? `${detail.name} restored.`;
        });
    });
  }

  return {
    get rows() {
      return rows;
    },
    /** The line under the list. */
    get message() {
      return message;
    },
    get canUndo() {
      return removal !== null;
    },
    type,
    /** Enter in a field. */
    commit,
    leave,
    add,
    remove,
    undo,
    /** The section goes away with text still in its fields: what can be saved is. */
    leaveAll: () => {
      for (const { row } of drafts) leave(row, true);
    },
  };
}
