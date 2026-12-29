import { describe, expect, it } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type {
  FailedWrite,
  PendingDetail,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import {
  applyDetailChanges,
  type Detail,
  type DetailChange,
} from "@/tracker/details";
import { settingsSnap } from "@@/test/helpers/settings";
import { must } from "@@/test/helpers/must";
import { until } from "@@/test/helpers/until";
import type { DetailField } from "./detail-row.svelte";
import { createDetailsList } from "./details-list.svelte";

/** What Chrome gives a page whose message lost its receiver. */
const STOPPED = new Error("The message channel closed before a response");
const DONE: WriteOutcome = { status: "done", result: null };
const QUEUED: WriteOutcome = {
  status: "queued",
  id: "q",
  error: { code: "Offline", message: "" },
};
const refused = (
  code: "Duplicate" | "RowNotFound" | "Forbidden",
  message = "",
): WriteOutcome => ({ status: "failed", error: { code, message } });
const GONE = refused("RowNotFound", "“GitHub” is no longer in your sheet.");

const START: Detail[] = [
  { name: "Phone", value: "007" },
  { name: "GitHub", value: "gh" },
  { name: "Email", value: "" },
];

/**
 * The list over a stand-in for the worker: `answers` are taken in order (done
 * when none is left), a done or queued change is in the next stored snapshot.
 * With `hold` an answer waits for `release`. "stopped": the worker stops before it
 * answers, with the change in its queue; "stopped early": before it had the change.
 */
function setup(
  answers: (WriteOutcome | "stopped" | "stopped early")[] = [],
  hold = false,
) {
  let details = START;
  let loadedAt = 1;
  /** Changes that wait; they are in `details` too, which the pages do not mind. */
  let pending: PendingDetail[] = [];
  const sent: (DetailChange | { undo: string })[] = [];
  const acked: string[][] = [];
  let waiting: (() => void)[] = [];
  const removed: { token: string; d: Detail; after: string | null }[] = [];
  const snap = (over: Partial<TrackerSnapshot> = {}) =>
    settingsSnap({ details, pendingDetails: pending, loadedAt, ...over });
  const answer = async (
    apply: () => void,
    change?: DetailChange,
  ): Promise<WriteOutcome> => {
    if (hold) await new Promise<void>((r) => waiting.push(r));
    const out = answers.shift() ?? DONE;
    if (out === "stopped early") throw STOPPED;
    if (out === "stopped" || out.status !== "failed") apply();
    loadedAt++;
    if (out === "stopped") throw STOPPED;
    pending =
      out.status === "queued" && change ? [{ id: "q", change }] : pending;
    return out;
  };
  let tokens = 0;
  const loads = { count: 0 };
  const list = createDetailsList({
    change: (c) => {
      sent.push(c);
      return answer(() => {
        if (c.type === "removeDetail") {
          // The worker knows a removal by its token: sent again, it is not made again.
          if (removed.some((r) => r.token === c.token)) return;
          const at = details.findIndex((d) => d.name === c.name);
          removed.push({
            token: c.token,
            d: must(details[at]),
            after: details[at - 1]?.name ?? null,
          });
        }
        details = applyDetailChanges(details, [c]);
      }, c);
    },
    undoRemove: (token) => {
      sent.push({ undo: token });
      return answer(() => {
        const r = must(removed.find((x) => x.token === token));
        details = applyDetailChanges(details, [
          { type: "restoreDetail", ...r.d, after: r.after },
        ]);
      });
    },
    read: async () => snap(),
    load: async () => void loads.count++,
    ack: (ids) => void acked.push(ids),
    newToken: () => `t${++tokens}`,
  });
  list.sync(snap());
  const names = () => list.rows.map((r) => r.name);
  const row = (name: string) => must(list.rows.find((r) => r.name === name));
  return {
    list,
    sent,
    acked,
    loads,
    snap,
    /** Google is back: what waited is written. */
    written() {
      list.sync(
        snap({ pendingDetails: pending.map((p) => ({ ...p, written: true })) }),
      );
      pending = [];
      loadedAt++;
      list.sync(snap());
    },
    /** What waited is dropped: the user discarded it, or `error` refused it. */
    dropped(next: Detail[], error?: FailedWrite["error"]) {
      const failed = pending.map(({ id, change: { name } }) => ({
        id,
        type: "detail" as const,
        key: name,
        company: name,
        error: must(error ?? { code: "Unknown" as const, message: "" }),
        at: 1,
      }));
      details = next;
      pending = [];
      loadedAt++;
      list.sync(snap(error ? { failed } : {}));
    },
    names,
    row,
    /** Types into a field and leaves the row. */
    put(name: string, field: DetailField, text: string) {
      const r = row(name);
      list.type(r, field, text);
      list.commit(r, "left");
      return r;
    },
    /** What the sheet holds, changed by somebody else. */
    sheet(next: Detail[]) {
      details = next;
      loadedAt++;
    },
    async release() {
      await until(() => expect(waiting.length).toBeGreaterThan(0));
      const go = waiting;
      waiting = [];
      for (const r of go) r();
    },
    idle: () => until(() => expect(list.rows.every((r) => !r.busy)).toBe(true)),
  };
}

const TAKEN = "“GitHub” is already in the list.";

describe("saving a field", () => {
  it("sends one change with the cleaned text and says so", async () => {
    const t = setup();
    const r = t.put("GitHub", "value", "  new\n");
    await until(() => expect(t.list.message).toBe("GitHub saved."));
    expect(t.sent).toEqual([
      { type: "editDetail", name: "GitHub", field: "value", text: "new" },
    ]);
    expect(r.value).toBe("new");
  });

  it("sends nothing when the text is the same, and shows it as saved", async () => {
    const t = setup();
    const r = t.put("GitHub", "value", " gh ");
    t.put("Phone", "name", "Phone");
    t.list.commit(t.row("Email"), "left");
    await t.idle();
    expect(t.sent).toEqual([]);
    expect(r.value).toBe("gh");
  });

  it("follows a renamed detail: the value changed behind it goes to the new name", async () => {
    const t = setup([], true);
    const r = t.row("GitHub");
    t.list.type(r, "name", "Code");
    t.list.commit(r, "within");
    t.list.type(r, "value", "x");
    t.list.commit(r, "left");
    await t.release();
    await t.release();
    await t.idle();
    expect(t.sent).toEqual([
      { type: "editDetail", name: "GitHub", field: "name", text: "Code" },
      { type: "editDetail", name: "Code", field: "value", text: "x" },
    ]);
    expect(t.names()).toEqual(["Phone", "Code", "Email"]);
    expect(r.saved).toEqual({ name: "Code", value: "x" });
  });

  it("after a refused rename the value behind it stays with the old detail", async () => {
    const t = setup(
      [refused("Duplicate", "“Code” is already in the list.")],
      true,
    );
    const r = t.row("GitHub");
    t.list.type(r, "name", "Code");
    t.list.commit(r, "within");
    t.list.type(r, "value", "x");
    t.list.commit(r, "left");
    await t.release();
    await t.release();
    await t.idle();
    expect(t.sent[1]).toMatchObject({ name: "GitHub", text: "x" });
    expect(r.error).toBe("“Code” is already in the list.");
    expect(r.name).toBe("Code"); // the typed text stays
    expect(r.saved).toEqual({ name: "GitHub", value: "x" });
  });

  it("does not wait for a change to another detail", async () => {
    const t = setup([], true);
    t.put("GitHub", "value", "1");
    t.put("Phone", "value", "2");
    await until(() => expect(t.sent).toHaveLength(2));
    await t.release();
    await t.idle();
  });

  it("says when a change waits for Google", async () => {
    const t = setup([QUEUED]);
    t.put("GitHub", "value", "1");
    await until(() => expect(t.list.message).toMatch(/^Not saved yet \(/));
    await t.idle();
    expect(t.row("GitHub").value).toBe("1");
    expect(t.list.message).toMatch(/^Not saved yet \(/);
    // Once it is written the line says so.
    t.written();
    expect(t.list.message).toBe("GitHub saved.");
  });
});

describe("what is refused under the row", () => {
  it.each([
    ["name", "", "Give this detail a name."],
    ["name", "  ", "Give this detail a name."],
    ["name", " GIT\u00a0 hub", ""],
    ["name", "github", TAKEN],
    ["name", " gitHUB ", TAKEN],
    ["name", "x".repeat(41), "Use 40 characters or fewer."],
    ["value", "x".repeat(501), "Use 500 characters or fewer."],
  ] as const)("%s %j", async (field, text, error) => {
    const t = setup();
    const r = t.put("Phone", field, text);
    expect(r.error).toBe(error);
    if (error === "") return t.idle();
    expect(r.errorField).toBe(field);
    expect(r[field]).toBe(text);
    expect(t.sent).toEqual([]);
    // Fixed: the error goes and the change is sent.
    t.list.type(r, field, "ok");
    t.list.commit(r, "enter");
    expect(r.error).toBe("");
    await t.idle();
    expect(t.sent).toHaveLength(1);
  });

  it("writes nothing of a row with an error in it, and everything once it is fixed", async () => {
    const t = setup();
    const r = t.row("Phone");
    t.list.type(r, "name", "");
    t.list.type(r, "value", "1");
    t.list.commit(r, "left");
    await t.idle();
    expect(t.sent).toEqual([]);
    t.list.type(r, "name", "Phone");
    t.list.commit(r, "left");
    await t.idle();
    expect(t.sent).toEqual([
      { type: "editDetail", name: "Phone", field: "value", text: "1" },
    ]);
  });

  it("lets a name change its case", async () => {
    const t = setup();
    t.put("GitHub", "name", "Github");
    await until(() => expect(t.list.message).toBe("Github saved."));
  });
});

describe("a change the sheet refuses", () => {
  it("a gone detail leaves the list with its own message", async () => {
    const t = setup([GONE]);
    t.sheet(START.filter((d) => d.name !== "GitHub"));
    t.put("GitHub", "value", "1");
    await t.idle();
    await until(() => expect(t.names()).toEqual(["Phone", "Email"]));
    expect(t.list.problem).toBe("“GitHub” is no longer in your sheet.");
    expect(t.list.message).toBe("");
  });

  it("keeps the typed text and gives the reason; leaving the field again retries", async () => {
    const t = setup([refused("Forbidden")]);
    const r = t.put("GitHub", "value", "1");
    await until(() =>
      expect(t.list.problem).toMatch(/^Could not save: Google refused/),
    );
    await t.idle();
    expect(r.value).toBe("1");
    t.list.commit(r, "left");
    await until(() => expect(t.list.message).toBe("GitHub saved."));
    expect(t.list.problem).toBe("");
  });

  it("does not replace what the user typed meanwhile", async () => {
    const t = setup([refused("Forbidden")], true);
    const r = t.put("GitHub", "value", "1");
    t.list.type(r, "value", "12");
    await t.release();
    await t.idle();
    expect(r.value).toBe("12");
  });
});

describe("a new detail", () => {
  it("is written once it has a name, then its value", async () => {
    const t = setup();
    const r = t.list.add();
    t.list.commit(r, "within");
    t.list.commit(r, "enter");
    expect(t.sent).toEqual([]);
    t.list.type(r, "name", " Fax ");
    t.list.commit(r, "within");
    t.list.type(r, "value", "1");
    t.list.commit(r, "left");
    await t.idle();
    expect(t.sent).toEqual([
      { type: "addDetail", name: "Fax", value: "" },
      { type: "editDetail", name: "Fax", field: "value", text: "1" },
    ]);
    expect(t.list.rows.at(-1)).toBe(r);
    expect(t.names()).toEqual(["Phone", "GitHub", "Email", "Fax"]);
  });

  it("disappears when it is left empty, and asks for a name when it has a value", () => {
    const t = setup();
    t.list.commit(t.list.add(), "left");
    expect(t.names()).toEqual(["Phone", "GitHub", "Email"]);
    const r = t.list.add();
    t.list.type(r, "value", "1");
    t.list.commit(r, "within");
    expect(r.error).toBe("");
    t.list.commit(r, "left");
    expect(r.error).toBe("Give this detail a name.");
    expect(t.list.rows).toContain(r);
    t.list.sync(t.snap());
    expect(t.list.rows.at(-1)).toBe(r);
  });

  it("is not added twice while it is empty", () => {
    const t = setup();
    expect(t.list.add()).toBe(t.list.add());
  });

  it("stays, with its text, when the sheet has the name already", async () => {
    const t = setup([refused("Duplicate", "“Fax” is already in the list.")]);
    const r = t.list.add();
    t.list.type(r, "name", "Fax");
    t.list.type(r, "value", "1");
    t.list.commit(r, "left");
    await t.idle();
    expect(r.error).toBe("“Fax” is already in the list.");
    expect([r.name, r.value]).toEqual(["Fax", "1"]);
    t.list.type(r, "name", "Fax 2");
    t.list.commit(r, "left");
    await t.idle();
    expect(t.sent[1]).toEqual({ type: "addDetail", name: "Fax 2", value: "1" });
  });

  it("removed before it was written needs no change", () => {
    const t = setup();
    t.list.remove(t.list.add());
    expect(t.list.rows).toHaveLength(3);
    expect(t.list.canUndo).toBe(false);
    expect(t.sent).toEqual([]);
  });
});

describe("Remove and Undo", () => {
  it("takes the row out at once and puts it back in its place", async () => {
    const t = setup([], true);
    const r = t.row("GitHub");
    t.list.remove(r);
    expect(t.names()).toEqual(["Phone", "Email"]);
    expect(t.list.message).toBe("GitHub removed.");
    t.list.sync(t.snap()); // the worker has not answered: the old list
    expect(t.names()).toEqual(["Phone", "Email"]);
    await t.release();
    expect(t.list.undo()).toBe(r);
    expect(t.names()).toEqual(["Phone", "GitHub", "Email"]);
    expect(t.list.canUndo).toBe(false);
    await t.release();
    await until(() => expect(t.list.message).toBe("GitHub restored."));
    await t.idle();
    expect(t.names()).toEqual(["Phone", "GitHub", "Email"]);
    expect(t.sent).toEqual([
      { type: "removeDetail", name: "GitHub", token: "t1" },
      { undo: "t1" },
    ]);
  });

  it("Undo before the answer waits for the removal", async () => {
    const t = setup([], true);
    t.list.remove(t.row("Phone"));
    t.list.undo();
    expect(t.names()).toEqual(["Phone", "GitHub", "Email"]);
    await until(() => expect(t.sent).toHaveLength(1));
    await t.release();
    await until(() => expect(t.sent).toHaveLength(2));
    await t.release();
    await t.idle();
    expect(t.names()).toEqual(["Phone", "GitHub", "Email"]);
  });

  it("keeps Undo until the next change", async () => {
    const t = setup();
    t.list.remove(t.row("GitHub"));
    await until(() => expect(t.sent).toHaveLength(1));
    t.list.add();
    expect(t.list.canUndo).toBe(true);
    t.put("Phone", "value", "1");
    expect(t.list.canUndo).toBe(false);
    await until(() => expect(t.list.message).toBe("Phone saved."));
  });

  it("a waiting removal says so and can be undone", async () => {
    const t = setup([QUEUED]);
    t.list.remove(t.row("GitHub"));
    await until(() =>
      expect(t.list.message).toMatch(/^GitHub removed\. Not saved yet \(/),
    );
    expect(t.list.canUndo).toBe(true);
  });

  it("a refused removal brings the row back with the reason", async () => {
    const t = setup([refused("Forbidden")]);
    t.list.remove(t.row("GitHub"));
    await until(() => expect(t.list.problem).toMatch(/^Could not save/));
    expect(t.names()).toEqual(["Phone", "GitHub", "Email"]);
    expect(t.list.canUndo).toBe(false);
    expect(t.list.message).toBe("");
  });

  it("a removal of a gone row only says it is gone", async () => {
    const t = setup([GONE]);
    t.sheet(START.filter((d) => d.name !== "GitHub"));
    t.list.remove(t.row("GitHub"));
    await until(() =>
      expect(t.list.problem).toBe("“GitHub” is no longer in your sheet."),
    );
    expect(t.names()).toEqual(["Phone", "Email"]);
    expect(t.list.canUndo).toBe(false);
  });

  it("a failed Undo takes the row out again and can be tried again, unless the name is taken", async () => {
    const t = setup([DONE, refused("Forbidden"), refused("Duplicate", TAKEN)]);
    t.list.remove(t.row("GitHub"));
    t.list.undo();
    await until(() => expect(t.list.canUndo).toBe(true));
    expect(t.names()).toEqual(["Phone", "Email"]);
    expect(t.list.problem).toMatch(/^Could not save/);
    t.list.undo();
    await until(() => expect(t.list.problem).toBe(TAKEN));
    expect(t.list.canUndo).toBe(false);
  });

  it("puts back the saved text, not what was typed", async () => {
    const t = setup();
    const r = t.row("GitHub");
    t.list.type(r, "value", "half typed");
    t.list.remove(r);
    t.list.undo();
    expect(r.value).toBe("gh");
    await t.idle();
  });

  it("removes under the name a rename before it ended with", async () => {
    const t = setup();
    const r = t.put("GitHub", "name", "Code");
    t.list.remove(r);
    await until(() => expect(t.sent).toHaveLength(2));
    expect(t.sent[1]).toMatchObject({ type: "removeDetail", name: "Code" });
    // The answer to the rename does not replace the newer message.
    await until(() => expect(r.busy).toBe(0));
    expect(t.list.message).toBe("Code removed.");
    expect(t.list.canUndo).toBe(true);
  });
});

describe("the list follows the sheet", () => {
  it("in its order, keeping rows and text that is being typed", () => {
    const t = setup();
    const r = t.row("GitHub");
    t.list.type(r, "value", "typing");
    t.sheet([
      { name: "GitHub", value: "theirs" },
      { name: "Fax", value: "1" },
      { name: "Phone", value: "008" },
    ]);
    t.list.sync(t.snap());
    expect(t.names()).toEqual(["GitHub", "Fax", "Phone"]);
    expect(t.row("GitHub")).toBe(r);
    expect(r.value).toBe("typing");
    expect(r.saved?.value).toBe("theirs");
    expect(t.row("Phone").value).toBe("008");
  });

  it("keeps a row whose text is being typed after it left the sheet, until it is sent", async () => {
    const t = setup([GONE]);
    const r = t.row("GitHub");
    t.list.type(r, "value", "typing");
    t.sheet([{ name: "Phone", value: "007" }]);
    t.list.sync(t.snap());
    expect(t.names()).toEqual(["Phone", "GitHub"]);
    t.list.commit(r, "left");
    await until(() => expect(t.names()).toEqual(["Phone"]));
  });

  it("ignores a snapshot older than the last answer", async () => {
    const t = setup();
    const old = t.snap();
    t.put("GitHub", "value", "1");
    await t.idle();
    t.list.sync(old);
    expect(t.row("GitHub").value).toBe("1");
  });

  it("starts over for another tracker", () => {
    const t = setup();
    t.list.type(t.row("GitHub"), "value", "typing");
    t.list.sync(
      t.snap({
        source: { name: "Other", id: "other" },
        loadedAt: 0,
        details: [{ name: "GitHub", value: "theirs" }],
      }),
    );
    expect(t.row("GitHub").value).toBe("theirs");
  });

  it("shows a value with a line break on one line and does not write it back", async () => {
    const t = setup();
    t.sheet([{ name: "Address", value: "Street 1\nTown" }]);
    t.list.sync(t.snap());
    const r = t.row("Address");
    expect(r.value).toBe("Street 1 Town");
    t.put("Address", "value", "Street 1 Town");
    await t.idle();
    expect(t.sent).toEqual([]);
  });
});

describe("a name that another change gives up", () => {
  it.each(["removed", "renamed"] as const)(
    "is taken only after the change that %s it was answered",
    async (how) => {
      const t = setup([], true);
      const old = t.put("GitHub", "value", "1");
      if (how === "removed") t.list.remove(old);
      else {
        t.list.type(old, "name", "Code");
        t.list.commit(old, "left");
      }
      const fresh = t.list.add();
      t.list.type(fresh, "name", "GitHub");
      t.list.commit(fresh, "left");
      // A change to another detail does not wait.
      t.put("Phone", "value", "1");
      await until(() => expect(t.sent).toHaveLength(2));
      expect(t.sent).toMatchObject([
        { name: "GitHub", text: "1" },
        { name: "Phone" },
      ]);
      await t.release();
      await until(() => expect(t.sent).toHaveLength(3));
      await t.release();
      await until(() => expect(t.sent).toHaveLength(4));
      expect(t.sent[3]).toEqual({
        type: "addDetail",
        name: "GitHub",
        value: "",
      });
      await t.release();
      await t.idle();
      expect(t.list.problem).toBe("");
      expect(t.row("GitHub")).toBe(fresh);
    },
  );
});

describe("the worker stops before it answers", () => {
  it("a change it had is reported as made, and Undo still works", async () => {
    // A removal and its Undo are sent once more, under the same token.
    const t = setup([
      "stopped",
      "stopped",
      "stopped",
      "stopped",
      DONE,
      "stopped",
      DONE,
    ]);
    t.put("GitHub", "name", "Code");
    await until(() => expect(t.list.message).toBe("Code saved."));
    await t.idle();
    t.put("Code", "value", "1");
    await until(() => expect(t.row("Code").saved?.value).toBe("1"));
    await t.idle();
    const r = t.list.add();
    t.list.type(r, "name", "Fax");
    t.list.commit(r, "left");
    await until(() => expect(t.list.message).toBe("Fax saved."));
    await t.idle();
    expect(t.names()).toEqual(["Phone", "Code", "Email", "Fax"]);
    t.list.remove(t.row("Code"));
    await until(() => expect(t.loads.count).toBe(4));
    await t.idle();
    expect(t.list.canUndo).toBe(true);
    t.list.undo();
    await until(() => expect(t.list.message).toBe("Code restored."));
    await t.idle();
    expect(t.names()).toEqual(["Phone", "Code", "Email", "Fax"]);
    expect(t.list.problem).toBe("");
  });

  it("a removal it had keeps its Undo when a repeat of the name shows up", async () => {
    const t = setup(["stopped"]);
    const repeat = { name: "GitHub", value: "second" };
    t.sheet([...START, repeat]);
    t.list.remove(t.row("GitHub"));
    await t.idle();
    await until(() => expect(t.names()).toContain("GitHub"));
    expect(t.list.problem).toBe("");
    expect(t.list.message).toBe("GitHub removed.");
    expect(t.list.canUndo).toBe(true);
    expect(t.row("GitHub").value).toBe("second");
  });

  it("a change it never had is refused, with the text kept", async () => {
    const t = setup(["stopped early", "stopped early", "stopped early"]);
    t.put("GitHub", "value", "1");
    await until(() => expect(t.list.problem).toMatch(/^Could not save/));
    await t.idle();
    expect(t.row("GitHub").value).toBe("1");
    t.list.remove(t.row("Phone"));
    await until(() => expect(t.names()).toContain("Phone"));
  });
});

describe("a waiting change that is never written", () => {
  const lost: [string, (t: ReturnType<typeof setup>) => void][] = [
    ["a value", (t) => void t.put("GitHub", "value", "1")],
    [
      "a new detail",
      (t) => {
        const r = t.list.add();
        t.list.type(r, "name", "Fax");
        t.list.commit(r, "left");
      },
    ],
    ["a removal", (t) => t.list.remove(t.row("GitHub"))],
  ];
  it.each(lost)(
    "%s: nothing is called saved, or offered to undo",
    async (_, act) => {
      for (const error of [
        undefined,
        { code: "Forbidden" as const, message: "" },
      ]) {
        const t = setup([QUEUED]);
        act(t);
        await until(() => expect(t.list.message).toMatch(/Not saved yet/));
        await t.idle();
        t.dropped(START, error);
        expect(t.names()).toEqual(["Phone", "GitHub", "Email"]);
        expect(t.list.message).toBe("");
        expect(t.list.canUndo).toBe(false);
        expect(t.list.problem !== "").toBe(error !== undefined);
      }
    },
  );

  it("a removal that was written keeps its Undo, also when the name was repeated", async () => {
    const t = setup([QUEUED]);
    t.sheet([...START, { name: "github", value: "second" }]);
    t.list.remove(t.row("GitHub"));
    await until(() => expect(t.list.message).toMatch(/Not saved yet/));
    await t.idle();
    t.written();
    expect(t.list.message).toBe("GitHub removed.");
    expect(t.list.canUndo).toBe(true);
  });
});

describe("failures that come later", () => {
  const f = (id: string, code: "Forbidden" | "RowNotFound"): FailedWrite => ({
    id,
    type: "detail",
    key: "GitHub",
    company: "GitHub",
    error: { code, message: "“GitHub” is no longer in your sheet." },
    at: 1,
  });

  it("are shown once and acknowledged; those of the board are left alone", () => {
    const t = setup();
    const failed = [
      f("1", "Forbidden"),
      { ...f("2", "Forbidden"), type: "setStatus" as const },
    ];
    t.list.sync(t.snap({ failed }));
    expect(t.list.problem).toMatch(/^Could not save GitHub: Google refused/);
    t.list.sync(t.snap({ failed }));
    expect(t.acked).toEqual([["1"]]);
    t.list.sync(t.snap({ failed: [f("3", "RowNotFound")] }));
    expect(t.list.problem).toBe("“GitHub” is no longer in your sheet.");
  });

  it("a refusal the section heard is acknowledged and shown once", async () => {
    const t = setup([
      { ...refused("Duplicate", TAKEN), id: "1" } as WriteOutcome,
    ]);
    const failed = [f("1", "Forbidden")];
    // The stored list has the failure before the answer arrives.
    t.put("Phone", "name", "Fax");
    t.list.sync(t.snap({ failed }));
    await t.idle();
    t.list.sync(t.snap({ failed }));
    expect(t.row("Fax").error).toBe(TAKEN);
    expect(t.list.problem).toBe("");
    expect(t.acked).toEqual([["1"]]);
  });

  it("a refusal that comes after the section closed is left for the next one", async () => {
    const t = setup(
      [{ ...refused("Forbidden"), id: "1" } as WriteOutcome],
      true,
    );
    const r = t.put("GitHub", "value", "1");
    t.list.type(t.row("Phone"), "value", "2");
    t.list.close();
    await until(() => expect(t.sent).toHaveLength(2)); // what was typed is still sent
    await t.release();
    await until(() => expect(r.busy).toBe(0));
    expect(t.acked).toEqual([]);
  });

  it("the same reason is given once, and nothing is said to be saved", async () => {
    const t = setup([QUEUED]);
    t.put("GitHub", "value", "1");
    await until(() => expect(t.list.message).not.toBe(""));
    await t.idle();
    t.list.sync(
      t.snap({
        pendingDetails: [],
        failed: [f("q", "Forbidden"), f("2", "Forbidden")],
      }),
    );
    expect(t.list.problem.match(/Could not save GitHub/g)).toHaveLength(1);
    expect(t.list.message).toBe("");
  });
});

describe("flush", () => {
  it("sends what was typed and drops what would be refused", async () => {
    const t = setup();
    t.list.type(t.row("GitHub"), "value", "1");
    t.list.type(t.row("Phone"), "name", "github");
    const r = t.list.add();
    t.list.type(r, "name", "Fax");
    t.list.flush();
    await t.idle();
    expect(t.sent).toEqual([
      { type: "editDetail", name: "GitHub", field: "value", text: "1" },
      { type: "addDetail", name: "Fax", value: "" },
    ]);
  });
});
