// @vitest-environment happy-dom
/** The rows of the My details section (my-details HLD §7.2). */
import { flushSync } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { settingsSnap } from "@@/test/helpers/settings";
import { must } from "@@/test/helpers/must";
import { createDetailsList } from "./details-list.svelte";

const GITHUB = { name: "GitHub", value: "gh/ada" };
const EMAIL = { name: "Email", value: "a@b.c" };
const snap = (
  details: TrackerSnapshot["details"] = [GITHUB, EMAIL],
  over: Partial<TrackerSnapshot> = {},
) => settingsSnap({ details, ...over });

const done: WriteOutcome = { status: "done", result: null };
const failed = (code: string, message = code): WriteOutcome => ({
  status: "failed",
  error: { code: code as never, message },
});
const queued: WriteOutcome = {
  status: "queued",
  id: "q1",
  error: { code: "Offline", message: "offline" },
};

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

type Answer = WriteOutcome | Error;
function make(first = snap()) {
  let current = $state.raw(first);
  const calls: [string, unknown][] = [];
  const waiting: ((a: Answer) => void)[] = [];
  const rpc = vi.fn(
    (method: string, params: unknown) =>
      new Promise((resolve, reject) => {
        calls.push([method, params]);
        if (method === "tracker.ackFailed") return resolve(undefined);
        waiting.push((a) => (a instanceof Error ? reject(a) : resolve(a)));
      }),
  );
  let ids = 0;
  let list!: ReturnType<typeof createDetailsList>;
  stops.push(
    $effect.root(() => {
      list = createDetailsList({
        rpc: rpc as never,
        snapshot: () => current,
        newUndoId: () => `u${++ids}`,
      });
    }),
  );
  flushSync();
  const rows = () => must(list.rows);
  const row = (i: number) => must(rows()[i]);
  /** Lets the chain run up to its next wait. */
  const settle = () => new Promise((r) => setTimeout(r));
  return {
    list,
    calls,
    rows,
    row,
    settle,
    names: () => rows().map((r) => r.name),
    values: () => rows().map((r) => r.value),
    push(s: TrackerSnapshot) {
      current = s;
      flushSync();
    },
    /** Types into a field and leaves it. */
    type(i: number, field: "name" | "value", text: string) {
      const { id } = row(i);
      list.input(id, field, text);
      void list.commit(id, field);
    },
    async answer(a: Answer = done) {
      await settle();
      must(waiting.shift())(a);
      await settle();
    },
    changes: () =>
      calls
        .filter(([m]) => m === "tracker.changeDetails")
        .map(([, p]) => (p as { change: unknown }).change),
  };
}

describe("rows from the snapshot", () => {
  it("are in sheet order, the predefined names without a tab", () => {
    expect(make().names()).toEqual(["GitHub", "Email"]);
    expect(make(snap(null)).names()).toContain("Full name");
    expect(make(snap([])).rows()).toEqual([]);
  });

  it("are not known while the copy says nothing about the tab", () => {
    const t = make(snap(undefined, { details: undefined }));
    expect(t.list.rows).toBeUndefined();
    t.push(snap());
    expect(t.names()).toEqual(["GitHub", "Email"]);
  });

  it("follow a push, except the field the user is typing in", () => {
    const t = make();
    const id = t.row(0).id;
    t.list.input(id, "value", "typing");
    t.push(snap([EMAIL, { name: "GitHub", value: "new" }]));
    expect(t.names()).toEqual(["Email", "GitHub"]);
    expect(t.values()).toEqual(["a@b.c", "typing"]);
    expect(t.row(1).id).toBe(id);
    expect(t.row(1).saved?.value).toBe("new");
  });

  it("drop a row that left the sheet, unless it has unsaved text", () => {
    const t = make();
    t.list.input(t.row(0).id, "value", "typing");
    t.push(snap([]));
    expect(t.names()).toEqual(["GitHub"]);
  });

  it("keep the rows not written yet at the end", () => {
    const t = make();
    t.list.add();
    t.push(snap([GITHUB, EMAIL, { name: "Phone", value: "1" }]));
    expect(t.names()).toEqual(["GitHub", "Email", "Phone", ""]);
  });

  it("start again with another tracker", () => {
    const t = make();
    t.list.add();
    t.push(snap([EMAIL], { source: { name: "Other", id: "s2" } }));
    expect(t.names()).toEqual(["Email"]);
    expect(t.list.message).toBe("");
  });
});

describe("saving a field", () => {
  it("sends nothing for a field that was not changed", async () => {
    const t = make();
    await t.list.commit(t.row(0).id, "value");
    t.type(0, "value", " gh/ada ");
    await t.settle();
    expect(t.changes()).toEqual([]);
    expect(t.row(0).value).toBe("gh/ada");
  });

  it("sends the trimmed text once and says it was saved", async () => {
    const t = make();
    t.type(0, "value", "  new  ");
    void t.list.commit(t.row(0).id, "value");
    await t.answer();
    expect(t.changes()).toEqual([
      { kind: "set", name: "GitHub", field: "value", text: "new" },
    ]);
    expect(t.list.message).toBe("GitHub saved.");
    expect(t.row(0).saved?.value).toBe("new");
  });

  it("keeps the sent text while the save runs, whatever is pushed", async () => {
    const t = make();
    t.type(0, "value", "new");
    t.push(snap());
    expect(t.row(0).value).toBe("new");
    await t.answer();
    t.push(snap([{ name: "GitHub", value: "later" }]));
    expect(t.row(0).value).toBe("later");
  });

  it("runs saves one after another, each with the name the row has then", async () => {
    const t = make();
    t.type(0, "name", "Git");
    t.type(0, "value", "new");
    await t.settle();
    expect(t.changes()).toHaveLength(1);
    await t.answer();
    await t.answer();
    expect(t.changes()[1]).toEqual({
      kind: "set",
      name: "Git",
      field: "value",
      text: "new",
    });
  });

  it("keeps the row of a rename whichever name the push has", async () => {
    const t = make();
    const id = t.row(0).id;
    t.type(0, "name", "Git");
    t.push(snap());
    t.push(snap([{ ...GITHUB, name: "Git" }, EMAIL]));
    await t.answer();
    expect(t.names()).toEqual(["Git", "Email"]);
    expect(t.row(0).id).toBe(id);
  });

  it.each([
    ["", "Give this detail a name."],
    ["email", "“Email” is already in the list."],
    ["x".repeat(41), "Use up to 40 characters."],
  ])("refuses the name %j under the row", async (name, error) => {
    const t = make();
    t.type(0, "name", name);
    await t.settle();
    expect(t.row(0)).toMatchObject({ error, errorField: "name" });
    expect(t.row(0).name).toBe(name);
    expect(t.changes()).toEqual([]);
  });

  it("refuses a value over 500 characters", async () => {
    const t = make();
    t.type(0, "value", "x".repeat(501));
    await t.settle();
    expect(t.row(0)).toMatchObject({
      error: "Use up to 500 characters.",
      errorField: "value",
    });
    expect(t.changes()).toEqual([]);
  });

  it("keeps the value while the name is refused and sends it after the fix", async () => {
    const t = make();
    t.type(0, "name", "Email");
    t.type(0, "value", "new");
    await t.settle();
    expect(t.changes()).toEqual([]);
    t.type(0, "name", "Git");
    await t.answer();
    await t.answer();
    expect(t.changes()).toEqual([
      { kind: "set", name: "GitHub", field: "name", text: "Git" },
      { kind: "set", name: "Git", field: "value", text: "new" },
    ]);
    expect(t.row(0).error).toBe("");
  });

  it("says a queued change will be saved later", async () => {
    const t = make();
    t.type(0, "value", "new");
    await t.answer(queued);
    expect(t.list.message).toMatch(/^Not saved yet/);
    expect(t.row(0).saved?.value).toBe("new");
  });

  it.each([
    ["value", "Duplicate"],
    ["name", "Duplicate"],
    ["name", "SchemaInvalid"],
  ] as const)(
    "puts a refusal of the %s (%s) under the row",
    async (f, code) => {
      const t = make();
      t.type(0, f, "Taken");
      await t.answer(failed(code, "No good."));
      expect(t.row(0)).toMatchObject({ error: "No good.", [f]: "Taken" });
      expect(t.list.message).toBe("");
      t.push(snap());
      expect(t.row(0)[f]).toBe("Taken");
    },
  );

  it("stays bound to its own row when the pushed list has the taken name first", async () => {
    const t = make();
    const id = t.row(0).id;
    t.type(0, "name", "Code");
    const theirs = { name: "Code", value: "theirs" };
    t.push(snap([theirs, GITHUB, EMAIL]));
    await t.answer(failed("Duplicate", "Taken."));
    expect(t.rows().map((r) => [r.saved?.name, r.name])).toEqual([
      ["Code", "Code"],
      ["GitHub", "Code"],
      ["Email", "Email"],
    ]);
    expect(t.row(1).id).toBe(id);
  });

  it("keeps one row per detail through two renames on their way", async () => {
    const t = make();
    const id = t.row(0).id;
    t.type(0, "name", "Git");
    t.type(0, "name", "Code");
    t.push(snap([{ ...GITHUB, name: "Git" }, EMAIL]));
    expect(t.names()).toEqual(["Code", "Email"]);
    expect(t.row(0).id).toBe(id);
    await t.answer();
    await t.answer();
    expect(t.row(0)).toMatchObject({ id, saved: { name: "Code" } });
  });

  it("sorts itself out when a refusal is answered before the list is pushed", async () => {
    const t = make();
    const id = t.row(0).id;
    t.type(0, "name", "Code");
    const renamed = snap([{ ...GITHUB, name: "Code" }, EMAIL]);
    t.push(renamed);
    await t.answer(failed("Forbidden"));
    t.push(snap());
    expect(t.names()).toEqual(["Code", "Email"]);
    expect(t.row(0)).toMatchObject({ id, saved: GITHUB });
  });

  it("drops a row that is gone from the sheet and shows the current list", async () => {
    const t = make();
    t.type(0, "value", "new");
    t.push(snap([EMAIL]));
    await t.answer(failed("RowNotFound"));
    expect(t.names()).toEqual(["Email"]);
    expect(t.list.message).toBe("“GitHub” is no longer in your sheet.");
  });

  it.each([
    ["a failed write", failed("Forbidden"), /^Could not save: Google refused/],
    ["a call that throws", new Error("boom"), /Something went wrong/],
  ])("keeps the text after %s", async (_, answer, message) => {
    const t = make();
    t.type(0, "value", "new");
    await t.answer(answer);
    expect(t.list.message).toMatch(message);
    t.push(snap());
    expect(t.values()[0]).toBe("new");
    // Leaving the field again tries once more.
    void t.list.commit(t.row(0).id, "value");
    await t.settle();
    expect(t.changes()).toHaveLength(2);
  });
});

describe("a new row", () => {
  it("is written once it has a name, with the value typed so far", async () => {
    const t = make();
    const id = t.list.add();
    expect(t.row(2)).toMatchObject({ id, saved: null });
    t.type(2, "value", "+48");
    await t.settle();
    expect(t.changes()).toEqual([]);
    t.type(2, "name", " Phone ");
    await t.answer();
    expect(t.changes()).toEqual([{ kind: "add", name: "Phone", value: "+48" }]);
    expect(t.row(2).saved).toEqual({ name: "Phone", value: "+48" });
    expect(t.list.message).toBe("Phone saved.");
  });

  it("stays one row when the push comes before the answer", async () => {
    const t = make();
    const id = t.list.add();
    t.type(2, "name", "Phone");
    t.push(snap([GITHUB, EMAIL, { name: "Phone", value: "" }]));
    await t.answer();
    expect(t.names()).toEqual(["GitHub", "Email", "Phone"]);
    expect(t.row(2).id).toBe(id);
  });

  it("takes a value typed while the add runs", async () => {
    const t = make();
    t.list.add();
    t.type(2, "name", "Phone");
    t.type(2, "value", "+48");
    await t.answer();
    await t.answer();
    expect(t.changes()[1]).toEqual({
      kind: "set",
      name: "Phone",
      field: "value",
      text: "+48",
    });
  });

  it("keeps its text when the add fails, and sends it whole the next time", async () => {
    const t = make();
    t.list.add();
    t.type(2, "name", "Phone");
    t.type(2, "value", "+48");
    await t.answer(failed("Forbidden"));
    expect(t.changes()).toHaveLength(1);
    void t.list.commit(t.row(2).id, "value");
    await t.answer();
    expect(t.changes()[1]).toEqual({
      kind: "add",
      name: "Phone",
      value: "+48",
    });
  });

  it("is written when the row is left with a name no field has sent", async () => {
    const t = make();
    const id = t.list.add();
    t.list.input(id, "name", "Phone");
    t.list.leave(id);
    await t.answer();
    expect(t.changes()).toEqual([{ kind: "add", name: "Phone", value: "" }]);
  });

  it("disappears when left without a name and a value", () => {
    const t = make();
    const id = t.list.add();
    t.list.input(id, "name", "  ");
    void t.list.commit(id, "name");
    expect(t.row(2).error).toBe("");
    t.list.leave(id);
    expect(t.names()).toEqual(["GitHub", "Email"]);
  });

  it("asks for a name when left with only a value", () => {
    const t = make();
    const id = t.list.add();
    t.list.input(id, "value", "+48");
    void t.list.commit(id, "value");
    expect(t.row(2).error).toBe("");
    t.list.leave(id);
    expect(t.row(2)).toMatchObject({
      error: "Give this detail a name.",
      errorField: "name",
    });
  });

  it("is removed without a write", async () => {
    const t = make();
    await t.list.remove(t.list.add());
    expect(t.names()).toEqual(["GitHub", "Email"]);
    expect(t.calls).toEqual([]);
  });
});

describe("remove and Undo", () => {
  it("hides the row at once, then offers Undo", async () => {
    const t = make();
    void t.list.remove(t.row(0).id);
    expect(t.names()).toEqual(["Email"]);
    t.push(snap());
    expect(t.names()).toEqual(["Email"]);
    expect(t.list.undo).toBeNull();
    await t.answer();
    expect(t.changes()).toEqual([
      { kind: "remove", name: "GitHub", undoId: "u1" },
    ]);
    expect(t.list.message).toBe("GitHub removed.");
    expect(t.list.undo).toEqual({ name: "GitHub" });
  });

  it("says a queued removal will be saved later, with Undo", async () => {
    const t = make();
    void t.list.remove(t.row(0).id);
    await t.answer(queued);
    expect(t.list.message).toMatch(/^GitHub removed\. Not saved yet/);
    expect(t.list.undo).not.toBeNull();
  });

  it("brings the row back when the removal fails", async () => {
    const t = make();
    void t.list.remove(t.row(0).id);
    await t.answer(failed("Forbidden"));
    expect(t.names()).toEqual(["GitHub", "Email"]);
    expect(t.list.undo).toBeNull();
    expect(t.list.message).toMatch(/^Could not save/);
  });

  it("says a row that is already gone is gone", async () => {
    const t = make();
    void t.list.remove(t.row(0).id);
    t.push(snap([EMAIL]));
    await t.answer(failed("RowNotFound"));
    expect(t.names()).toEqual(["Email"]);
    expect(t.list.message).toBe("“GitHub” is no longer in your sheet.");
  });

  it("puts the row back in its place with Undo", async () => {
    const t = make();
    const id = t.row(0).id;
    void t.list.remove(id);
    await t.answer();
    t.push(snap([EMAIL]));
    const back = t.list.undoRemove();
    expect(t.list.undo).toBeNull();
    await t.answer();
    expect(await back).toBe(id);
    expect(t.calls[1]).toEqual(["tracker.undoDetail", { undoId: "u1" }]);
    expect(t.names()).toEqual(["GitHub", "Email"]);
    expect(t.values()[0]).toBe("gh/ada");
    expect(t.list.message).toBe("GitHub put back.");
  });

  it("does not double a row the push already shows again", async () => {
    const t = make();
    void t.list.remove(t.row(0).id);
    await t.answer();
    t.push(snap([EMAIL]));
    const back = t.list.undoRemove();
    t.push(snap());
    await t.answer();
    expect(t.names()).toEqual(["GitHub", "Email"]);
    expect(await back).toBe(t.row(0).id);
  });

  it("says why an Undo did not work", async () => {
    const t = make();
    void t.list.remove(t.row(0).id);
    await t.answer();
    const back = t.list.undoRemove();
    await t.answer(
      failed("Conflict", "This removal can't be undone any more."),
    );
    expect(await back).toBeNull();
    expect(t.list.message).toContain("can't be undone");
    expect(await t.list.undoRemove()).toBeNull();
  });

  it("offers no Undo when another change was sent while the removal ran", async () => {
    const t = make();
    void t.list.remove(t.row(0).id);
    t.type(0, "value", "new@b.c");
    await t.answer();
    expect(t.list.undo).toBeNull();
    await t.answer();
    expect(t.list.undo).toBeNull();
    expect(t.list.message).toBe("Email saved.");
  });

  it.each([
    ["a refused Undo", failed("Forbidden")],
    ["a call that throws", new Error("boom")],
  ])("offers Undo again after %s", async (_, answer) => {
    const t = make();
    const id = t.row(0).id;
    void t.list.remove(id);
    await t.answer();
    const first = t.list.undoRemove();
    await t.answer(answer);
    expect(await first).toBeNull();
    expect(t.list.undo).toEqual({ name: "GitHub" });
    const second = t.list.undoRemove();
    await t.answer();
    expect(await second).toBe(id);
    expect(t.calls.at(-1)).toEqual(["tracker.undoDetail", { undoId: "u1" }]);
    expect(t.names()).toEqual(["GitHub", "Email"]);
  });

  it("does not offer a failed Undo again once a change followed it", async () => {
    const t = make();
    void t.list.remove(t.row(0).id);
    await t.answer();
    void t.list.undoRemove();
    t.type(0, "value", "new@b.c");
    await t.answer(failed("Forbidden"));
    expect(t.list.undo).toBeNull();
  });

  it("offers no Undo for a removal answered after the tracker changed", async () => {
    const t = make();
    void t.list.remove(t.row(0).id);
    t.push(snap([EMAIL], { source: { name: "Other", id: "s2" } }));
    await t.answer();
    expect(t.list.undo).toBeNull();
  });

  it("takes Undo away with the next change", async () => {
    const t = make();
    void t.list.remove(t.row(0).id);
    await t.answer();
    t.type(0, "value", "x");
    expect(t.list.undo).toBeNull();
  });
});

describe("failed changes nobody waited for", () => {
  const entry = {
    id: "f1",
    type: "changeDetails" as const,
    key: "github",
    company: "GitHub",
    error: { code: "Forbidden" as const, message: "no" },
    at: 1,
  };

  it("are shown under the list and acknowledged once", async () => {
    const other = { ...entry, id: "f2", type: "setStatus" as const };
    const t = make(snap([GITHUB], { failed: [entry, other] }));
    expect(t.list.message).toMatch(
      /^A change to GitHub couldn't be saved: Google refused/,
    );
    t.push(snap([GITHUB], { failed: [entry], loadedAt: 2 }));
    await t.settle();
    expect(t.calls).toEqual([["tracker.ackFailed", { ids: ["f1"] }]]);
  });
});
