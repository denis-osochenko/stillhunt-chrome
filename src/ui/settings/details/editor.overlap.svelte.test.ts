// @vitest-environment happy-dom
// Changes that overlap: with each other, with typing, and with arriving snapshots (my-details HLD §13.3).
import { describe, expect, it } from "vitest";
import {
  LIST,
  OFFLINE_TEXT,
  VIEW_ONLY_TEXT,
  deferred,
  detailsEditor,
  detailsSnap,
  done,
  exists,
  otherTracker,
  queued,
  settle,
  viewOnly,
} from "@@/test/helpers/details-editor";

const ALL = ["LinkedIn", "GitHub", "Website"];

describe("typing and saving at once", () => {
  it("sends one change for Enter followed by blur", async () => {
    const t = detailsEditor();
    const id = t.id("GitHub");
    t.ed.setName(id, "Code");
    await Promise.all([t.ed.commit(id, "name"), t.ed.commit(id, "name")]);
    await t.ed.commit(id, "name");
    expect(t.calls).toHaveLength(1);
  });

  it("sends one add for Enter followed by blur in a new row", async () => {
    const t = detailsEditor();
    const id = t.ed.add();
    t.ed.setName(id, "Blog");
    await Promise.all([t.ed.commit(id, "name"), t.ed.commit(id, "name")]);
    await t.ed.commit(id, "name");
    expect(t.calls).toEqual([{ kind: "add", name: "Blog", value: "" }]);
  });

  it("does not repeat a change whose answer is lost for the blur made meanwhile", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    const id = t.id("GitHub");
    t.ed.setName(id, "Code");
    const enter = t.ed.commit(id, "name");
    await settle();
    const blur = t.ed.commit(id, "name");
    answer.reject(new Error("closed"));
    await Promise.all([enter, blur]);
    expect(t.calls).toHaveLength(1);
  });

  it("addresses a value saved right after a rename to the new name", async () => {
    const t = detailsEditor();
    const rename = t.wait();
    const id = t.id("GitHub");
    void t.rename("GitHub", "GitHub profile");
    t.ed.setValue(id, "x");
    const value = t.ed.commit(id, "value");
    await settle();
    expect(t.calls).toHaveLength(1);
    rename.resolve(done());
    await value;
    expect(t.calls[1]).toEqual({
      kind: "setValue",
      name: "GitHub profile",
      value: "x",
    });
  });

  it("text typed while a change of the same field is unanswered survives any answer", async () => {
    for (const outcome of [done(), queued(), viewOnly()]) {
      const t = detailsEditor();
      const answer = t.wait();
      const id = t.id("GitHub");
      const p = t.setValue("GitHub", "abc");
      await settle();
      t.ed.setValue(id, "abcd");
      t.arrive(
        detailsSnap({
          loadedAt: 2,
          details: [{ name: "GitHub", value: "abc", row: 6 }],
        }),
      );
      answer.resolve(outcome);
      await p;
      expect(t.row(id).value).toBe("abcd");
      await t.ed.commit(id, "value");
      expect(t.calls[1]).toEqual({
        kind: "setValue",
        name: "GitHub",
        value: "abcd",
      });
    }
  });

  it("a field put back to its old text while its change is unanswered is saved again", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    const id = t.id("GitHub");
    void t.setValue("GitHub", "abc");
    await settle();
    t.ed.setValue(id, "alex");
    const back = t.ed.commit(id, "value");
    answer.resolve(done());
    await back;
    expect(t.calls[1]).toMatchObject({ value: "alex" });
    expect(t.row(id).saved?.value).toBe("alex");
  });

  it("a waiting commit sends the text that was left, not the text being typed", async () => {
    const t = detailsEditor();
    const first = t.wait();
    void t.setValue("Website", "w");
    const id = t.id("GitHub");
    const p = t.setValue("GitHub", "whole");
    await settle();
    t.ed.setValue(id, "");
    first.resolve(done());
    await p;
    expect(t.calls[1]).toMatchObject({ name: "GitHub", value: "whole" });
    expect(t.row(id).value).toBe("");
  });

  it("two waiting commits of one field send the last text once", async () => {
    const t = detailsEditor();
    const first = t.wait();
    void t.setValue("Website", "w");
    void t.setValue("GitHub", "one");
    const last = t.setValue("GitHub", "two");
    first.resolve(done());
    await last;
    expect(t.calls.slice(1)).toEqual([
      { kind: "setValue", name: "GitHub", value: "two" },
    ]);
  });

  it("a value typed while its new row is being added follows as setValue", async () => {
    const t = detailsEditor();
    const add = t.wait();
    const id = t.ed.add();
    t.ed.setName(id, "Blog");
    void t.ed.commit(id, "name");
    await settle();
    t.ed.setValue(id, "x");
    const value = t.ed.commit(id, "value");
    add.resolve(done());
    await value;
    expect(t.calls).toEqual([
      { kind: "add", name: "Blog", value: "" },
      { kind: "setValue", name: "Blog", value: "x" },
    ]);
  });

  it("a new row being added is not dropped when it is emptied and left", async () => {
    const t = detailsEditor();
    const add = t.wait();
    const id = t.ed.add();
    t.ed.setName(id, "Blog");
    void t.ed.commit(id, "name");
    await settle();
    t.ed.setName(id, "");
    const left = t.ed.commit(id, "name");
    t.ed.leaveRow(id);
    add.resolve(done());
    await left;
    expect(t.row(id)).toMatchObject({
      saved: { name: "Blog" },
      name: "",
      error: "Give this detail a name.",
    });
  });

  it("a refusal of a name typed over meanwhile does not mark the newer text", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    const p = t.rename("GitHub", "Blog");
    await settle();
    const id = t.id("GitHub");
    t.ed.setName(id, "Blog 2");
    answer.resolve(exists("Blog"));
    await p;
    expect(t.row(id)).toMatchObject({ name: "Blog 2", error: "" });
  });

  it("a failure is still shown after a change made meanwhile is saved", async () => {
    const t = detailsEditor();
    const first = t.wait();
    void t.setValue("GitHub", "a");
    const second = t.setValue("Website", "b");
    await settle();
    await second;
    first.resolve(viewOnly());
    await settle();
    expect(t.ed.alert).toBe(VIEW_ONLY_TEXT);
    expect(t.ed.status).toBe("Website saved.");
  });
});

describe("Remove and Undo among other changes", () => {
  it("removes a row under its new name when Remove follows an unsaved rename", async () => {
    const t = detailsEditor();
    const rename = t.wait();
    const id = t.id("GitHub");
    void t.rename("GitHub", "Code");
    const remove = t.ed.remove(id);
    expect(t.names()).toEqual(["LinkedIn", "Website"]);
    await settle();
    rename.resolve(done());
    await remove;
    expect(t.calls).toEqual([
      { kind: "rename", name: "GitHub", to: "Code" },
      { kind: "remove", name: "Code" },
    ]);
    expect(t.ed.status).toBe("Code removed.");
    await t.ed.undo();
    expect(t.calls[2]).toMatchObject({ kind: "restore", name: "Code" });
    expect(t.names()).toEqual(["LinkedIn", "Code", "Website"]);
  });

  it("an edit still waiting for its turn when Remove is clicked comes back with Undo", async () => {
    const t = detailsEditor();
    const first = t.wait();
    void t.setValue("Website", "w");
    const id = t.id("GitHub");
    void t.setValue("GitHub", "typed");
    const remove = t.ed.remove(id);
    await settle();
    first.resolve(done());
    await remove;
    expect(t.ed.undoable).toBe(true);
    await t.ed.undo();
    expect(t.calls.slice(1)).toMatchObject([
      { kind: "setValue", value: "typed" },
      { kind: "remove", name: "GitHub" },
      { kind: "restore", value: "typed" },
    ]);
    expect(t.row(id).value).toBe("typed");
  });

  it("a refused edit keeps its text through Remove and Undo", async () => {
    const t = detailsEditor();
    const id = t.id("Website");
    void t.rename("Website", "GitHub");
    await t.ed.remove(id);
    await t.ed.undo();
    expect(t.names()).toEqual(ALL);
    expect(t.row(id)).toMatchObject({
      name: "GitHub",
      error: "“GitHub” is already in the list.",
    });
  });

  it("Undo clicked before the removal is answered waits for the answer", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    void t.ed.remove(t.id("GitHub"));
    const undo = t.ed.undo();
    await settle();
    expect(t.log).toEqual(["remove"]);
    const deleted = { name: "GitHub", value: "v", row: 9, after: "LinkedIn" };
    answer.resolve(done(deleted));
    await undo;
    expect(t.calls[1]).toEqual({ kind: "restore", ...deleted });
    expect(t.names()).toEqual(ALL);
  });

  it("Undo clicked before a removal is answered queued cancels it", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    void t.ed.remove(t.id("GitHub"));
    const undo = t.ed.undo();
    await settle();
    answer.resolve(queued("q3"));
    await undo;
    expect(t.log).toEqual(["remove", "cancel q3", "restore"]);
  });

  it("Undo clicked before a removal fails sends nothing: the row is back", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    void t.ed.remove(t.id("GitHub"));
    const undo = t.ed.undo();
    await settle();
    answer.resolve(viewOnly());
    await undo;
    expect(t.log).toEqual(["remove"]);
    expect(t.names()).toEqual(ALL);
    expect(t.ed.alert).toBe(VIEW_ONLY_TEXT);
    expect(t.ed.undoable).toBe(false);
  });

  it("Undo clicked twice sends one restore", async () => {
    const t = detailsEditor();
    await t.ed.remove(t.id("GitHub"));
    await Promise.all([t.ed.undo(), t.ed.undo()]);
    expect(t.log).toEqual(["remove", "restore"]);
    expect(t.names()).toEqual(ALL);
  });

  it("a change asked for before Undo does not take the offer Undo is using", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    void t.ed.remove(t.id("GitHub"));
    void t.setValue("Website", "x");
    const undo = t.ed.undo();
    await settle();
    answer.resolve(done());
    await undo;
    expect(t.log).toEqual(["remove", "setValue", "restore"]);
    expect(t.names()).toEqual(ALL);
  });

  it("a failed Undo stays on offer after a change made meanwhile", async () => {
    const t = detailsEditor();
    await t.ed.remove(t.id("GitHub"));
    const restore = t.wait();
    void t.ed.undo();
    const later = t.setValue("Website", "x");
    await settle();
    await later;
    restore.resolve(viewOnly());
    await settle();
    expect([t.ed.alert, t.ed.undoable]).toEqual([VIEW_ONLY_TEXT, true]);
    await t.ed.undo();
    expect(t.names()).toEqual(ALL);
  });

  it("two rows removed in a row: both go, Undo is for the last", async () => {
    const t = detailsEditor();
    const first = t.wait();
    void t.ed.remove(t.id("LinkedIn"));
    const second = t.ed.remove(t.id("GitHub"));
    await settle();
    first.resolve(done());
    await second;
    expect(t.names()).toEqual(["Website"]);
    expect(t.ed.undoable).toBe(true);
    await t.ed.undo();
    expect(t.calls[2]).toMatchObject({ kind: "restore", name: "GitHub" });
    expect(t.names()).toEqual(["GitHub", "Website"]);
  });

  it("a removal that fails after the row above it left goes back between its neighbours", async () => {
    const t = detailsEditor();
    const second = t.wait();
    const third = t.wait();
    void t.ed.remove(t.id("GitHub"));
    const p = t.ed.remove(t.id("LinkedIn"));
    await settle();
    second.resolve(viewOnly());
    third.resolve(done());
    await p;
    expect(t.names()).toEqual(["GitHub", "Website"]);
  });

  it("Add and Remove of a row keep their order; another row does not wait for them", async () => {
    const t = detailsEditor();
    const add = t.wait();
    const id = t.ed.add();
    t.ed.setName(id, "Blog");
    void t.ed.commit(id, "name");
    void t.ed.remove(id);
    const last = t.setValue("GitHub", "x");
    await settle();
    expect(t.names()).toEqual(ALL);
    await last;
    add.resolve(done());
    await settle();
    expect(t.calls).toEqual([
      { kind: "add", name: "Blog", value: "" },
      { kind: "setValue", name: "GitHub", value: "x" },
      { kind: "remove", name: "Blog" },
    ]);
    expect(t.names()).toEqual(ALL);
    expect(t.ed.undoable).toBe(false);
  });

  it("removing a new row whose add fails sends no remove; Undo brings its text back", async () => {
    const t = detailsEditor();
    const add = t.wait();
    const id = t.ed.add();
    t.ed.setName(id, "Blog");
    t.ed.setValue(id, "x");
    void t.ed.commit(id, "name");
    const remove = t.ed.remove(id);
    await settle();
    add.resolve(viewOnly());
    await remove;
    expect(t.log).toEqual(["add"]);
    expect(t.names()).toEqual(ALL);
    await t.ed.undo();
    expect(t.log).toEqual(["add"]);
    expect(t.row(id)).toMatchObject({ saved: null, name: "Blog", value: "x" });
    expect(t.ed.undoable).toBe(false);
  });
});

describe("snapshots during a change", () => {
  const renamed = detailsSnap({
    loadedAt: 2,
    details: [{ name: "Code", value: "sheet", row: 6 }],
  });

  it("does not replace the rows for a snapshot that arrives while a change is unanswered, and syncs after the answer", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    const id = t.id("GitHub");
    const p = t.rename("GitHub", "Code");
    await settle();
    t.push(renamed);
    expect(t.names()).toEqual(ALL);
    answer.resolve(done());
    await p;
    expect(t.names()).toEqual(["Code"]);
    expect(t.row(id)).toMatchObject({ name: "Code", value: "sheet" });
    expect(t.ed.status).toBe("Code saved.");
  });

  it("a row whose removal still waits for its turn does not flip back", async () => {
    const t = detailsEditor();
    const first = t.wait();
    const second = t.wait();
    void t.setValue("Website", "x");
    const p = t.ed.remove(t.id("GitHub"));
    await settle();
    t.push(detailsSnap({ loadedAt: 2 }));
    first.resolve(done());
    await settle();
    expect(t.names()).toEqual(["LinkedIn", "Website"]);
    second.resolve(done());
    await p;
  });

  it("the load that cancelling brings does not replace the rows before the restore is answered", async () => {
    const t = detailsEditor();
    t.answer(queued(), queued());
    await t.rename("LinkedIn", "Profile");
    await t.ed.remove(t.id("GitHub"));
    const cancel = deferred<"cancelled">();
    t.cancel.mockReturnValueOnce(cancel.promise);
    const undo = t.ed.undo();
    await settle();
    t.push(detailsSnap({ loadedAt: 2, details: LIST }));
    expect(t.names()).toEqual(["Profile", "Website"]);
    cancel.resolve("cancelled");
    await undo;
    expect(t.calls[2]).toMatchObject({ kind: "restore", name: "GitHub" });
  });

  it("text typed in a renamed row survives a load older than the rename", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    const id = t.id("GitHub");
    const p = t.rename("GitHub", "Code");
    await settle();
    t.ed.setValue(id, "typed");
    t.push(detailsSnap({ loadedAt: 2 }));
    answer.resolve(done());
    await p;
    expect(t.row(id).value).toBe("typed");
    t.push({ ...renamed, loadedAt: 3 });
    expect(t.row(id)).toMatchObject({
      saved: { name: "Code", value: "sheet" },
      name: "Code",
      value: "typed",
    });
  });

  it("text typed in a row just added survives one load older than the add", async () => {
    const t = detailsEditor();
    const add = t.wait();
    const id = t.ed.add();
    t.ed.setName(id, "Blog");
    const p = t.ed.commit(id, "name");
    await settle();
    t.ed.setValue(id, "typed");
    t.push(detailsSnap({ loadedAt: 2 }));
    add.resolve(done());
    await p;
    expect(t.row(id)).toMatchObject({
      saved: { name: "Blog" },
      value: "typed",
    });
    // The next load is newer than the add: without the row, it is gone from the sheet.
    t.push(detailsSnap({ loadedAt: 3 }));
    expect(t.names()).toEqual(ALL);
  });
});

describe("another tracker during a change", () => {
  const untouched = (t: ReturnType<typeof detailsEditor>) => {
    expect(t.ed.rows.map((r) => r.saved)).toEqual([
      { name: "GitHub", value: "other" },
    ]);
    expect([t.ed.status, t.ed.alert, t.ed.undoable]).toEqual(["", "", false]);
  };

  it("a late answer touches neither the rows nor the lines nor Undo", async () => {
    for (const outcome of [done(), queued(), viewOnly(), exists("Code")]) {
      for (const kind of ["rename", "value", "remove"] as const) {
        const t = detailsEditor();
        const answer = t.wait();
        const id = t.id("GitHub");
        const p =
          kind === "rename"
            ? t.rename("GitHub", "Code")
            : kind === "value"
              ? t.setValue("GitHub", "x")
              : t.ed.remove(id);
        await settle();
        t.push(otherTracker());
        answer.resolve(outcome);
        await p;
        untouched(t);
      }
    }
  });

  it("nor does a late rejection, or an answer that comes before the section syncs", async () => {
    const t = detailsEditor();
    const lost = t.wait();
    const p = t.ed.remove(t.id("GitHub"));
    await settle();
    t.arrive(otherTracker());
    lost.reject(new Error("closed"));
    await p;
    untouched(t);
  });

  it("a queued answer of the old tracker does not hold the new one's rows", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    const p = t.setValue("GitHub", "x");
    await settle();
    t.push(otherTracker());
    answer.resolve(queued());
    await p;
    t.push({ ...otherTracker(), loadedAt: 5, pendingWrites: 1, details: [] });
    expect(t.names()).toEqual([]);
  });

  it("changes still waiting for their turn are not sent to it", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    void t.setValue("LinkedIn", "x");
    void t.rename("LinkedIn", "for the first tracker");
    const last = t.ed.remove(t.id("LinkedIn"));
    await settle();
    t.arrive(otherTracker());
    answer.resolve(done());
    await last;
    expect(t.calls).toHaveLength(1);
    untouched(t);
  });

  it("an Undo between cancel and restore stops", async () => {
    const t = detailsEditor();
    t.answer(queued());
    await t.ed.remove(t.id("GitHub"));
    const cancel = deferred<"cancelled">();
    t.cancel.mockReturnValueOnce(cancel.promise);
    const undo = t.ed.undo();
    await settle();
    t.arrive(otherTracker());
    cancel.resolve("cancelled");
    await undo;
    expect(t.log).toEqual(["remove"]);
    untouched(t);
  });

  it("a change of the new tracker is sent while the old one's answer is missing", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    void t.setValue("LinkedIn", "x");
    await settle();
    t.push(otherTracker());
    t.answer(queued());
    const p = t.setValue("GitHub", "new");
    await p;
    expect(t.calls[1]).toMatchObject({ name: "GitHub", value: "new" });
    answer.resolve(done());
    await settle();
    expect(t.ed.status).toBe(OFFLINE_TEXT);
  });
});

describe("a page closed while changes are unanswered loses none of them", () => {
  it("changes to different rows are sent at once, in the order they were made", async () => {
    const t = detailsEditor();
    const answers = [t.wait(), t.wait(), t.wait()];
    void t.setValue("LinkedIn", "one");
    void t.setValue("Website", "two");
    void t.ed.remove(t.id("GitHub"));
    await settle();
    expect(t.calls).toEqual([
      { kind: "setValue", name: "LinkedIn", value: "one" },
      { kind: "setValue", name: "Website", value: "two" },
      { kind: "remove", name: "GitHub" },
    ]);
    for (const a of answers) a.resolve(queued());
    await settle();
    expect(t.names()).toEqual(["LinkedIn", "Website"]);
    expect(t.ed.undoable).toBe(true);
  });

  it("a rename and an add of other names are sent at once too", async () => {
    const t = detailsEditor();
    t.wait();
    void t.rename("GitHub", "GH profile");
    const id = t.ed.add();
    t.ed.setName(id, "Blog");
    void t.ed.commit(id, "name");
    await settle();
    expect(t.calls.map((c) => c.kind)).toEqual(["rename", "add"]);
  });

  it("a name that a row still being saved is giving up waits for that row, then is sent", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    void t.rename("GitHub", "GitHub old");
    const id = t.ed.add();
    t.ed.setName(id, "GitHub");
    void t.ed.commit(id, "name");
    await settle();
    expect(t.calls).toHaveLength(1);
    expect(t.row(id).error).toBe("");
    answer.resolve(done());
    await settle();
    expect(t.calls[1]).toEqual({ kind: "add", name: "GitHub", value: "" });
    expect(t.row(id).error).toBe("");
  });

  it("the Undo of a waiting removal goes below the row above it under its new name", async () => {
    const t = detailsEditor();
    const rename = t.wait();
    const remove = t.wait();
    void t.rename("LinkedIn", "LI");
    void t.ed.remove(t.id("GitHub"));
    await settle();
    rename.resolve(queued("q1"));
    remove.resolve(queued("q2"));
    await settle();
    await t.ed.undo();
    expect(t.calls.at(-1)).toMatchObject({ kind: "restore", after: "LI" });
  });

  it("a reload that fails after the last change does not bring back a load made before it", async () => {
    const t = detailsEditor();
    const [first, second] = [t.wait(), t.wait()];
    void t.setValue("LinkedIn", "one");
    void t.setValue("Website", "two");
    await settle();
    const details = LIST.map((d) =>
      d.name === "LinkedIn" ? { ...d, value: "one" } : d,
    );
    t.push(detailsSnap({ loadedAt: 2, details }));
    first.resolve(done());
    await settle();
    t.push(detailsSnap({ loadedAt: 2, details, stale: true }));
    second.resolve(done());
    await settle();
    expect(t.at("Website").value).toBe("two");
    expect(t.at("Website").saved?.value).toBe("two");
  });
});
