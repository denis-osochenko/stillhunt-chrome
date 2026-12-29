/** my-details HLD D10: the list of the My details section. The component only renders it and says when a field is left. */
import type { TrackerErrorInfo } from "@/errors";
import { shownDetails } from "@/service/contract/details";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  cleanDetail,
  DETAIL_LIMITS,
  NAME_MISSING,
  NAME_TOO_LONG,
  nameTaken,
  oneLine,
  sameName,
  VALUE_TOO_LONG,
  type Detail,
  type DetailChange,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import { describeOutcome } from "../outcome";
import { createAsk, holds } from "./ask";
import { createFailures } from "./failures";
import { DetailRow, type DetailField } from "./detail-row.svelte";

/** How the user is done with a field: went to another one of the row, pressed Enter, or left the row. */
export type Leave = "within" | "enter" | "left";

export interface DetailsListDeps {
  change(c: DetailChange): Promise<WriteOutcome>;
  undoRemove(token: string): Promise<WriteOutcome>;
  /** The stored snapshot: after an answer it already holds the change. */
  read(): Promise<TrackerSnapshot | null>;
  /** Wakes the worker, which first finishes the changes it has. */
  load(): Promise<unknown>;
  /** The section has shown these failures (my-details HLD D8). */
  ack(ids: string[]): void;
  newToken(): string;
}

/** A removal that can be undone. */
interface Removal {
  token: string;
  row: DetailRow;
  name: string;
  /** The row above it, and its place, for putting it back. */
  above: DetailRow | undefined;
  at: number;
  /** Whether the removal went through (or waits to). */
  accepted: Promise<boolean>;
}

/** The reason of a refused change; a gone detail speaks for itself (PRD §6). */
const reason = (error: TrackerErrorInfo): string =>
  error.code === "RowNotFound" || error.code === "Duplicate"
    ? error.message
    : (describeOutcome({ status: "failed", error }) ?? "");

/** Says how a change went; with a change that waits, that it does, after `first`. */
type Say = (
  text: string,
  waits?: { out: WriteOutcome; change: DetailChange },
  first?: string,
) => void;

export function createDetailsList(deps: DetailsListDeps) {
  let rows = $state.raw<DetailRow[]>([]);
  let message = $state("");
  let problem = $state("");
  let offer = $state.raw<Removal | null>(null);
  let latest: TrackerSnapshot | null = null;
  /** Removals not answered yet: snapshots may still list their rows. */
  let leaving: Removal[] = [];
  const failures = createFailures(deps.ack);
  /** The change that waits for Google, and what to say once it is written. */
  let later: { id: string; change: DetailChange; text: string } | null = null;
  const ask = createAsk(deps);
  /** Changes whose answer is still to come. */
  let open = 0;
  let closed = false;

  const drop = (row: DetailRow): void => {
    rows = rows.filter((r) => r !== row);
  };

  let changes = 0;
  /** A new change starts: what was said about the last one goes, and so does its Undo. The result says how this one went, unless a newer one has started. */
  function begin(): Say {
    offer = null;
    message = "";
    problem = "";
    later = null;
    const change = ++changes;
    return (text, waits, first = "") => {
      if (change !== changes) return;
      later = null;
      message = text;
      if (waits?.out.status !== "queued") return;
      message = `${first} ${describeOutcome(waits.out) ?? ""}`.trim();
      later = { id: waits.out.id, change: waits.change, text };
    };
  }

  /** The list as the snapshot has it, around the rows the user or a change is busy with. */
  function reconcile(s: TrackerSnapshot): void {
    let left = rows;
    const next = (shownDetails(s) ?? [])
      .filter((d) => !leaving.some((l) => sameName(l.name, d.name)))
      .map((d) => {
        const claims = (x: Detail | null) =>
          x !== null && sameName(x.name, d.name);
        const row =
          left.find((r) => claims(r.goal)) ??
          left.find((r) => claims(r.saved)) ??
          new DetailRow();
        left = left.filter((r) => r !== row);
        if (row.busy === 0) row.show(d);
        return row;
      });
    rows.forEach((row, i) => {
      if (!left.includes(row)) return;
      const isNew = row.goal === null;
      if (!isNew && row.busy === 0 && !row.typed.name && !row.typed.value)
        return;
      const above = next.indexOf(rows[i - 1] as DetailRow);
      next.splice(isNew ? next.length : above + 1, 0, row);
    });
    rows = next;
  }

  /** Unless the section is closed by then: the next one shows the failure. */
  function hear(out: WriteOutcome): WriteOutcome {
    if (!closed) failures.hear(out);
    return out;
  }

  /** The change that waited is written, or it is not and never will be: refused, or discarded by the user. */
  function settle(s: TrackerSnapshot): void {
    if (later === null) return;
    const { id, change, text } = later;
    const waiting = s.pendingDetails?.find((p) => p.id === id);
    if (waiting && !waiting.written) return;
    const refused = s.failed?.some((f) => f.id === id) ?? false;
    const made =
      waiting !== undefined ||
      (!refused && holds(shownDetails(s) ?? [], change));
    message = made ? text : "";
    if (!made) offer = null;
    later = null;
  }

  function sync(s: TrackerSnapshot): void {
    if (closed) return;
    if (latest !== null && latest.source?.id !== s.source?.id) {
      rows = [];
      leaving = [];
      begin();
    } else if ((s.loadedAt ?? 0) < (latest?.loadedAt ?? 0)) {
      return; // stored before the copy that answered a change
    }
    latest = s;
    reconcile(s);
    // While an answer is still to come, the failure may be its own.
    if (open === 0) problem = failures.unheard(s) ?? problem;
    settle(s);
  }

  /** Runs `job` after the row's earlier ones, and after those of other rows that give up the name it `claims`; then the list follows the sheet again. */
  function run<T>(
    row: DetailRow,
    job: () => Promise<T>,
    after: () => void = () => {},
    claims?: string,
  ): Promise<T> {
    const others =
      claims === undefined
        ? []
        : [...rows, ...leaving.map((l) => l.row)].filter(
            (r) => r !== row && r.leaves.some((n) => sameName(n, claims)),
          );
    row.busy++;
    open++;
    const done = Promise.all([row, ...others].map((r) => r.tail)).then(job);
    row.tail = done
      .then(() => deps.read())
      .catch(() => null)
      .then((s) => {
        open--;
        if (--row.busy === 0) row.leaves = [];
        after();
        if (s !== null) sync(s);
      });
    return done;
  }

  /** A refused text stays in its field, unless the user has typed another one since. */
  function refuse(
    row: DetailRow,
    field: DetailField,
    error: TrackerErrorInfo,
  ): void {
    row.typed[field] = true;
    if (error.code === "Duplicate") row.fail(field, error.message);
    else problem = reason(error);
  }

  function edit(row: DetailRow, field: DetailField, text: string): void {
    const say = begin();
    row.typed[field] = false;
    row[field] = text;
    if (row.goal) {
      if (field === "name") row.leaves.push(row.goal.name);
      row.goal = { ...row.goal, [field]: text };
    }
    const job = async (): Promise<void> => {
      const { saved } = row;
      // The detail was never written, or is gone: that has its own message.
      if (saved === null) {
        row.typed[field] = true;
        return;
      }
      const { name } = saved;
      const change: DetailChange = { type: "editDetail", name, field, text };
      const out = hear(await ask.change(change));
      if (out.status !== "failed") {
        row.saved = { ...saved, [field]: text };
        say(`${row.saved.name} saved.`, { out, change });
        return;
      }
      if (row.goal?.[field] === text)
        row.goal = { ...row.goal, [field]: saved[field] };
      if (out.error.code === "RowNotFound") {
        drop(row);
        row.saved = null;
        problem = reason(out.error);
      } else refuse(row, field, out.error);
    };
    void run(row, job, undefined, field === "name" ? text : undefined);
  }

  function create(row: DetailRow, d: Detail): void {
    const say = begin();
    row.goal = d;
    row.name = d.name;
    row.value = d.value;
    row.typed = { name: false, value: false };
    const job = async (): Promise<void> => {
      const change: DetailChange = { type: "addDetail", ...d };
      const out = hear(await ask.change(change));
      if (out.status !== "failed") {
        row.saved = d;
        say(`${d.name} saved.`, { out, change });
        return;
      }
      row.goal = null;
      refuse(row, "name", out.error);
    };
    void run(row, job, undefined, d.name);
  }

  /** The first thing wrong with what was typed in the row. */
  function check(
    row: DetailRow,
    name: string,
    value: string,
  ): [DetailField, string] | null {
    if (row.typed.name || row.goal === null) {
      if (fold(name) === "") return ["name", NAME_MISSING];
      if (name.length > DETAIL_LIMITS.name) return ["name", NAME_TOO_LONG];
      const other = rows.find(
        (r) => r !== row && r.goal !== null && sameName(r.goal.name, name),
      );
      if (other?.goal) return ["name", nameTaken(other.goal.name)];
    }
    if (row.typed.value && value.length > DETAIL_LIMITS.value)
      return ["value", VALUE_TOO_LONG];
    return null;
  }

  /** PRD §6: saves what changed in the row. With an error in it, nothing of the row is written. */
  function commit(row: DetailRow, how: Leave): void {
    if (!rows.includes(row)) return;
    const name = cleanDetail(row.name);
    const value = cleanDetail(row.value);
    const { goal } = row;
    if (goal === null && fold(name) === "") {
      if (value === "" && how === "left") drop(row);
      if (value === "" || how === "within") return;
    } else if (goal !== null && !row.typed.name && !row.typed.value) return;
    const wrong = check(row, name, value);
    if (wrong) return row.fail(...wrong);
    row.clearError();
    if (goal === null) return create(row, { name, value });
    const typed = { name, value };
    for (const field of ["name", "value"] as const) {
      if (!row.typed[field]) continue;
      if (typed[field] === cleanDetail(goal[field])) {
        row.typed[field] = false;
        row[field] = oneLine(goal[field]);
      } else edit(row, field, typed[field]);
    }
  }

  /** Puts a removed row back in its place, with what the sheet had. */
  function putBack({ row, above, at }: Removal): void {
    if (rows.includes(row)) return;
    row.typed = { name: false, value: false };
    row.clearError();
    if (row.saved) row.show(row.saved);
    const i = above ? rows.indexOf(above) + 1 : 0;
    rows = rows.toSpliced(i > 0 || at === 0 ? i : at, 0, row);
  }

  function remove(row: DetailRow): void {
    const at = rows.indexOf(row);
    if (at < 0) return;
    if (row.goal === null) return drop(row);
    const say = begin();
    const removal: Removal = {
      token: deps.newToken(),
      row,
      name: row.goal.name,
      above: rows[at - 1],
      at,
      accepted: Promise.resolve(false),
    };
    drop(row);
    row.leaves.push(removal.name);
    leaving.push(removal);
    offer = removal;
    const removedText = `${removal.name} removed.`;
    say(removedText);
    removal.accepted = run(
      row,
      async () => {
        // Without it its own add was refused.
        const name = row.saved?.name;
        const { token } = removal;
        const change: DetailChange | null =
          name === undefined ? null : { type: "removeDetail", name, token };
        const out = change && hear(await ask.change(change));
        if (change && out && out.status !== "failed") {
          say(removedText, { out, change }, removedText);
          return true;
        }
        const error = out?.status === "failed" ? out.error : null;
        say("");
        if (offer === removal) offer = null;
        if (error === null || error.code === "RowNotFound") drop(row);
        else putBack(removal);
        if (error) problem = reason(error);
        return false;
      },
      () => {
        leaving = leaving.filter((l) => l !== removal);
      },
    );
  }

  /** The row that is back, for the focus; null when there is nothing to undo. */
  function undo(): DetailRow | null {
    const removal = offer;
    if (removal === null) return null;
    const say = begin();
    putBack(removal);
    const change = changes;
    const { row, name, token } = removal;
    void run(row, async () => {
      if (!(await removal.accepted)) return; // refused: the row never left
      const back = row.saved ?? { name, value: "" };
      const out = hear(await ask.undoRemove(token, back));
      if (out.status !== "failed") {
        const change: DetailChange = { type: "addDetail", ...back };
        say(`${name} restored.`, { out, change }, `${name} restored.`);
        return;
      }
      drop(row);
      problem = reason(out.error);
      // Trying again helps unless the sheet itself is in the way.
      if (out.error.code === "Duplicate" || out.error.code === "RowNotFound")
        return;
      if (change === changes) {
        offer = removal;
        say(`${name} removed.`);
      }
    });
    return row;
  }

  /** The page or the section goes away: text in a field that was not left is saved, if it can be. */
  function flush(): void {
    for (const row of rows) commit(row, "within");
  }

  return {
    get rows() {
      return rows;
    },
    /** What happened to the last change. */
    get message() {
      return message;
    },
    /** Why a change was not saved. */
    get problem() {
      return problem;
    },
    get canUndo() {
      return offer !== null;
    },
    sync,
    type(row: DetailRow, field: DetailField, text: string): void {
      row[field] = text;
      row.typed[field] = true;
    },
    commit,
    /** A new empty row, or the one that is still empty. */
    add(): DetailRow {
      const blank = rows.find(
        (r) => r.goal === null && !r.name.trim() && !r.value.trim(),
      );
      if (blank) return blank;
      const row = new DetailRow();
      rows = [...rows, row];
      return row;
    },
    remove,
    undo,
    flush,
    /** The section is gone: what it sent goes on, and failures are left for the next one. */
    close(): void {
      flush();
      closed = true;
    },
  };
}

export type DetailsList = ReturnType<typeof createDetailsList>;
