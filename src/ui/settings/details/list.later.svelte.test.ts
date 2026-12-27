/** Changes that end later than the page expects, or build on one that did. */
import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import {
  detail,
  START,
  error,
  failed,
  queued,
  setup,
  row,
  names,
  type,
  edit,
} from "@@/test/helpers/details-list";

const without = [detail("Phone", "+48"), detail("Web")];

// A lower row with a repeated name is ignored until the first one is renamed or removed.
describe("details list: a name that a lower, ignored row repeats", () => {
  const shownAfterRename = [
    detail("Phone", "+48"),
    detail("Code", "gh"),
    detail("github", "lower"),
    detail("Web"),
  ];

  it("follows its own rename when the push comes before the answer", async () => {
    const { list, push, answer, sent } = setup();
    const renamed = row(list, 1);
    edit(list, 1, "name", "Code");
    edit(list, 1, "value", "0048");
    push(shownAfterRename);
    expect(list.rows[1]).toBe(renamed);
    expect(names(list)).toEqual(["Phone", "Code", "github", "Web"]);
    await answer(0);
    expect(names(list)).toEqual(["Phone", "Code", "github", "Web"]);
    expect(list.rows.map((r) => r.saved)).toEqual(names(list));
    expect(sent()[1]).toEqual({
      kind: "setValue",
      name: "Code",
      value: "0048",
    });
    await answer(1);
    expect(row(list, 2).value).toBe("lower");
  });

  it("follows the first of two renames on their way", async () => {
    const { list, push, answer } = setup();
    const renamed = row(list, 1);
    edit(list, 1, "name", "Code");
    edit(list, 1, "name", "Repo");
    push(shownAfterRename);
    expect(list.rows[1]).toBe(renamed);
    expect(names(list)).toEqual(["Phone", "Repo", "github", "Web"]);
    await answer(0);
    push([
      detail("Phone", "+48"),
      detail("Repo", "gh"),
      detail("github", "lower"),
      detail("Web"),
    ]);
    await answer(1);
    expect(list.rows[1]).toBe(renamed);
    expect(list.rows.map((r) => r.saved)).toEqual([
      "Phone",
      "Repo",
      "github",
      "Web",
    ]);
  });

  it("keeps the typed text in the old row when the new name turns out to be taken", async () => {
    const { list, push, answer } = setup();
    const renamed = row(list, 1);
    edit(list, 1, "name", "Code");
    push([...START, detail("Code", "theirs")]);
    await answer(0, failed("Duplicate", "“Code” is already in the list."));
    expect(list.rows).toContain(renamed);
    expect(renamed.saved).toBe("GitHub");
    expect(renamed.name).toBe("Code");
    expect(renamed.nameError).toContain("already in the list");
    expect(list.rows.map((r) => r.saved)).toEqual([
      "Phone",
      "GitHub",
      "Web",
      "Code",
    ]);
    expect(renamed.stored).toBe("gh");
  });

  it("shows the lower row after a removal, also after another failed change", async () => {
    const { list, push, answer } = setup();
    list.remove(row(list, 1));
    const left = [
      detail("Phone", "+48"),
      detail("github", "low"),
      detail("Web"),
    ];
    push(left);
    await answer(0);
    expect(names(list)).toEqual(["Phone", "github", "Web"]);
    edit(list, 0, "value", "1");
    await answer(1, failed("RowNotFound", "gone"));
    expect(names(list)).toEqual(["Phone", "github", "Web"]);
  });
});

describe("details list: changes that build on an earlier one", () => {
  it("name the rename or add that gave the row its name, until that is saved", async () => {
    const { list, push, sent, change, answer } = setup();
    edit(list, 1, "name", "Git");
    await answer(0, queued());
    edit(list, 1, "value", "1");
    expect(sent()[1]).toEqual({ kind: "setValue", name: "Git", value: "1" });
    expect(change(1).follows).toBe(change(0).id);
    await answer(1);
    edit(list, 0, "value", "2");
    expect(change(2).follows).toBeUndefined();
    await answer(2);
    push([detail("Phone", "2"), detail("Git", "1"), detail("Web")]);
    edit(list, 1, "value", "3");
    expect(change(3).follows).toBeUndefined();
  });

  it("also when another page, or this one before a reload, sent it", () => {
    const { list, push, change } = setup();
    const id = "123e4567-e89b-42d3-a456-426614174000";
    push(START, {
      pendingDetails: [{ kind: "rename", name: "Web", to: "Site", id }],
    });
    list.remove(row(list, 2));
    expect(change(0)).toMatchObject({
      kind: "remove",
      name: "Site",
      follows: id,
    });
  });

  it("also when everything is sent at once", () => {
    const { list, change } = setup();
    const added = list.add();
    list.input(added, "name", "Age");
    list.commit(added);
    list.input(added, "value", "30");
    list.commit(added);
    list.input(added, "name", "Years");
    list.commit(added);
    list.remove(added);
    list.flush();
    expect([1, 2, 3].map((i) => change(i).follows)).toEqual([
      change(0).id,
      change(0).id,
      change(2).id,
    ]);
  });
});

describe("details list: a waiting change", () => {
  it("is told to be saved once it is", async () => {
    const { list, push, change, answer } = setup();
    edit(list, 0, "value", "1");
    const pendingDetails = [change(0)];
    push(START, { pendingDetails });
    await answer(0, queued());
    expect(list.alert).toMatch(/^Not saved yet/);
    push(START, { pendingDetails, pendingWrites: 1 });
    expect(list.alert).toMatch(/^Not saved yet/);
    push([detail("Phone", "1"), detail("GitHub", "gh"), detail("Web")]);
    expect(list.alert).toBe("");
    expect(list.status).toBe("Phone saved.");
  });

  it("is not told to be saved when it was refused", async () => {
    const { list, push, change, answer } = setup();
    edit(list, 0, "value", "1");
    const pendingDetails = [change(0)];
    push(START, { pendingDetails });
    await answer(0, queued());
    const f = {
      id: "f",
      type: "detail" as const,
      key: "",
      company: "Phone",
      error: error("Forbidden"),
      at: 1,
    };
    // Told, and it stays when what waited behind it is saved.
    push(START, { failed: [f], pendingDetails });
    push(START);
    expect(list.alert).toMatch(/^Could not save Phone:/);
    expect(list.status).toBe("");
  });

  it("a refused rename is not told to be saved because another row has the new name", async () => {
    const { list, push, change, answer } = setup();
    edit(list, 0, "name", "Mobile");
    push(START, { pendingDetails: [change(0)] });
    await answer(0, queued());
    const f = {
      id: "f",
      type: "detail" as const,
      key: "",
      company: "Phone",
      error: error("RowNotFound", "“Phone” is no longer in your sheet."),
      at: 1,
    };
    push([{ name: "Mobile", value: "999 precious" }], { failed: [f] });
    expect(list.status).toBe("");
    expect(list.alert).toBe(
      "Could not save Phone: “Phone” is no longer in your sheet.",
    );
  });

  it("a waiting removal keeps its Undo when it is done", async () => {
    const { list, push, change, answer } = setup();
    list.remove(row(list, 1));
    push(START, { pendingDetails: [change(0)] });
    await answer(0, queued());
    push(without);
    expect(list.status).toBe("GitHub removed.");
    expect(list.canUndo).toBe(true);
  });
});

describe("details list: the page shows something else", () => {
  it("saves what is typed, and lets the worker tell a refusal", async () => {
    const { list, sent, change, answer } = setup();
    type(list, 0, "value", "1");
    list.hide();
    const both = sent();
    expect(both[0]).toEqual({ kind: "setValue", name: "Phone", value: "1" });
    expect(both[1]).toEqual({ "tracker.unattend": { ids: [change(0).id] } });
    await answer(0);
    expect(list.status).toBe("Phone saved.");
  });

  it("tells it for changes that start later too, until the section is back", async () => {
    const { list, sent, change, answer } = setup();
    edit(list, 0, "value", "1");
    edit(list, 1, "value", "2");
    list.hide();
    await answer(0);
    expect(sent()[3]).toEqual({ "tracker.unattend": { ids: [change(2).id] } });
    list.show();
    await answer(2);
    edit(list, 2, "value", "3");
    expect(sent()).toHaveLength(5);
  });
});

describe("details list: the line is about the last change, and true", () => {
  async function waiting() {
    const t = setup();
    edit(t.list, 0, "value", "1");
    t.push(START, { pendingDetails: [t.change(0)] });
    await t.answer(0, queued());
    return t;
  }

  it.each([
    ["was discarded", START],
    ["found no row", START.slice(1)],
  ])("a waiting change that %s is not called saved", async (_, details) => {
    const { list, push } = await waiting();
    push(details);
    expect(list.alert).toBe("");
    expect(list.status).toBe("");
  });

  it("nor one that was refused while the page showed the board", async () => {
    const { list, push } = await waiting();
    list.hide();
    list.show();
    push(START);
    expect(list.status).toBe("");
  });

  it("the answer to an earlier save does not replace what stands beside Undo", async () => {
    const { list, answer } = setup();
    edit(list, 0, "value", "1");
    list.remove(row(list, 1));
    await answer(0);
    expect(list.status).toBe("GitHub removed.");
    expect(list.canUndo).toBe(true);
  });

  it("nor does the end of an Undo replace the next removal", async () => {
    const { list, answer } = setup();
    list.remove(row(list, 1));
    await answer(0);
    list.undo();
    list.remove(row(list, 1));
    await answer(1);
    expect(list.status).toBe("GitHub removed.");
  });

  it("an earlier change that waits is told until it is over, without a word on success", async () => {
    const { list, push, change, answer } = setup();
    edit(list, 0, "value", "1");
    list.remove(row(list, 1));
    push(START, { pendingDetails: [change(0)] });
    await answer(0, queued());
    expect(list.alert).toMatch(/^Not saved yet/);
    await answer(1);
    push([detail("Phone", "1"), detail("Web")]);
    expect(list.alert).toBe("");
    expect(list.status).toBe("GitHub removed.");
  });

  it("an earlier change that was refused is still told", async () => {
    const { list, answer } = setup();
    edit(list, 0, "value", "1");
    list.remove(row(list, 1));
    await answer(0, failed("Forbidden"));
    expect(list.alert).toMatch(/^Could not save:/);
    expect(list.status).toBe("GitHub removed.");
  });
});

describe("details list: the worker stops in the middle of a change", () => {
  it("a change that the next worker has already finished is saved", async () => {
    const { list, push, calls } = setup();
    edit(list, 0, "value", "1");
    push([detail("Phone", "1"), ...START.slice(1)]);
    must(calls[0]).reject(new Error("The message port closed"));
    await new Promise((r) => setTimeout(r));
    expect(list.alert).toBe("");
    expect(list.status).toBe("Phone saved.");
  });

  it("a removal that waits in the queue keeps its Undo", async () => {
    const { list, push, calls, change } = setup();
    list.remove(row(list, 1));
    push(START, { pendingDetails: [change(0)] });
    must(calls[0]).reject(new Error("The message port closed"));
    await new Promise((r) => setTimeout(r));
    expect(list.alert).toMatch(/^Not saved yet/);
    expect(names(list)).toEqual(["Phone", "Web"]);
    expect(list.canUndo).toBe(true);
    push(without);
    expect(list.status).toBe("GitHub removed.");
    list.undo();
    expect(change(1)).toMatchObject({ kind: "restore", follows: change(0).id });
  });
});
