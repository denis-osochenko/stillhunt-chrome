// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  DETAILS,
  detailsSnap,
  offline,
  refusal,
} from "@@/test/helpers/my-details";
import { make, settled } from "@@/test/helpers/details-controller.svelte";
import { must } from "@@/test/helpers/must";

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

describe("changes made while an earlier one is not answered", () => {
  it("are with the worker at once, each naming the one it builds on", () => {
    const t = make();
    t.worker.hold();
    const { id } = t.row("GitHub");
    t.edit(id, "name", "Git");
    t.edit(id, "value", "gh");
    t.edit(t.row("Full name").id, "value", "Ann");
    t.ctl.remove(t.row("Email").id);
    t.ctl.undo();
    expect(t.worker.changes).toEqual([
      { kind: "set", name: "GitHub", field: "name", text: "Git" },
      { kind: "set", name: "Git", field: "value", text: "gh" },
      { kind: "set", name: "Full name", field: "value", text: "Ann" },
      { kind: "remove", name: "Email" },
    ]);
    expect(t.worker.calls.at(-1)).toBe("tracker.undoRemoval");
    const [rename, value, other] = t.requests();
    expect(value).toMatchObject({ after: must(rename).id, tracker: "sheet1" });
    expect(other).not.toHaveProperty("after");
  });

  it("go again under the old name when the rename they build on is refused", async () => {
    const t = make();
    t.worker.answers.push(refusal("Duplicate", "Taken."));
    const { id } = t.row("GitHub");
    t.edit(id, "name", "Site");
    t.edit(id, "value", "gh");
    await settled();
    expect(t.worker.changes.at(-1)).toEqual({
      kind: "set",
      name: "GitHub",
      field: "value",
      text: "gh",
    });
    expect(t.requests().at(-1)).not.toHaveProperty("after");
    expect(t.row("Site")).toMatchObject({
      value: "gh",
      saved: { name: "GitHub", value: "gh" },
      error: "Taken.",
    });
  });

  it("a removal too, unless Undo was pressed", async () => {
    const t = make();
    t.worker.answers.push(refusal("ReadOnly", "No."));
    const { id } = t.row("GitHub");
    t.edit(id, "name", "Site");
    t.ctl.remove(id);
    await settled();
    expect(t.worker.changes.at(-1)).toEqual({ kind: "remove", name: "GitHub" });
    expect(t.ctl.status).toBe("Could not save: No. GitHub removed.");
    expect(t.ctl.canUndo).toBe(true);

    const u = make();
    u.worker.answers.push(refusal("ReadOnly", "No."));
    u.edit(u.row("GitHub").id, "name", "Site");
    u.ctl.remove(u.row("Site").id);
    u.ctl.undo();
    await settled();
    expect(u.worker.changes).toHaveLength(2);
    expect(u.list()).toHaveLength(3);
    expect(u.ctl.canUndo).toBe(false);
  });

  it("a refusal is told also when an earlier answer took the row off the list", async () => {
    const t = make();
    t.worker.answers.push(
      { status: "done", result: { details: DETAILS.slice(0, 2) } },
      refusal("RowNotFound", "“GitHub” is no longer in your sheet."),
    );
    t.edit(t.row("Email").id, "value", "x");
    t.edit(t.row("GitHub").id, "value", "y");
    await settled();
    expect(t.list().map(([n]) => n)).toEqual(["Full name", "Email"]);
    expect(t.ctl.status).toBe(
      "“GitHub” is no longer in your sheet. Email saved.",
    );
  });
});

describe("a removal whose answer is lost", () => {
  it("may have gone through: the row stays out and Undo is offered", async () => {
    const t = make();
    t.worker.answers.push(new Error("port closed"));
    t.ctl.remove(t.row("Email").id);
    await settled();
    expect(t.list().map(([n]) => n)).toEqual(["Full name", "GitHub"]);
    expect(t.ctl.status).toBe("Something went wrong. Try again.");
    expect(t.ctl.canUndo).toBe(true);
    t.worker.answers.length = 0;
    t.worker.answers.push({
      status: "done",
      result: { details: [...DETAILS] },
    });
    t.ctl.undo();
    await settled();
    expect(t.list()).toHaveLength(3);
    expect(t.ctl.status).toBe("Email put back.");
  });

  it("shows the row again when the worker still has it", async () => {
    const t = make();
    t.worker.answers.push(new Error("port closed"));
    t.ctl.remove(t.row("Email").id);
    await settled();
    t.push(detailsSnap());
    expect(t.list()).toHaveLength(3);
  });
});
