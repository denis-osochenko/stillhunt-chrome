// @vitest-environment happy-dom
import { flushSync } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type {
  FailedWrite,
  PendingDetail,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import type { Detail, DetailChange } from "@/tracker/details";
import { must } from "@@/test/helpers/must";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import { createDetails } from "./controller.svelte";

const d = (name: string, value = "") => ({ name, value });
const offline = { code: "Offline" as const, message: "offline" };
const done = (result: unknown = null): WriteOutcome => ({
  status: "done",
  result,
});
const failed = (code: string, message: string): WriteOutcome => ({
  status: "failed",
  error: { code: code as "Offline", message },
});
const queued: WriteOutcome = { status: "queued", error: offline, id: "q1" };
/** The queue entry of a change, as the stored copy lists it. */
const entry = (
  change: DetailChange,
  over: Partial<PendingDetail> = {},
): PendingDetail => ({
  id: "q1",
  type: "changeDetails",
  key: "",
  change,
  attempts: 1,
  ...over,
});
const failure = (id: string, code: string, message: string): FailedWrite => ({
  id,
  type: "changeDetails",
  key: "",
  company: "GitHub",
  error: { code: code as "Offline", message },
  at: 1,
});

const stops: (() => void)[] = [];
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
});

interface Call {
  method: string;
  params: unknown;
  answer: (v: unknown) => void;
  reject: (e: unknown) => void;
}

/** The controller on a tracker holding `details`, with every RPC settled by hand. */
function make(details: Detail[] | undefined, over = {}) {
  const calls: Call[] = [];
  const rpc = vi.fn(
    (method: string, params: unknown) =>
      new Promise((answer, reject) => {
        calls.push({ method, params, answer, reject });
      }),
  );
  const first = settingsSnap({ ...(details ? { details } : {}), ...over });
  let prop = $state.raw(first);
  let stored: TrackerSnapshot | null = null;
  const focus = vi.fn();
  let ctl!: ReturnType<typeof createDetails>;
  stops.push(
    $effect.root(() => {
      ctl = createDetails({
        rpc: rpc as never,
        snapshot: () => prop,
        readSnapshot: async () => stored,
        focus,
      });
    }),
  );
  flushSync();

  let loads = first.loadedAt ?? 0;
  /** What the worker stores after a load. */
  const load = (list: Detail[], extra: Partial<TrackerSnapshot> = {}) =>
    (stored = settingsSnap({ details: list, loadedAt: ++loads, ...extra }));
  const push = (s: TrackerSnapshot) => {
    prop = s;
    flushSync();
  };
  const sent = () =>
    calls.map((c) => (c.params as { change?: unknown })?.change ?? c.method);
  const call = async (n: number) => {
    await until(() => expect(calls.length).toBeGreaterThan(n));
    return must(calls[n]);
  };
  /** Stores `list` and answers call `n`, then lets the controller finish. */
  const answer = async (n: number, list?: Detail[], out = done()) => {
    const c = await call(n);
    if (list) load(list);
    c.answer(out);
    await settle();
  };
  const row = (name: string) => must(ctl.rows.find((r) => r.name === name));
  const names = () => ctl.rows.map((r) => r.name);
  const retype = (
    name: string,
    field: "name" | "value",
    text: string,
    how: "enter" | "leaveField" | "leaveRow" = "enter",
  ) => {
    const { id } = row(name);
    ctl.type(id, field, text);
    ctl.commit(id, field, how);
    return id;
  };
  const newRow = () => {
    ctl.add();
    return must(ctl.rows.at(-1)).id;
  };
  return {
    ctl,
    rpc,
    focus,
    calls,
    call,
    answer,
    sent,
    load,
    push,
    row,
    names,
    retype,
    newRow,
  };
}

/** Lets the chain run; nothing here waits on time. */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("controller: the base list", () => {
  it("shows the page's copy, then the newer copy it read itself", async () => {
    const t = make([d("A")]);
    t.retype("A", "value", "1");
    await t.answer(0, [d("A", "1"), d("Z")]);
    expect(t.names()).toEqual(["A", "Z"]);
    // A later push wins again, and so does another tracker at any time.
    t.push(settingsSnap({ details: [d("P")], loadedAt: 9 }));
    expect(t.names()).toEqual(["P"]);
    t.push(
      settingsSnap({
        details: [d("Q")],
        source: { name: "O", id: "sheet2" },
      }),
    );
    expect(t.names()).toEqual(["Q"]);
  });

  it("asks for one fresh load when the copy has no details", async () => {
    const t = make(undefined);
    expect(t.ctl.known).toBe(false);
    expect(t.ctl.rows).toEqual([]);
    t.push(settingsSnap({ loadedAt: 1 }));
    expect(t.sent()).toEqual(["tracker.refresh"]);
    (await t.call(0)).answer(settingsSnap({ details: [d("A")], loadedAt: 2 }));
    await settle();
    expect(t.ctl.known).toBe(true);
    expect(t.names()).toEqual(["A"]);
  });

  it("does not ask when the copy reports an error", () => {
    const t = make(undefined, { error: offline });
    expect(t.ctl.known).toBe(false);
    expect(t.calls).toEqual([]);
  });
});

describe("controller: ids and typed text", () => {
  it("keeps the id through a rename whose snapshot arrives before the answer", async () => {
    const t = make([d("A"), d("B")]);
    const id = t.retype("A", "name", "C");
    await t.call(0);
    expect(t.row("C").id).toBe(id);
    t.push(settingsSnap({ details: [d("C"), d("B")], loadedAt: 2 }));
    expect(t.row("C").id).toBe(id);
  });

  it("keeps the id of an added row whose snapshot arrives before the answer", async () => {
    const t = make([d("A")]);
    const id = t.newRow();
    t.ctl.type(id, "name", "N");
    t.ctl.commit(id, "name", "enter");
    await t.call(0);
    t.push(settingsSnap({ details: [d("A"), d("N")], loadedAt: 2 }));
    expect(t.ctl.rows.map((r) => [r.id === id, r.saved, r.name])).toEqual([
      [false, d("A"), "A"],
      [true, null, "N"],
    ]);
    await t.answer(0, [d("A"), d("N")]);
    expect(t.row("N")).toMatchObject({ id, saved: d("N") });
  });

  it("keeps typed text only while it differs, also through a push", () => {
    const t = make([d("A", "1")]);
    const { id } = t.row("A");
    t.ctl.type(id, "value", "12");
    t.push(settingsSnap({ details: [d("A", "9")], loadedAt: 2 }));
    expect(t.row("A").value).toBe("12");
    t.ctl.type(id, "value", "9");
    t.push(settingsSnap({ details: [d("A", "7")], loadedAt: 3 }));
    expect(t.row("A").value).toBe("7");
  });

  it("keeps text typed again while the save is in flight", async () => {
    const t = make([d("A", "1")]);
    const id = t.retype("A", "value", "2 ");
    await t.call(0);
    t.ctl.type(id, "value", "23");
    await t.answer(0, [d("A", "2")]);
    expect(t.row("A").value).toBe("23");
  });

  it("writes the old text when it is typed back during the save", async () => {
    const t = make([d("A", "1")]);
    const id = t.retype("A", "value", "2");
    await t.call(0);
    t.ctl.type(id, "value", "1");
    t.ctl.commit(id, "value", "leaveRow");
    await t.answer(0, [d("A", "2")]);
    await t.answer(1, [d("A", "1")]);
    expect(t.sent()[1]).toEqual({ kind: "setValue", name: "A", value: "1" });
    expect(t.row("A").value).toBe("1");
  });
});

describe("controller: saving", () => {
  it("runs changes one at a time, a value after a rename going to the new name", async () => {
    const t = make([d("A")]);
    const id = t.retype("A", "name", "B", "leaveField");
    t.ctl.type(id, "value", " v ");
    t.ctl.commit(id, "value", "leaveRow");
    await settle();
    expect(t.sent()).toEqual([{ kind: "rename", name: "A", to: "B" }]);
    await t.answer(0, [d("B")]);
    expect(t.sent()[1]).toEqual({ kind: "setValue", name: "B", value: "v" });
    await t.answer(1, [d("B", "v")]);
    expect(t.row("B")).toMatchObject({ value: "v", saved: d("B", "v") });
  });

  it("writes once for Enter followed by leaving the field", async () => {
    const t = make([d("A")]);
    const id = t.retype("A", "value", "1");
    t.ctl.commit(id, "value", "leaveRow");
    await t.answer(0, [d("A", "1")]);
    expect(t.calls).toHaveLength(1);
  });

  it("writes nothing for a row that is gone by then", async () => {
    const t = make([d("A"), d("B")]);
    t.retype("A", "value", "1");
    t.retype("B", "value", "2");
    await t.answer(0, [d("A", "1")]);
    expect(t.calls).toHaveLength(1);
  });

  it("writes nothing for unchanged text, also with spaces around it", async () => {
    const t = make([d("A", "1")]);
    t.retype("A", "value", " 1 ");
    t.ctl.commit(t.row("A").id, "name", "leaveRow");
    await settle();
    expect(t.calls).toEqual([]);
    expect(t.row("A").value).toBe("1");
  });

  it("says what was saved", async () => {
    const t = make([d("GitHub")]);
    t.retype("GitHub", "value", "x");
    await t.answer(0, [d("GitHub", "x")]);
    expect(t.ctl.message).toBe("GitHub saved.");
  });
});

describe("controller: errors", () => {
  it("shows the name errors and writes nothing", async () => {
    const t = make([d("GitHub"), d("A")]);
    t.retype("A", "name", "  ");
    await settle();
    expect(t.ctl.rows[1]?.error).toEqual({
      field: "name",
      text: "Give this detail a name.",
    });
    t.retype("  ", "name", " github ");
    await settle();
    expect(t.ctl.rows[1]?.error?.text).toBe("“GitHub” is already in the list.");
    expect(t.ctl.rows[1]?.name).toBe(" github ");
    expect(t.calls).toEqual([]);
  });

  it("clears the error when the text is put back", async () => {
    const t = make([d("A")]);
    const id = t.retype("A", "name", "");
    await settle();
    t.ctl.type(id, "name", "A");
    t.ctl.commit(id, "name", "leaveRow");
    await settle();
    expect(t.row("A").error).toBeNull();
    expect(t.calls).toEqual([]);
  });

  it("holds a value back while the name is wrong and saves it once the name is fixed", async () => {
    const t = make([d("A"), d("B")]);
    const id = t.retype("A", "name", "B", "leaveField");
    t.ctl.type(id, "value", "v");
    t.ctl.commit(id, "value", "leaveRow");
    await settle();
    expect(t.calls).toEqual([]);
    t.ctl.type(id, "name", "C");
    t.ctl.commit(id, "name", "enter");
    await t.answer(0, [d("C"), d("B")]);
    await t.answer(1, [d("C", "v"), d("B")]);
    expect(t.sent()).toEqual([
      { kind: "rename", name: "A", to: "C" },
      { kind: "setValue", name: "C", value: "v" },
    ]);
    expect(t.row("C").error).toBeNull();
  });

  it("saves a held value when the name is put back", async () => {
    const t = make([d("A"), d("B")]);
    const id = t.retype("A", "name", "B", "leaveField");
    t.ctl.type(id, "value", "v");
    t.ctl.commit(id, "value", "leaveRow");
    await settle();
    t.ctl.type(id, "name", "A");
    t.ctl.commit(id, "name", "enter");
    await t.answer(0, [d("A", "v"), d("B")]);
    expect(t.sent()).toEqual([{ kind: "setValue", name: "A", value: "v" }]);
  });

  it("holds a name back while the value is too long", async () => {
    const t = make([d("A")]);
    const id = t.retype("A", "value", "x".repeat(501), "leaveField");
    t.ctl.type(id, "name", "B");
    t.ctl.commit(id, "name", "leaveRow");
    await settle();
    expect(t.calls).toEqual([]);
    expect(t.ctl.rows[0]?.error).toEqual({
      field: "value",
      text: "Keep the value to 500 characters.",
    });
  });

  it("turns a Duplicate answer into the row's error", async () => {
    const t = make([d("A")]);
    t.retype("A", "name", "B");
    await t.answer(
      0,
      [d("A"), d("B")],
      failed("Duplicate", "“B” is already in the list."),
    );
    expect(t.ctl.rows[0]).toMatchObject({
      name: "B",
      saved: d("A"),
      error: { field: "name", text: "“B” is already in the list." },
    });
    expect(t.ctl.message).toBe("");
  });
});

describe("controller: new rows", () => {
  it("appends an empty row and asks for focus on its name", () => {
    const t = make([d("A")]);
    const id = t.newRow();
    expect(t.ctl.rows.at(-1)).toMatchObject({ saved: null, name: "" });
    expect(t.focus).toHaveBeenCalledWith({
      kind: "field",
      id,
      field: "name",
    });
    expect(t.calls).toEqual([]);
  });

  it("adds it on leaving a field once it has a name, with the value typed", async () => {
    const t = make([d("A")]);
    const id = t.newRow();
    t.ctl.type(id, "value", " v ");
    t.ctl.commit(id, "value", "leaveField");
    t.ctl.type(id, "name", " N ");
    t.ctl.commit(id, "name", "leaveField");
    await t.answer(0, [d("A"), d("N", "v")]);
    expect(t.sent()).toEqual([{ kind: "add", name: "N", value: "v" }]);
    expect(t.row("N")).toMatchObject({ id, saved: d("N", "v"), value: "v" });
    expect(t.ctl.message).toBe("N saved.");
  });

  it("drops a row left without a name and a value", () => {
    const t = make([d("A")]);
    const id = t.newRow();
    t.ctl.commit(id, "name", "leaveField");
    expect(t.ctl.rows).toHaveLength(2);
    t.ctl.commit(id, "value", "leaveRow");
    expect(t.names()).toEqual(["A"]);
  });

  it.each([
    ["leaveRow", "v"],
    ["enter", "v"],
    ["enter", ""],
  ] as const)("asks for a name on %s with value '%s'", (how, value) => {
    const t = make([]);
    const id = t.newRow();
    t.ctl.type(id, "value", value);
    t.ctl.commit(id, "value", how);
    expect(t.ctl.rows[0]?.error?.text).toBe("Give this detail a name.");
    expect(t.calls).toEqual([]);
  });

  it("refuses a used name and a value that is too long", async () => {
    const t = make([d("A")]);
    const id = t.newRow();
    t.ctl.type(id, "name", "a");
    t.ctl.commit(id, "name", "enter");
    await settle();
    expect(t.ctl.rows[1]?.error?.text).toBe("“A” is already in the list.");
    t.ctl.type(id, "name", "B");
    t.ctl.type(id, "value", "x".repeat(501));
    t.ctl.commit(id, "name", "enter");
    await settle();
    expect(t.ctl.rows[1]?.error?.field).toBe("value");
    expect(t.calls).toEqual([]);
  });

  it("stays a new row with its text when the add fails", async () => {
    const t = make([]);
    const id = t.newRow();
    t.ctl.type(id, "name", "N");
    t.ctl.commit(id, "name", "enter");
    await t.answer(0, [], failed("SchemaInvalid", "Broken."));
    expect(t.ctl.rows).toMatchObject([{ id, saved: null, name: "N" }]);
    expect(t.ctl.message).toBe("Could not save: Broken.");
  });

  it("writes a value left while the add is in flight as a change", async () => {
    const t = make([]);
    const id = t.newRow();
    t.ctl.type(id, "name", "N");
    t.ctl.commit(id, "name", "leaveField");
    await t.call(0);
    t.ctl.type(id, "value", "v");
    t.ctl.commit(id, "value", "leaveRow");
    await t.answer(0, [d("N")]);
    await t.answer(1, [d("N", "v")]);
    expect(t.sent()[1]).toEqual({ kind: "setValue", name: "N", value: "v" });
  });
});

describe("controller: queued, stale and failed answers", () => {
  const change = { kind: "setValue", name: "A", value: "2" } as const;
  const waits = { pending: [entry(change)], pendingWrites: 1 };

  /** A changed to 2 offline: the answer is "queued". */
  async function queuedChange() {
    const t = make([d("A", "1")]);
    t.retype("A", "value", "2");
    const c = await t.call(0);
    t.load([d("A", "1")], { ...waits, loadedAt: 1 });
    c.answer(queued);
    await settle();
    return t;
  }

  it("shows a queued change until a copy without it arrives, then says it is saved", async () => {
    const t = await queuedChange();
    expect(t.row("A").saved).toEqual(d("A", "2"));
    expect(t.ctl.message).toBe(
      "Not saved yet (Can't reach Google right now. Check your connection and try again.). It will be saved when the tracker is reachable again.",
    );
    t.push(t.load([d("A", "1")], waits));
    expect(t.row("A").saved).toEqual(d("A", "2"));
    expect(t.ctl.message).toContain("Not saved yet");
    t.push(t.load([d("A", "2")]));
    expect(t.row("A").saved).toEqual(d("A", "2"));
    expect(t.ctl.message).toBe("A saved.");
  });

  it("says nothing more about a queued change the user discarded", async () => {
    const t = await queuedChange();
    t.push(t.load([d("A", "1")]));
    expect(t.row("A").value).toBe("1");
    expect(t.ctl.message).toBe("");
  });

  it("reports a queued change that is refused later, once, and acknowledges it", async () => {
    const t = await queuedChange();
    const failed = [
      failure("q1", "RowNotFound", "“A” is no longer in your sheet."),
    ];
    t.push(t.load([d("B")], { failed }));
    expect(t.names()).toEqual(["B"]);
    expect(t.ctl.message).toBe("“A” is no longer in your sheet.");
    expect(t.calls.at(-1)).toMatchObject({
      method: "tracker.ackFailed",
      params: { ids: ["q1"] },
    });
    t.push(t.load([d("B")], { failed }));
    expect(t.calls).toHaveLength(2);
  });

  it("keeps the refusal of an earlier change beside the message of the next one", async () => {
    const t = await queuedChange();
    t.newRow();
    t.retype("", "name", "N");
    const c = await t.call(1);
    const gone = failure("q1", "RowNotFound", "“A” is gone.");
    t.push(t.load([d("N")], { failed: [gone] }));
    c.answer(done());
    await settle();
    expect(t.ctl.message).toBe("“A” is gone. N saved.");
  });

  it("reports a change of an earlier visit, but not a failed write of the board", () => {
    const board = { ...failure("b1", "Conflict", "x"), type: "setStatus" };
    const own = failure("q0", "ReadOnly", "View only.");
    const t = make([d("A")], { failed: [board, own] });
    expect(t.ctl.message).toBe("Could not save: View only.");
    expect(t.calls.map((c) => c.params)).toEqual([{ ids: ["q0"] }]);
  });

  it("shows a change that waits from an earlier visit", () => {
    const t = make([d("A", "1")], waits);
    expect(t.row("A").saved).toEqual(d("A", "2"));
  });

  it("keeps a written change on top of a stale copy until a later load", async () => {
    const t = make([d("A", "1")]);
    t.retype("A", "value", "2");
    const c = await t.call(0);
    t.load([d("A", "1")], {
      stale: true,
      loadedAt: 1,
      pending: [entry(change, { written: true })],
    });
    c.answer(done());
    await settle();
    expect(t.row("A").saved).toEqual(d("A", "2"));
    t.push(settingsSnap({ details: [d("A", "3")], loadedAt: 2 }));
    expect(t.row("A").saved).toEqual(d("A", "3"));
  });

  it("shows the current list and the error's words when the row is gone", async () => {
    const t = make([d("GitHub"), d("A")]);
    t.retype("GitHub", "value", "x");
    await t.answer(
      0,
      [d("A")],
      failed("RowNotFound", "“GitHub” is no longer in your sheet."),
    );
    expect(t.names()).toEqual(["A"]);
    expect(t.ctl.message).toBe("“GitHub” is no longer in your sheet.");
  });

  it("keeps the typed text and tells the reason of another failure, also a thrown one", async () => {
    const t = make([d("A")]);
    t.retype("A", "value", "x");
    (await t.call(0)).reject({ code: "ReadOnly", message: "View only." });
    await settle();
    expect(t.row("A")).toMatchObject({ value: "x", saved: d("A") });
    expect(t.ctl.message).toBe("Could not save: View only.");
  });
});

describe("controller: remove and undo", () => {
  const list = [d("A"), d("GitHub", "g")];
  const removed = { ...d("GitHub", "g"), after: "A", gap: 3, cells: ["n"] };

  /** The row as the sheet had it, told by the queue entry once it went out. */
  const record = { ...removed, repeats: 1 };
  const wentOut = { sent: { removed: record } };
  const waits = (over: Partial<PendingDetail> = {}) => ({
    pending: [entry({ kind: "remove", name: "GitHub" }, over)],
  });

  async function removedGitHub(
    out: WriteOutcome = done(removed),
    over: Partial<PendingDetail> = {},
  ) {
    const t = make(list);
    const { id } = t.row("GitHub");
    t.ctl.remove(id);
    expect(t.names()).toEqual(["A"]);
    expect(t.ctl.undoable).toBe(false);
    const c = await t.call(0);
    if (out.status === "queued") t.load(list, { ...waits(over), loadedAt: 1 });
    else t.load([d("A")]);
    c.answer(out);
    await settle();
    return { ...t, id };
  }

  it("hides the row at once, offers Undo and asks for focus there", async () => {
    const t = await removedGitHub();
    expect(t.sent()).toEqual([{ kind: "remove", name: "GitHub" }]);
    expect(t.ctl.message).toBe("GitHub removed.");
    expect(t.ctl.undoable).toBe(true);
    expect(t.focus).toHaveBeenLastCalledWith({ kind: "undo" });
  });

  it("brings the row back when the removal fails", async () => {
    const t = make(list);
    t.ctl.remove(t.row("GitHub").id);
    await t.answer(0, list, failed("ReadOnly", "View only."));
    expect(t.names()).toEqual(["A", "GitHub"]);
    expect(t.ctl.message).toBe("Could not save: View only.");
    expect(t.ctl.undoable).toBe(false);
  });

  it("restores what the answer holds and focuses the remove button", async () => {
    const t = await removedGitHub();
    t.ctl.undo();
    expect(t.ctl.undoable).toBe(false);
    await t.answer(1, list);
    expect(t.sent()[1]).toEqual({ kind: "restore", removed });
    expect(t.row("GitHub").id).toBe(t.id);
    expect(t.ctl.message).toBe("GitHub is back in the list.");
    expect(t.focus).toHaveBeenLastCalledWith({ kind: "remove", id: t.id });
  });

  it("offers Undo again when the restore fails", async () => {
    const t = await removedGitHub();
    t.ctl.undo();
    await t.answer(1, [d("A")], failed("ReadOnly", "View only."));
    expect(t.ctl.undoable).toBe(true);
  });

  it("forgets Undo once the next change is sent, not on a refused one", async () => {
    const t = await removedGitHub();
    t.retype("A", "name", "");
    await settle();
    expect(t.ctl.undoable).toBe(true);
    t.retype("", "value", "1");
    await settle();
    expect(t.ctl.undoable).toBe(true);
    t.ctl.type(must(t.ctl.rows[0]).id, "name", "B");
    t.ctl.commit(must(t.ctl.rows[0]).id, "name", "enter");
    await t.call(1);
    expect(t.ctl.undoable).toBe(false);
    expect(t.ctl.message).toBe("");
  });

  it("takes a queued removal that was never sent back from the queue", async () => {
    const t = await removedGitHub(queued);
    expect(t.names()).toEqual(["A"]);
    expect(t.ctl.undoable).toBe(true);
    expect(t.ctl.message).toContain("Not saved yet");
    t.ctl.undo();
    const c = await t.call(1);
    expect([c.method, c.params]).toEqual([
      "tracker.cancelPending",
      { id: "q1" },
    ]);
    t.load(list, { loadedAt: 1 });
    c.answer("cancelled");
    await settle();
    expect(t.names()).toEqual(["A", "GitHub"]);
    expect(t.calls).toHaveLength(2);
    expect(t.ctl.message).toBe("GitHub is back in the list.");
    expect(t.focus).toHaveBeenLastCalledWith({ kind: "remove", id: t.id });
  });

  it.each([
    ["done", done(), "GitHub is back in the list."],
    ["queued", { ...queued, id: "q2" }, /^Not saved yet/],
    [
      "refused: the row never left and has another value",
      failed("Duplicate", "“GitHub” is already in the list."),
      "GitHub is back in the list.",
    ],
  ])(
    "also restores a queued removal that went out: its answer may be lost (%s)",
    async (_, out, text) => {
      const t = await removedGitHub(queued, wentOut);
      t.ctl.undo();
      const c = await t.call(1);
      const restores = { kind: "restore", removed: record } as const;
      const pending = [entry(restores, { id: "q2" })];
      const left = out.status === "queued" ? { pending } : {};
      t.load(list, { loadedAt: 1, ...left });
      c.answer("cancelled");
      await t.answer(2, undefined, out as WriteOutcome);
      expect(t.sent()[2]).toEqual(restores);
      expect(t.names()).toEqual(["A", "GitHub"]);
      expect(t.ctl.message).toMatch(text);
      expect(t.ctl.undoable).toBe(false);
    },
  );

  it("restores the row as the sheet had it when a queued removal ran later", async () => {
    const t = await removedGitHub(queued);
    t.push(t.load(list, waits({ ...wentOut, written: true })));
    t.push(t.load([d("A"), d("github", "second")]));
    expect(t.ctl.message).toBe("GitHub removed.");
    t.ctl.undo();
    (await t.call(1)).answer("notFound");
    await t.answer(2, list);
    expect(t.sent()[2]).toEqual({ kind: "restore", removed: record });
  });

  it("keeps Undo and says why when a name is taken by now", async () => {
    const t = await removedGitHub();
    t.ctl.undo();
    await t.answer(1, [d("A"), d("github", "x")], failed("Duplicate", "Taken"));
    expect(t.ctl.message).toBe("Could not save: Taken");
    expect(t.ctl.undoable).toBe(true);
  });

  it("forgets the Undo of a queued removal the user discarded", async () => {
    const t = await removedGitHub(queued);
    t.push(t.load(list));
    expect(t.names()).toEqual(["A", "GitHub"]);
    expect(t.ctl.message).toBe("");
    expect(t.ctl.undoable).toBe(false);
  });

  it("forgets the Undo of a queued removal that is refused later", async () => {
    const t = await removedGitHub(queued);
    t.push(t.load(list, { failed: [failure("q1", "ReadOnly", "No.")] }));
    expect(t.ctl.undoable).toBe(false);
    expect(t.names()).toEqual(["A", "GitHub"]);
  });

  it("restores a record built from the list when the queued removal already ran", async () => {
    const t = await removedGitHub(queued);
    t.ctl.undo();
    (await t.call(1)).answer("notFound");
    await t.answer(2, list);
    expect(t.sent()[2]).toEqual({
      kind: "restore",
      removed: { ...d("GitHub", "g"), after: "A", gap: 1, cells: [] },
    });
  });

  it("drops a new row without a write", () => {
    const t = make([]);
    const id = t.newRow();
    t.ctl.remove(id);
    expect(t.ctl.rows).toEqual([]);
    expect(t.calls).toEqual([]);
  });

  it("removes a row whose add is still in flight, after the add", async () => {
    const t = make([]);
    const id = t.newRow();
    t.ctl.type(id, "name", "N");
    t.ctl.commit(id, "name", "enter");
    await t.call(0);
    t.ctl.remove(id);
    expect(t.ctl.rows).toEqual([]);
    await t.answer(0, [d("N")]);
    await t.answer(1, [], done({ ...d("N"), after: null, gap: 1, cells: [] }));
    expect(t.sent()[1]).toEqual({ kind: "remove", name: "N" });
    expect(t.ctl.rows).toEqual([]);
  });
});

describe("controller: another tracker", () => {
  const other = (loadedAt = 9) =>
    settingsSnap({
      details: [d("Phone", "B's")],
      source: { name: "Other", id: "sheet2" },
      loadedAt,
    });

  it("forgets Undo, typed text, errors, new rows and the message", async () => {
    const t = make([d("Phone", "1"), d("GitHub")]);
    t.ctl.remove(t.row("GitHub").id);
    await t.answer(0, [d("Phone", "1")]);
    t.newRow();
    t.ctl.type(t.row("Phone").id, "value", "typed");
    t.push(other());
    expect(t.ctl.rows).toMatchObject([{ name: "Phone", value: "B's" }]);
    expect(t.ctl.undoable).toBe(false);
    expect(t.ctl.message).toBe("");
  });

  it("sends nothing that was still waiting for its turn, and ignores a late answer", async () => {
    const t = make([d("Phone", "1"), d("GitHub", "2")]);
    t.ctl.remove(t.row("GitHub").id);
    t.retype("Phone", "value", "x");
    const c = await t.call(0);
    t.push(other());
    c.answer(done());
    await settle();
    expect(t.calls).toHaveLength(1);
    expect(t.ctl.undoable).toBe(false);
    expect(t.row("Phone").value).toBe("B's");
  });
});
