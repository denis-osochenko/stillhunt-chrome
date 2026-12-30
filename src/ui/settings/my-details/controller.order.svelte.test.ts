// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  DETAILS,
  detailsSnap,
  offline,
  refusal,
} from "@@/test/helpers/my-details";
import { make, settled } from "@@/test/helpers/details-controller";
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
});

describe("changes made while an earlier one is not answered", () => {
  it("are with the worker at once", () => {
    const t = make();
    t.worker.hold();
    t.edit(t.row("Full name").id, "value", "Ann");
    t.edit(t.row("GitHub").id, "value", "gh");
    t.ctl.remove(t.row("Email").id);
    t.ctl.undo();
    expect(t.worker.changes).toEqual([
      { kind: "set", name: "Full name", field: "value", text: "Ann" },
      { kind: "set", name: "GitHub", field: "value", text: "gh" },
      { kind: "remove", name: "Email", seen: "ann@example.test" },
    ]);
    expect(t.worker.calls.at(-1)).toBe("tracker.undoRemoval");
    expect(t.requests()[0]).toMatchObject({ tracker: "sheet1" });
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

it("the answer to a value leaves the one sent after it alone", async () => {
  const t = make();
  const { id } = t.row("Email");
  t.worker.rpc
    .mockResolvedValueOnce(offline())
    .mockReturnValueOnce(new Promise(() => {}));
  t.edit(id, "value", "first");
  t.edit(id, "value", "second");
  await settled();
  t.edit(id, "value", "second"); // on its way already
  await settled();
  expect(t.requests().filter((r) => "text" in r.change)).toHaveLength(2);
});

describe("a change whose answer is lost", () => {
  it("a new detail that was stored is one row, not two", async () => {
    const t = make();
    t.worker.rpc
      .mockRejectedValueOnce(new Error("port closed"))
      .mockResolvedValueOnce(
        detailsSnap([...DETAILS, { name: "Site", value: "" }], {
          endedNames: t.worker.ended,
        }),
      );
    const id = t.add();
    t.edit(id, "name", "Site", "row");
    const sent = must(t.requests()[0]).id;
    must(t.worker.ended).push({ id: sent });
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
    t.push(detailsSnap(DETAILS, { pendingDetails: [{ id: "q1", change }] }));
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
    t.push(detailsSnap(DETAILS, { pendingDetails: [{ id: "q1", change }] }));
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

it("a value that waited and is refused later stays in its field", async () => {
  const t = make();
  t.worker.answers.push(offline());
  t.edit(t.row("GitHub").id, "value", "gh");
  await settled();
  const { id } = must(t.requests()[0]);
  t.push(
    detailsSnap(undefined, {
      failed: [
        {
          id,
          type: "detail",
          key: "github",
          company: "GitHub",
          at: 1,
          error: { code: "Forbidden", message: "x" },
        },
      ],
    }),
  );
  expect(t.row("GitHub")).toMatchObject({
    value: "gh",
    saved: { name: "GitHub", value: "" },
  });
  expect(t.ctl.status).toContain("A change to GitHub couldn't be saved");
});

it("taking out an empty new row leaves Undo and its message", async () => {
  const t = make();
  t.ctl.remove(t.row("GitHub").id);
  await settled();
  t.ctl.remove(t.add());
  expect(t.ctl.canUndo).toBe(true);
  expect(t.ctl.status).toBe("GitHub removed.");
});
