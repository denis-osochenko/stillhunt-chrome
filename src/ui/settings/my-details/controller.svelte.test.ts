// @vitest-environment happy-dom
import { flushSync } from "svelte";
import { afterEach, describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail } from "@/tracker/details";
import {
  DETAILS,
  detailsSnap,
  fakeWorker,
  offline,
  refusal,
} from "@@/test/helpers/my-details";
import { must } from "@@/test/helpers/must";
import {
  createDetailsController,
  type FocusTarget,
  type Leave,
} from "./controller.svelte";
import type { Field } from "./detail-rows";

let stop = () => {};
afterEach(() => stop());

const WAITS =
  "Not saved yet (Can't reach Google right now. Check your connection and try again.). It will be saved when the tracker is reachable again.";

function make(details: readonly Detail[] = DETAILS) {
  let current = $state.raw(detailsSnap(details));
  const worker = fakeWorker(details);
  const focus: Array<FocusTarget & { ifOnUndo?: boolean }> = [];
  let ctl!: ReturnType<typeof createDetailsController>;
  stop = $effect.root(() => {
    ctl = createDetailsController({
      rpc: worker.rpc as never,
      snapshot: () => current,
      focus: (to, ifOnUndo) =>
        focus.push({ ...to, ...(ifOnUndo ? { ifOnUndo } : {}) }),
    });
  });
  flushSync();
  const row = (name: string) => must(ctl.rows.find((r) => r.name === name));
  return {
    ctl,
    worker,
    focus,
    row,
    list: () => ctl.rows.map((r) => [r.name, r.value]),
    push: (s: TrackerSnapshot) => {
      current = s;
      flushSync();
    },
    /** Types into a field and leaves it. */
    edit(id: number, field: Field, text: string, how: Leave = "field") {
      ctl.type(id, field, text);
      ctl.leave(id, field, how);
    },
    /** A new row; returns its id. */
    add(): number {
      ctl.add();
      return must(ctl.rows.at(-1)).id;
    },
  };
}
/** Lets every running send finish. */
const settled = () => new Promise((r) => setTimeout(r));

describe("saving a field", () => {
  it("saves a changed value on leave and says so", async () => {
    const t = make();
    t.edit(t.row("GitHub").id, "value", "  gh/ann ");
    await settled();
    expect(t.worker.changes).toEqual([
      { kind: "set", name: "GitHub", field: "value", text: "gh/ann" },
    ]);
    expect(t.ctl.status).toBe("GitHub saved.");
    expect(t.row("GitHub")).toMatchObject({
      value: "gh/ann",
      saved: { name: "GitHub", value: "gh/ann" },
    });
  });

  it("saves a rename and tells the new name", async () => {
    const t = make();
    t.edit(t.row("GitHub").id, "name", "Git");
    await settled();
    expect(t.worker.changes).toEqual([
      { kind: "set", name: "GitHub", field: "name", text: "Git" },
    ]);
    expect(t.ctl.status).toBe("Git saved.");
  });

  it("sends nothing for unchanged text, and shows it trimmed", async () => {
    const t = make();
    const { id } = t.row("Email");
    t.edit(id, "name", " Email ");
    t.edit(id, "value", " ann@example.test");
    await settled();
    expect(t.worker.changes).toEqual([]);
    expect(t.list()[1]).toEqual(["Email", "ann@example.test"]);
  });

  it("a name from the sheet that is over the limit is no error while unchanged, and its value saves", async () => {
    const long = "N".repeat(45);
    const t = make([{ name: long, value: "a" }]);
    const { id } = t.row(long);
    t.ctl.leave(id, "name", "field");
    expect(t.row(long)).toMatchObject({ error: "", wrong: null });
    t.edit(id, "value", "b", "row");
    await settled();
    expect(t.worker.changes).toEqual([
      { kind: "set", name: long, field: "value", text: "b" },
    ]);
    expect(t.ctl.status).toBe(`${long} saved.`);
  });

  it("a refused edit of an over-long name can be typed back, which frees the waiting value", async () => {
    const long = "N".repeat(45);
    const t = make([{ name: long, value: "a" }]);
    const { id } = t.row(long);
    t.edit(id, "name", `${long}N`);
    t.edit(id, "value", "b");
    expect(t.ctl.rows[0]).toMatchObject({
      error: "A name can have up to 40 characters.",
      wrong: "name",
    });
    t.edit(id, "name", long);
    await settled();
    expect(t.row(long)).toMatchObject({ error: "", wrong: null });
    expect(t.worker.changes).toEqual([
      { kind: "set", name: long, field: "value", text: "b" },
    ]);
  });

  it("Enter and the blur after it send once", async () => {
    const t = make();
    const { id } = t.row("GitHub");
    t.edit(id, "value", "x", "enter");
    t.ctl.leave(id, "value", "row");
    await settled();
    t.ctl.leave(id, "value", "row");
    await settled();
    expect(t.worker.changes).toHaveLength(1);
  });

  it("a rename and then a value go to the right row, one after the other", async () => {
    const t = make();
    const open = t.worker.hold();
    const { id } = t.row("GitHub");
    t.edit(id, "name", "Git");
    t.edit(id, "value", "v");
    await settled();
    expect(t.worker.changes).toHaveLength(1);
    open();
    await settled();
    expect(t.worker.changes[1]).toEqual({
      kind: "set",
      name: "Git",
      field: "value",
      text: "v",
    });
  });

  it("text typed back while the first save runs is saved too", async () => {
    const t = make();
    const open = t.worker.hold();
    const { id } = t.row("Email");
    t.edit(id, "value", "b");
    await settled();
    t.edit(id, "value", "ann@example.test");
    open();
    await settled();
    expect(t.worker.changes.map((c) => "text" in c && c.text)).toEqual([
      "b",
      "ann@example.test",
    ]);
  });
});

describe("errors under a row", () => {
  it.each([
    ["", "Give this detail a name."],
    ["x".repeat(41), "A name can have up to 40 characters."],
    [" email ", "“email” is already in the list."],
  ])("name %j", async (text, error) => {
    const t = make();
    const { id } = t.row("GitHub");
    t.edit(id, "name", text);
    await settled();
    expect(t.worker.changes).toEqual([]);
    expect(t.ctl.rows[2]).toMatchObject({ error, wrong: "name" });
    // It stays while typing, until the next attempt.
    t.ctl.type(id, "name", "Git");
    expect(t.ctl.rows[2]).toMatchObject({ error });
    t.ctl.leave(id, "name", "field");
    expect(t.ctl.rows[2]).toMatchObject({ error: "", wrong: null });
    await settled();
    expect(t.ctl.status).toBe("Git saved.");
  });

  it("a value that is too long", async () => {
    const t = make();
    t.edit(t.row("GitHub").id, "value", "x".repeat(501));
    await settled();
    expect(t.worker.changes).toEqual([]);
    expect(t.row("GitHub")).toMatchObject({
      error: "A value can have up to 500 characters.",
      wrong: "value",
      value: "x".repeat(501),
    });
  });

  it("a value waits for a name with an error, and goes after it", async () => {
    const t = make();
    const { id } = t.row("GitHub");
    t.edit(id, "name", "Email");
    t.edit(id, "value", "v");
    await settled();
    expect(t.worker.changes).toEqual([]);
    t.edit(id, "name", "Git");
    await settled();
    expect(t.worker.changes).toEqual([
      { kind: "set", name: "GitHub", field: "name", text: "Git" },
      { kind: "set", name: "Git", field: "value", text: "v" },
    ]);
  });

  it.each(["Duplicate", "SchemaInvalid"])(
    "%s from the sheet shows under the row, and the text stays",
    async (code) => {
      const t = make();
      t.worker.answers.push(refusal(code, "Its message."));
      t.edit(t.row("GitHub").id, "name", "Site");
      await settled();
      expect(t.row("Site")).toMatchObject({
        error: "Its message.",
        wrong: "name",
        saved: { name: "GitHub" },
      });
      expect(t.ctl.status).toBe("");
    },
  );
});

describe("a change that was not written", () => {
  it("a queued one counts as saved here and says that it waits", async () => {
    const t = make();
    t.worker.answers.push(offline());
    t.edit(t.row("GitHub").id, "value", "v");
    await settled();
    expect(t.ctl.status).toBe(WAITS);
    expect(t.row("GitHub").saved).toEqual({ name: "GitHub", value: "v" });
  });

  it("a refused one says why, keeps the text and is sent again on the next leave", async () => {
    const t = make();
    t.worker.answers.push(refusal("ReadOnly", "View only."));
    const { id } = t.row("GitHub");
    t.edit(id, "value", "v");
    await settled();
    expect(t.ctl.status).toBe("Could not save: View only.");
    expect(t.row("GitHub")).toMatchObject({ value: "v", saved: { value: "" } });
    t.ctl.leave(id, "value", "row");
    await settled();
    expect(t.worker.changes).toHaveLength(2);
    expect(t.ctl.status).toBe("GitHub saved.");
  });

  it("a call that never reached the worker is told too", async () => {
    const t = make();
    t.worker.answers.push(new Error("port closed"));
    t.edit(t.row("GitHub").id, "value", "v");
    await settled();
    expect(t.ctl.status).toBe("Something went wrong. Try again.");
  });

  it("RowNotFound: its message as it is, and the list that came meanwhile", async () => {
    const t = make();
    t.worker.answers.push(
      refusal("RowNotFound", "“GitHub” is no longer in your sheet."),
    );
    const open = t.worker.hold();
    t.edit(t.row("GitHub").id, "value", "v");
    await settled();
    t.push(detailsSnap(DETAILS.slice(0, 2)));
    expect(t.list()).toHaveLength(3);
    open();
    await settled();
    expect(t.ctl.status).toBe("“GitHub” is no longer in your sheet.");
    expect(t.list().map(([n]) => n)).toEqual(["Full name", "Email"]);
  });
});

describe("a new row", () => {
  it("Add puts the cursor in Name, and in the empty row that is already there", () => {
    const t = make();
    const id = t.add();
    t.ctl.add();
    expect(t.ctl.rows).toHaveLength(4);
    expect(t.focus).toEqual([
      { at: "name", id },
      { at: "name", id },
    ]);
  });

  it("is added when it gets a name, then its value is a change of its own", async () => {
    const t = make();
    const id = t.add();
    t.edit(id, "name", "Site");
    t.edit(id, "value", "ann.test", "row");
    await settled();
    expect(t.worker.changes).toEqual([
      { kind: "add", name: "Site", value: "" },
      { kind: "set", name: "Site", field: "value", text: "ann.test" },
    ]);
    expect(t.row("Site").id).toBe(id);
    expect(t.ctl.status).toBe("Site saved.");
  });

  it("takes along a value typed first", async () => {
    const t = make();
    const id = t.add();
    t.edit(id, "value", "ann.test", "row");
    expect(t.ctl.rows.at(-1)).toMatchObject({
      error: "Give this detail a name.",
      wrong: "name",
    });
    t.edit(id, "name", "Site");
    await settled();
    expect(t.worker.changes).toEqual([
      { kind: "add", name: "Site", value: "ann.test" },
    ]);
  });

  it("is not added with a value that is too long", async () => {
    const t = make();
    const id = t.add();
    t.ctl.type(id, "value", "x".repeat(501));
    t.edit(id, "name", "Site");
    await settled();
    expect(t.worker.changes).toEqual([]);
    expect(t.ctl.rows.at(-1)).toMatchObject({ wrong: "value" });
  });

  it("a refused add leaves the waiting value unsent, and a new name takes it along", async () => {
    const t = make();
    t.worker.answers.push(
      refusal("Duplicate", "“Site” is already in the list."),
    );
    const id = t.add();
    t.edit(id, "name", "Site");
    t.edit(id, "value", "v");
    await settled();
    expect(t.worker.changes).toHaveLength(1);
    expect(t.ctl.rows.at(-1)).toMatchObject({
      id,
      wrong: "name",
      value: "v",
      saved: null,
    });
    t.edit(id, "name", "My site");
    await settled();
    expect(t.worker.changes[1]).toEqual({
      kind: "add",
      name: "My site",
      value: "v",
    });
  });

  it("disappears when it is left empty, not when the focus stays in it", () => {
    const t = make();
    const id = t.add();
    t.ctl.enter(id);
    t.ctl.leave(id, null, "field");
    expect(t.ctl.rows).toHaveLength(4);
    t.ctl.leave(id, "value", "row");
    expect(t.ctl.rows).toHaveLength(3);
  });

  it("its bin drops it without a send and moves the focus to Add", async () => {
    const t = make();
    const id = t.add();
    t.ctl.type(id, "value", "x");
    t.ctl.remove(id);
    await settled();
    expect(t.worker.changes).toEqual([]);
    expect(t.ctl.rows).toHaveLength(3);
    expect(t.ctl.canUndo).toBe(false);
    expect(t.focus.at(-1)).toEqual({ at: "add" });
  });
});

describe("the window loses the focus", () => {
  it("saves changed text", async () => {
    const t = make();
    t.edit(t.row("GitHub").id, "value", "v", "window");
    await settled();
    expect(t.worker.changes).toHaveLength(1);
  });

  it("keeps a new row, and does not ask for its name", () => {
    const t = make();
    const id = t.add();
    t.ctl.leave(id, "name", "window");
    t.edit(id, "value", "v", "window");
    expect(t.ctl.rows.at(-1)).toMatchObject({ id, error: "", value: "v" });
    t.ctl.leave(id, "value", "row");
    expect(t.ctl.rows.at(-1)).toMatchObject({
      error: "Give this detail a name.",
    });
  });
});

describe("a click that leaves a field", () => {
  it("an error shows only when the pointer is up", () => {
    const t = make();
    t.ctl.pointer(true);
    t.edit(t.row("GitHub").id, "name", "");
    expect(t.ctl.rows[2]).toMatchObject({ error: "" });
    t.ctl.pointer(false);
    expect(t.ctl.rows[2]).toMatchObject({ error: "Give this detail a name." });
  });

  it("an empty new row goes only when the pointer is up", () => {
    const t = make();
    const id = t.add();
    t.ctl.pointer(true);
    t.ctl.leave(id, "name", "row");
    expect(t.ctl.rows).toHaveLength(4);
    t.ctl.pointer(false);
    expect(t.ctl.rows).toHaveLength(3);
  });

  it("the row stays when the click was Add, which goes back to it", () => {
    const t = make();
    const id = t.add();
    t.ctl.pointer(true);
    t.ctl.leave(id, "name", "row");
    t.ctl.add();
    t.ctl.enter(id);
    t.ctl.pointer(false);
    expect(t.ctl.rows.at(-1)?.id).toBe(id);
  });
});

describe("Remove", () => {
  it("takes the row out at once, with Undo in focus, before the sheet answers", async () => {
    const t = make();
    const open = t.worker.hold();
    t.ctl.remove(t.row("Email").id);
    expect(t.list().map(([n]) => n)).toEqual(["Full name", "GitHub"]);
    expect(t.ctl.status).toBe("Email removed.");
    expect(t.ctl.canUndo).toBe(true);
    expect(t.focus).toEqual([{ at: "undo" }]);
    open();
    await settled();
    expect(t.worker.changes).toEqual([{ kind: "remove", name: "Email" }]);
    expect(t.ctl.status).toBe("Email removed.");
  });

  it("an earlier save that ends later neither brings the row back nor takes the message", async () => {
    const t = make();
    const open = t.worker.hold();
    t.edit(t.row("GitHub").id, "value", "v");
    await settled();
    t.ctl.remove(t.row("Email").id);
    open();
    await settled();
    expect(t.list().map(([n]) => n)).toEqual(["Full name", "GitHub"]);
    expect(t.ctl.status).toBe("Email removed.");
  });

  it("after a rename that still runs, goes to the new name", async () => {
    const t = make();
    const open = t.worker.hold();
    const { id } = t.row("GitHub");
    t.edit(id, "name", "Git");
    t.ctl.remove(id);
    expect(t.ctl.status).toBe("Git removed.");
    open();
    await settled();
    expect(t.worker.changes[1]).toEqual({ kind: "remove", name: "Git" });
  });

  it("of a new row whose add runs waits for it; a refused add ends it", async () => {
    const t = make();
    t.worker.answers.push(refusal("ReadOnly", "View only."));
    const id = t.add();
    t.edit(id, "name", "Site");
    t.ctl.remove(id);
    await settled();
    expect(t.worker.changes).toHaveLength(1);
    expect(t.ctl.canUndo).toBe(false);
    expect(t.ctl.status).toBe("Could not save: View only.");
    expect(t.list()).toHaveLength(3);
  });

  it("a refused removal brings the row back with its typed text", async () => {
    const t = make();
    t.worker.answers.push(refusal("ReadOnly", "View only."));
    const { id } = t.row("Email");
    t.edit(id, "name", "GitHub");
    t.ctl.remove(id);
    await settled();
    expect(t.ctl.status).toBe("Could not save: View only.");
    expect(t.ctl.canUndo).toBe(false);
    expect(t.ctl.rows[1]).toMatchObject({
      id,
      name: "GitHub",
      saved: { name: "Email" },
      error: "“GitHub” is already in the list.",
    });
    expect(t.focus.at(-1)).toEqual({ at: "name", id, ifOnUndo: true });
  });

  it("of a detail that is gone says so and offers no Undo", async () => {
    const t = make();
    t.worker.answers.push(
      refusal("RowNotFound", "“Email” is no longer in your sheet."),
    );
    t.ctl.remove(t.row("Email").id);
    await settled();
    expect(t.ctl.status).toBe("“Email” is no longer in your sheet.");
    expect(t.ctl.canUndo).toBe(false);
    expect(t.list()).toHaveLength(2);
    expect(t.focus.at(-1)).toEqual({ at: "add", ifOnUndo: true });
  });
});

describe("Undo", () => {
  it("asks the worker to undo that removal, and goes to the row", async () => {
    const t = make();
    t.ctl.remove(t.row("GitHub").id);
    await settled();
    t.ctl.undo();
    await settled();
    const [[, sent], [, undone]] = t.worker.rpc.mock.calls as unknown as [
      [string, { id: string }],
      [string, { id: string }],
    ];
    expect(undone).toEqual({ id: sent.id });
    expect(t.list().map(([n]) => n)).toEqual(["Full name", "Email", "GitHub"]);
    expect(t.ctl.status).toBe("GitHub put back.");
    expect(t.ctl.canUndo).toBe(false);
    expect(t.focus.at(-1)).toEqual({
      at: "name",
      id: t.row("GitHub").id,
      ifOnUndo: true,
    });
  });

  it("pressed while the removal runs waits for it; a second press does nothing", async () => {
    const t = make();
    const open = t.worker.hold();
    t.ctl.remove(t.row("GitHub").id);
    t.ctl.undo();
    t.ctl.undo();
    open();
    await settled();
    expect(t.worker.calls).toEqual([
      "tracker.changeDetail",
      "tracker.undoRemoval",
    ]);
    expect(t.list()).toHaveLength(3);
  });

  it("of a removal that waits shows the row in its place while the Undo waits too", async () => {
    const t = make();
    t.worker.answers.push(offline(), offline());
    t.ctl.remove(t.row("Email").id);
    await settled();
    expect(t.ctl.status).toBe(WAITS);
    t.ctl.undo();
    await settled();
    expect(t.list()).toEqual(DETAILS.map((d) => [d.name, d.value]));
    expect(t.ctl.status).toBe(WAITS);
    expect(t.ctl.canUndo).toBe(false);
  });

  it("stays after a failure and can be tried again", async () => {
    const t = make();
    t.ctl.remove(t.row("Email").id);
    await settled();
    t.worker.answers.push(refusal("Unknown", "x"));
    t.ctl.undo();
    await settled();
    expect(t.ctl.status).toBe(
      "Could not save: Something went wrong. Try again.",
    );
    expect(t.ctl.canUndo).toBe(true);
    t.ctl.undo();
    await settled();
    expect(t.ctl.status).toBe("Email put back.");
  });

  it("goes at the next change of any row, not when a snapshot arrives", async () => {
    const t = make();
    t.ctl.remove(t.row("Email").id);
    await settled();
    t.push(detailsSnap([must(DETAILS[0]), must(DETAILS[2])]));
    expect(t.ctl.canUndo).toBe(true);
    expect(t.ctl.status).toBe("Email removed.");
    t.edit(t.row("GitHub").id, "value", "v");
    expect(t.ctl.canUndo).toBe(false);
  });
});

describe("a refusal", () => {
  it("stays beside the success of a change made before it was known", async () => {
    const t = make();
    const open = t.worker.hold();
    t.worker.answers.push(
      refusal("RowNotFound", "“Email” is no longer in your sheet."),
    );
    t.edit(t.row("Email").id, "value", "x");
    t.edit(t.row("GitHub").id, "value", "y");
    open();
    await settled();
    expect(t.ctl.status).toBe(
      "“Email” is no longer in your sheet. GitHub saved.",
    );
    t.edit(t.row("GitHub").id, "value", "z");
    expect(t.ctl.status).toBe("");
  });

  it("tells of typed text whose row went from the sheet, once", () => {
    const t = make();
    t.ctl.type(t.row("GitHub").id, "value", "octo");
    t.push(detailsSnap(DETAILS.slice(0, 2)));
    expect(t.list().map(([n]) => n)).toEqual(["Full name", "Email"]);
    expect(t.ctl.status).toBe("“GitHub” is no longer in your sheet.");
    expect(t.worker.changes).toEqual([]);
  });

  it("of a waiting rename gives the row up: the sheet's row of that name is another", async () => {
    const t = make();
    t.worker.answers.push(offline());
    const { id } = t.row("GitHub");
    t.edit(id, "name", "Mobile");
    await settled();
    t.ctl.type(id, "value", "mine");
    t.push(
      detailsSnap([{ name: "Mobile", value: "theirs" }], {
        failed: [
          {
            id: "f",
            type: "detail",
            key: "github",
            company: "GitHub",
            gave: "Mobile",
            error: {
              code: "RowNotFound",
              message: "“GitHub” is no longer in your sheet.",
            },
            at: 1,
          },
        ],
      }),
    );
    expect(t.list()).toEqual([["Mobile", "theirs"]]);
    expect(t.ctl.status).toContain("“GitHub” is no longer in your sheet.");
  });
});

describe("when the page goes away", () => {
  it("everything that waits is sent at once, by the names it will find", async () => {
    const t = make();
    const open = t.worker.hold();
    const { id } = t.row("GitHub");
    t.edit(id, "name", "Git");
    t.edit(id, "value", "gh");
    t.edit(t.row("Full name").id, "value", "Ann");
    t.ctl.remove(t.row("Email").id);
    t.ctl.undo();
    await settled();
    expect(t.worker.calls).toHaveLength(1);
    t.ctl.flush();
    expect(t.worker.changes).toEqual([
      { kind: "set", name: "GitHub", field: "name", text: "Git" },
      { kind: "set", name: "Git", field: "value", text: "gh" },
      { kind: "set", name: "Full name", field: "value", text: "Ann" },
      { kind: "remove", name: "Email" },
    ]);
    expect(t.worker.calls.at(-1)).toBe("tracker.undoRemoval");
    open();
    await settled();
    // A page that stays after all sends nothing twice.
    expect(t.worker.calls).toHaveLength(5);
  });
});

describe("a new row", () => {
  it("is not asked for its name on the way to the value, but when it is left", () => {
    const t = make();
    const id = t.add();
    t.ctl.leave(id, "name", "field");
    expect(must(t.ctl.rows.at(-1)).error).toBe("");
    t.ctl.type(id, "value", "v");
    t.ctl.leave(id, "value", "field");
    expect(must(t.ctl.rows.at(-1)).error).toBe("");
    t.ctl.leave(id, null, "row");
    expect(must(t.ctl.rows.at(-1)).error).toBe("Give this detail a name.");
  });
});

describe("snapshots", () => {
  it("bring the sheet's list, but never over unsaved text", () => {
    const t = make();
    t.ctl.type(t.row("GitHub").id, "value", "typing");
    t.push(
      detailsSnap([
        { name: "Phone", value: "1" },
        { name: "GitHub", value: "theirs" },
      ]),
    );
    expect(t.list()).toEqual([
      ["Phone", "1"],
      ["GitHub", "typing"],
    ]);
  });

  it("that arrive during a save wait, and the last one counts", async () => {
    const t = make();
    const open = t.worker.hold();
    t.edit(t.row("GitHub").id, "value", "v");
    await settled();
    t.push(detailsSnap([]));
    t.push(detailsSnap([{ name: "Last", value: "" }]));
    expect(t.list()).toHaveLength(3);
    open();
    await settled();
    expect(t.list()).toEqual([["Last", ""]]);
  });

  it("tell once of a waiting change that was refused later, and acknowledge it", async () => {
    const t = make();
    const failed = [
      {
        id: "f2",
        type: "detail",
        key: "b",
        company: "B",
        error: { code: "ReadOnly", message: "View only." },
        at: 2,
      },
      {
        id: "job",
        type: "setStatus",
        key: "k",
        company: "Acme",
        error: { code: "Offline", message: "x" },
        at: 2,
      },
      {
        id: "f1",
        type: "detail",
        key: "a",
        company: "A",
        error: { code: "ReadOnly", message: "View only." },
        at: 1,
      },
    ] as TrackerSnapshot["failed"];
    t.push(detailsSnap(DETAILS, failed ? { failed } : {}));
    expect(t.ctl.status).toBe(
      "A change to A couldn't be saved: View only. A change to B couldn't be saved: View only.",
    );
    t.push(
      detailsSnap(DETAILS, { loadedAt: 2, ...(failed ? { failed } : {}) }),
    );
    await settled();
    expect(t.worker.acked).toEqual([["f2", "f1"]]);
  });
});
