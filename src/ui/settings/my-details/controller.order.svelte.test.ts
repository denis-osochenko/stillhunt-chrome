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

  it("of a waiting rename gives the row its name back and keeps what is being typed", async () => {
    const t = make();
    t.worker.answers.push(offline());
    const { id } = t.row("GitHub");
    t.edit(id, "name", "Mobile");
    await settled();
    t.ctl.type(id, "value", "half a val");
    t.push(
      detailsSnap(
        [
          { name: "GitHub", value: "" },
          { name: "Mobile", value: "theirs" },
        ],
        {
          failed: [
            {
              id: "f",
              type: "detail",
              key: "github",
              company: "GitHub",
              gave: "Mobile",
              error: { code: "Duplicate", message: "taken" },
              at: 1,
            },
          ],
        },
      ),
    );
    expect(t.list()).toEqual([
      ["GitHub", "half a val"],
      ["Mobile", "theirs"],
    ]);
    expect(t.row("GitHub").id).toBe(id);
    t.ctl.leave(id, "value", "field");
    await settled();
    expect(t.worker.changes.at(-1)).toEqual({
      kind: "set",
      name: "GitHub",
      field: "value",
      text: "half a val",
    });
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

  it("are kept under the old name when the rename they build on is refused", async () => {
    const t = make();
    t.worker.answers.push(refusal("Duplicate", "Taken."));
    const { id } = t.row("GitHub");
    t.edit(id, "name", "Site");
    t.edit(id, "value", "gh");
    await settled();
    expect(t.requests()).toHaveLength(2);
    expect(t.row("Site")).toMatchObject({
      value: "gh",
      saved: { name: "GitHub", value: "gh" },
      error: "Taken.",
    });
    expect(t.ctl.status).toBe("GitHub saved.");
  });

  it("a removal too, and its Undo", async () => {
    const t = make();
    t.worker.answers.push(refusal("ReadOnly", "No."));
    const { id } = t.row("GitHub");
    t.edit(id, "name", "Site");
    t.ctl.remove(id);
    await settled();
    expect(t.ctl.status).toBe("Could not save: No. GitHub removed.");
    t.ctl.undo();
    await settled();
    expect(t.ctl.status).toBe("GitHub put back.");
    expect(t.list()).toEqual(DETAILS.map((d) => [d.name, d.value]));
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

describe("a change whose answer is lost", () => {
  it("a new detail that was stored is one row, not two", async () => {
    const t = make();
    t.worker.rpc
      .mockRejectedValueOnce(new Error("port closed"))
      .mockResolvedValueOnce(
        detailsSnap([...DETAILS, { name: "Site", value: "" }]),
      );
    const id = t.add();
    t.edit(id, "name", "Site");
    await settled();
    expect(t.ctl.status).toBe("Something went wrong. Try again.");
    expect(t.list()).toHaveLength(4);
    expect(t.row("Site")).toMatchObject({ id, saved: { name: "Site" } });
  });

  it("one that never arrived shows the list as it is", async () => {
    const t = make();
    t.worker.answers.push(new Error("port closed"));
    t.edit(t.row("Email").id, "value", "x");
    await settled();
    expect(t.worker.calls.at(-1)).toBe("tracker.load");
    expect(t.list()).toEqual(DETAILS.map((d) => [d.name, d.value]));
  });

  it("of a removal that never arrived, too", async () => {
    const t = make();
    t.worker.answers.push(new Error("port closed"));
    t.ctl.remove(t.row("Email").id);
    await settled();
    expect(t.list()).toHaveLength(3);
    expect(t.ctl.status).toBe("Something went wrong. Try again.");
  });

  it("of a removal that went through offers Undo", async () => {
    const t = make();
    t.worker.answers.push(new Error("port closed"));
    t.ctl.remove(t.row("Email").id);
    await settled();
    t.push(detailsSnap([must(DETAILS[0]), must(DETAILS[2])]));
    expect(t.ctl.canUndo).toBe(true);
    t.worker.answers.push({
      status: "done",
      result: { details: [...DETAILS] },
    });
    t.ctl.undo();
    await settled();
    expect(t.list()).toHaveLength(3);
    expect(t.ctl.status).toBe("Email put back.");
    expect(t.ctl.canUndo).toBe(false);
  });
});

describe("“Not saved yet”", () => {
  it("goes when the change was written, not before", async () => {
    const t = make();
    t.worker.answers.push(offline());
    t.edit(t.row("GitHub").id, "value", "v");
    await settled();
    expect(t.ctl.status).toMatch(/^Not saved yet/);
    t.push(detailsSnap()); // a copy from before the change
    expect(t.ctl.status).toMatch(/^Not saved yet/);
    const change = {
      kind: "set",
      name: "GitHub",
      field: "value",
      text: "v",
    } as const;
    t.push(detailsSnap(DETAILS, { pendingDetails: [change] }));
    expect(t.ctl.status).toMatch(/^Not saved yet/);
    t.push(detailsSnap());
    expect(t.ctl.status).toBe("");
  });

  it("goes also when it was written while a later change is not answered", async () => {
    const t = make();
    t.worker.answers.push(offline());
    t.edit(t.row("Email").id, "value", "v");
    let answer!: (o: unknown) => void;
    t.worker.rpc.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)) as never,
    );
    t.edit(t.row("GitHub").id, "value", "g");
    await settled();
    expect(t.ctl.status).toMatch(/^Not saved yet/);
    const change = {
      kind: "set",
      name: "Email",
      field: "value",
      text: "v",
    } as const;
    t.push(detailsSnap(DETAILS, { pendingDetails: [change] }));
    t.push(detailsSnap());
    answer(refusal("RowNotFound", "Gone."));
    await settled();
    expect(t.ctl.status).toBe("Gone.");
  });
});

it("text typed in a row that went is told in the words of the storage", () => {
  const t = make();
  t.push(detailsSnap(undefined, { backend: "excel" }));
  t.ctl.type(t.row("GitHub").id, "value", "half a val");
  t.push(detailsSnap([], { backend: "excel" }));
  expect(t.ctl.status).toContain("“GitHub” is no longer in your file.");
});

it("a removal that waited and is refused later takes its Undo along", async () => {
  const t = make();
  t.worker.answers.push(offline());
  t.ctl.remove(t.row("GitHub").id);
  await settled();
  expect(t.ctl.canUndo).toBe(true);
  const id = must(t.requests().at(-1)).id;
  t.push(
    detailsSnap(undefined, {
      failed: [
        {
          id,
          type: "detail",
          key: "github",
          company: "GitHub",
          error: { code: "Forbidden", message: "x" },
          at: 1,
        },
      ],
    }),
  );
  expect(t.row("GitHub")).toBeDefined();
  expect(t.ctl.canUndo).toBe(false);
});
