import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import {
  detail,
  START,
  done,
  error,
  failed,
  queued,
  setup,
  row,
  names,
  type,
  edit,
} from "@@/test/helpers/details-list";

describe("details list: the shown rows", () => {
  it("applies the waiting changes to the details", () => {
    const { list, push } = setup();
    push(START, {
      pendingDetails: [{ kind: "rename", name: "GitHub", to: "Git" }],
    });
    expect(names(list)).toEqual(["Phone", "Git", "Web"]);
  });

  it("keeps each row's object through a push, also one that renames it in case only", () => {
    const { list, push } = setup();
    const before = [...list.rows];
    push([detail("phone", "1"), detail("GitHub", "x"), detail("Web")]);
    expect(list.rows).toEqual(before);
    expect(row(list, 0)).toBe(before[0]);
    expect(row(list, 0).value).toBe("1");
  });

  it("never replaces touched text, and keeps a touched row that left the sheet", () => {
    const { list, push } = setup();
    type(list, 1, "value", "typed");
    push([detail("Phone", "1"), detail("GitHub", "sheet")]);
    expect(row(list, 1).value).toBe("typed");
    push([detail("Phone", "1")]);
    expect(names(list)).toEqual(["Phone", "GitHub"]);
    expect(row(list, 1).value).toBe("typed");
  });

  it("keeps the rows' order while one has focus, and takes the sheet's after", () => {
    const { list, push } = setup();
    list.focus(row(list, 0));
    push([detail("Web"), detail("New"), detail("Phone"), detail("GitHub")]);
    expect(names(list)).toEqual(["Phone", "GitHub", "Web", "New"]);
    // On to another row of the list, then out of it: nothing new needs to arrive.
    list.leave(row(list, 0));
    expect(names(list)).toEqual(["Phone", "GitHub", "Web", "New"]);
    list.leave(row(list, 0), true);
    expect(names(list)).toEqual(["Web", "New", "Phone", "GitHub"]);
  });
});

describe("details list: saving a field", () => {
  it("sends the cleaned text and says saved once done", async () => {
    const { list, sent, answer } = setup();
    edit(list, 1, "value", "  new  ");
    expect(sent()).toEqual([
      { kind: "setValue", name: "GitHub", value: "new" },
    ]);
    expect(row(list, 1).value).toBe("new");
    expect(list.status).toBe("");
    await answer(0);
    expect(list.status).toBe("GitHub saved.");
  });

  it("sends nothing for untouched or restored text, and clears the error", () => {
    const { list, sent } = setup();
    list.commit(row(list, 0));
    edit(list, 1, "name", "");
    expect(row(list, 1).nameError).toBe("Give this detail a name.");
    edit(list, 1, "name", "GitHub");
    expect(row(list, 1).nameError).toBeNull();
    edit(list, 1, "value", "gh");
    expect(sent()).toEqual([]);
  });

  it("sends nothing of a row with a wrong name, then rename and value once fixed", async () => {
    const { list, sent, answer } = setup();
    edit(list, 1, "name", " phone ");
    expect(row(list, 1).nameError).toBe("“Phone” is already in the list.");
    edit(list, 1, "value", "v");
    expect(sent()).toEqual([]);
    edit(list, 1, "name", "Git");
    await answer(0);
    expect(sent()).toEqual([
      { kind: "rename", name: "GitHub", to: "Git" },
      { kind: "setValue", name: "Git", value: "v" },
    ]);
  });

  it("keeps showing the name in flight when it is typed again", () => {
    const { list, sent } = setup();
    edit(list, 1, "name", "Git");
    edit(list, 1, "name", "Git ");
    expect(row(list, 1).name).toBe("Git");
    expect(sent()).toHaveLength(1);
  });

  it("allows a change of case only", () => {
    const { list, sent } = setup();
    edit(list, 1, "name", "Github");
    expect(sent()).toEqual([{ kind: "rename", name: "GitHub", to: "Github" }]);
  });

  it("edits the value beside a name longer than the limit", () => {
    const long = "n".repeat(50);
    const { list, sent } = setup([detail(long, "v".repeat(600))]);
    edit(list, 0, "value", "short");
    expect(sent()).toEqual([{ kind: "setValue", name: long, value: "short" }]);
  });

  it("refuses a value that is too long", () => {
    const { list, sent } = setup();
    edit(list, 0, "value", "v".repeat(501));
    expect(row(list, 0).valueError).toBe(
      "Use at most 500 characters for a value.",
    );
    expect(sent()).toEqual([]);
  });

  it.each([
    ["before", true],
    ["after", false],
  ])(
    "keeps the row when the push comes %s the answer to a rename",
    async (_, first) => {
      const { list, push, answer } = setup();
      const git = row(list, 1);
      edit(list, 1, "name", "Git");
      const renamed = [detail("Phone", "+48"), detail("Git", "gh")];
      if (first) push([...renamed, detail("Web")]);
      await answer(0);
      if (!first) push([...renamed, detail("Web")]);
      expect(row(list, 1)).toBe(git);
      expect(git.saved).toBe("Git");
      expect(names(list)).toEqual(["Phone", "Git", "Web"]);
    },
  );

  it("is not reverted by a push that predates the rename in flight", () => {
    const { list, push } = setup();
    edit(list, 1, "name", "Git");
    push([...START, detail("Other")]);
    expect(names(list)).toEqual(["Phone", "Git", "Web", "Other"]);
  });

  it("sends a value typed after a failed rename to the old name", async () => {
    const { list, sent, answer } = setup();
    edit(list, 1, "name", "Git");
    edit(list, 1, "value", "v");
    expect(sent()).toHaveLength(1);
    await answer(0, failed("Forbidden"));
    expect(sent()[1]).toEqual({
      kind: "setValue",
      name: "GitHub",
      value: "v",
    });
  });

  it("shows a duplicate from the worker under the row and keeps the text", async () => {
    const { list, push, answer } = setup();
    const git = row(list, 1);
    edit(list, 1, "name", "Git");
    await answer(0, failed("Duplicate", "“Git” is already in the list."));
    push([...START, detail("Git")]);
    expect(git.nameError).toBe("“Git” is already in the list.");
    expect(git.name).toBe("Git");
    expect(git.saved).toBe("GitHub");
    expect(list.alert).toBe("");
  });

  it("drops the typed text of a row that is gone and shows the list", async () => {
    const { list, push, answer } = setup();
    edit(list, 1, "value", "v");
    const gone = "“GitHub” is no longer in your sheet.";
    push([detail("Phone", "+48"), detail("Web")]);
    expect(names(list)).toContain("GitHub");
    await answer(0, failed("RowNotFound", gone));
    expect(list.alert).toBe(gone);
    expect(names(list)).toEqual(["Phone", "Web"]);
  });

  it.each([
    [failed("Forbidden"), /^Could not save: Google refused access/],
    [queued(), /^Not saved yet \(/],
  ])("reports %o", async (outcome, text) => {
    const { list, answer } = setup();
    edit(list, 1, "value", "v");
    await answer(0, outcome);
    expect(list.alert).toMatch(text);
    expect(row(list, 1).value).toBe("v");
    expect(list.status).toBe("");
  });

  it("keeps the text of a failed save, and sends it again on the next leave", async () => {
    const { list, push, sent, calls } = setup();
    edit(list, 1, "value", "v");
    must(calls[0]).reject(new Error("no worker"));
    await new Promise((r) => setTimeout(r));
    expect(list.alert).toBe("Something went wrong. Try again.");
    push([...START, detail("Other")]);
    expect(row(list, 1).value).toBe("v");
    list.commit(row(list, 1));
    expect(sent()).toHaveLength(2);
  });
});

describe("details list: a new row", () => {
  it("is sent once it has a valid name, with the value typed so far", async () => {
    const { list, sent, answer } = setup();
    const added = list.add();
    expect(list.add()).toBe(added);
    edit(list, 3, "value", " 42 ");
    edit(list, 3, "name", "phone");
    expect(added.nameError).toBe("“Phone” is already in the list.");
    expect(sent()).toEqual([]);
    edit(list, 3, "name", "Age");
    expect(sent()).toEqual([{ kind: "add", name: "Age", value: "42" }]);
    expect(added.saved).toBeNull();
    await answer(0);
    expect(added.saved).toBe("Age");
    expect(list.status).toBe("Age saved.");
  });

  it("reports a missing name on Enter or on leaving, not on a field blur", () => {
    const { list } = setup();
    const added = list.add();
    edit(list, 3, "value", "42");
    expect(added.nameError).toBeNull();
    list.leave(added);
    expect(added.nameError).toBe("Give this detail a name.");
    added.nameError = null;
    list.commit(added, true);
    expect(added.nameError).toBe("Give this detail a name.");
  });

  it("disappears when left empty", () => {
    const { list, sent } = setup();
    list.leave(list.add());
    expect(list.rows).toHaveLength(3);
    expect(sent()).toEqual([]);
  });

  it("is one row when the push shows it before the answer", async () => {
    const { list, push, sent, answer } = setup();
    const added = list.add();
    edit(list, 3, "name", "Age");
    push(START, {
      pendingDetails: [{ kind: "add", name: "Age", value: "" }],
    });
    edit(list, 3, "value", "7");
    await answer(0);
    expect(list.rows).toHaveLength(4);
    expect(row(list, 3)).toBe(added);
    expect(sent()[1]).toEqual({ kind: "setValue", name: "Age", value: "7" });
  });

  it("stays new when the add fails, and a value waiting behind it is not sent", async () => {
    const { list, sent, answer } = setup();
    const added = list.add();
    edit(list, 3, "name", "Age");
    edit(list, 3, "value", "7");
    await answer(0, failed("Forbidden"));
    expect(sent()).toHaveLength(1);
    expect(added).toMatchObject({ saved: null, name: "Age", value: "7" });
    list.commit(added);
    expect(sent()[1]).toEqual({ kind: "add", name: "Age", value: "7" });
  });

  it("is dropped by its bin without a write", () => {
    const { list, sent } = setup();
    const added = list.add();
    list.input(added, "name", "Age");
    list.remove(added);
    expect(list.rows).toHaveLength(3);
    expect(sent()).toEqual([]);
  });
});

/** What Undo asks for: the page's own copy goes along, the worker has the exact one. */
const restore = {
  kind: "restore",
  name: "GitHub",
  value: "gh",
  after: "Phone",
};
const without = [detail("Phone", "+48"), detail("Web")];
const remove = { kind: "remove", name: "GitHub" };

describe("details list: remove and Undo", () => {
  it("takes the row out at once and offers Undo through pushes", async () => {
    const { list, push, sent, answer } = setup();
    list.remove(row(list, 1));
    expect(names(list)).toEqual(["Phone", "Web"]);
    expect(list.status).toBe("GitHub removed.");
    push([...START, detail("Other")]);
    expect(names(list)).toEqual(["Phone", "Web", "Other"]);
    await answer(0, done());
    push(without);
    expect(list.canUndo).toBe(true);
    expect(sent()).toEqual([remove]);
  });

  it("asks for the removed row under the removal's id", async () => {
    const { list, push, sent, change, answer } = setup();
    const git = row(list, 1);
    list.remove(git);
    await answer(0, done());
    push(without);
    expect(list.undo()).toBe(git);
    expect(names(list)).toEqual(["Phone", "GitHub", "Web"]);
    expect(list.canUndo).toBe(false);
    expect(sent()[1]).toEqual(restore);
    expect(change(1).follows).toBe(change(0).id);
    await answer(1);
    expect(list.status).toBe("GitHub is back.");
  });

  it("waits for a removal in flight", async () => {
    const { list, push, sent, answer } = setup();
    list.remove(row(list, 1));
    list.undo();
    push(START, { pendingDetails: [{ kind: "remove", name: "GitHub" }] });
    expect(names(list)).toEqual(["Phone", "GitHub", "Web"]);
    expect(sent()).toEqual([remove]);
    await answer(0, done());
    expect(sent()[1]).toEqual(restore);
  });

  it("cancels a queued removal, then restores all the same", async () => {
    const { list, sent, answer } = setup();
    list.remove(row(list, 1));
    await answer(0, queued("q7"));
    expect(list.alert).toMatch(/^Not saved yet/);
    expect(list.status).toBe("");
    expect(list.canUndo).toBe(true);
    list.undo();
    expect(sent()[1]).toEqual({ "tracker.cancelPending": { id: "q7" } });
    await answer(1, "cancelled");
    expect(sent()[2]).toEqual(restore);
  });

  it("brings the row back with the reason when the removal fails", async () => {
    const { list, answer } = setup();
    const git = row(list, 1);
    list.remove(git);
    await answer(0, failed("Forbidden"));
    expect(row(list, 1)).toBe(git);
    expect(list.alert).toMatch(/^Could not save:/);
    expect(list.status).toBe("");
    expect(list.canUndo).toBe(false);
  });

  it("writes nothing when the removal had not started", async () => {
    const { list, sent, answer } = setup();
    edit(list, 0, "value", "1");
    list.remove(row(list, 1));
    list.undo();
    await answer(0);
    expect(sent()).toHaveLength(1);
    expect(names(list)).toEqual(["Phone", "GitHub", "Web"]);
  });

  it("ends the offer with the next change", () => {
    const { list } = setup();
    list.remove(row(list, 1));
    edit(list, 0, "value", "1");
    expect(list.canUndo).toBe(false);
    expect(list.status).toBe("");
    expect(list.undo()).toBeNull();
  });

  it("removes under the new name after a rename", async () => {
    const { list, sent, answer } = setup();
    edit(list, 1, "name", "Git");
    list.remove(row(list, 1));
    await answer(0);
    expect(sent()[1]).toEqual({ kind: "remove", name: "Git" });
  });
});

describe("details list: failures from the queue", () => {
  const record = (id: string, type = "detail" as const) => ({
    id,
    type,
    key: "",
    company: "GitHub",
    error: error("Forbidden"),
    at: 1,
  });

  it("shows each detail failure once and acknowledges only those", () => {
    const { list, push, sent } = setup();
    const other = { ...record("b"), type: "setStatus" as const };
    push(START, { failed: [record("a"), other] as never });
    expect(list.alert).toMatch(/^Could not save GitHub: Google refused/);
    push(START, { failed: [record("a")] });
    expect(sent()).toEqual([{ "tracker.ackFailed": { ids: ["a"] } }]);
  });
});

describe("details list: flush", () => {
  it("sends the edited field and everything waiting at once, under the new name", () => {
    const { list, sent, change } = setup();
    edit(list, 1, "name", "Git");
    edit(list, 1, "value", "v");
    type(list, 0, "value", "1");
    list.flush();
    const ids = [0, 1, 2].map((i) => change(i).id);
    expect(sent()).toEqual([
      { kind: "rename", name: "GitHub", to: "Git" },
      { kind: "setValue", name: "Git", value: "v" },
      { kind: "setValue", name: "Phone", value: "1" },
      { "tracker.unattend": { ids } },
    ]);
  });

  it("sends an Undo that still waits for its removal to be taken back, once", async () => {
    const { list, sent, change, answer } = setup();
    list.remove(row(list, 1));
    await answer(0, queued("q7"));
    list.undo();
    expect(sent()).toHaveLength(2);
    type(list, 0, "value", "1");
    list.flush();
    const calls = [
      { kind: "remove", name: "GitHub" },
      { "tracker.cancelPending": { id: "q7" } },
      restore,
      { kind: "setValue", name: "Phone", value: "1" },
      { "tracker.unattend": { ids: [change(2).id, change(3).id] } },
    ];
    expect(sent()).toEqual(calls);
    await answer(1, "notFound");
    expect(sent()).toEqual(calls);
  });

  it("drops a wrong name", () => {
    const { list, sent } = setup();
    type(list, 1, "name", "Phone");
    list.flush();
    expect(sent()).toEqual([]);
  });

  it("sends nothing once the page shows another tracker", async () => {
    let same = true;
    const { list, sent, answer } = setup(START, () => same);
    edit(list, 0, "value", "1");
    edit(list, 1, "value", "2");
    same = false;
    await answer(0);
    type(list, 2, "value", "3");
    list.flush();
    expect(sent()).toHaveLength(1);
  });
});
