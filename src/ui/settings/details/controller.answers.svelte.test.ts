import { describe, expect, it } from "vitest";
import type { DetailOp } from "@/tracker/details";
import {
  done,
  LIST,
  queued,
  refused,
  setup,
  snap,
} from "@@/test/helpers/details-section";

const TAKEN = refused("Duplicate", "“Hub” is already in the list.");
/** The sheet as somebody else left it: it has a Hub of its own. */
const WITH_HUB = [...LIST, { name: "Hub", value: "other" }];
const rename: DetailOp = {
  type: "renameDetail",
  name: "GitHub",
  to: "Hub",
  value: "gh.test/a",
};
const failure = (id: string, message = "“Hub” is already in the list.") => ({
  id,
  name: "GitHub",
  error: { code: "Duplicate" as const, message },
  at: 1,
});

describe("a new copy of the tracker that comes before the answer", () => {
  it("does not give a renamed row the value of another detail", async () => {
    const { c, row, type, answer, sent, texts } = setup();
    const r = type("GitHub", { name: "Hub" });
    c.update(snap({ details: WITH_HUB }));
    await answer(TAKEN);
    expect(r.saved).toEqual({ name: "GitHub", value: "gh.test/a" });
    expect(texts()).toEqual([
      ["Phone", "+48 555"],
      ["Hub", "gh.test/a"],
      ["Website", ""],
      ["Hub", "other"],
    ]);
    expect(r.error?.field).toBe("name");
    r.name = "Git Hub 2";
    c.commit(r);
    expect(sent().at(-1)).toEqual({
      type: "renameDetail",
      name: "GitHub",
      to: "Git Hub 2",
      value: "gh.test/a",
    });
    expect(row("Hub").value).toBe("other");
  });

  it("keeps the typed value of a refused new detail", async () => {
    const { c, answer, texts } = setup();
    const r = c.add();
    Object.assign(r, { name: "Hub", value: "mine" });
    c.commit(r);
    c.update(snap({ details: WITH_HUB }));
    await answer(TAKEN);
    expect(r.saved).toBeNull();
    expect(texts()).toContainEqual(["Hub", "mine"]);
    expect(texts()).toContainEqual(["Hub", "other"]);
  });

  it("is shown as soon as the change is answered", async () => {
    const { c, row, type, answer } = setup();
    type("GitHub", { value: "b" });
    c.update(
      snap({
        details: [
          { name: "Phone", value: "0" },
          { name: "GitHub", value: "b" },
        ],
      }),
    );
    expect(row("Phone").value).toBe("+48 555");
    await answer(done);
    expect(row("Phone").value).toBe("0");
  });

  it("does not wait when it is another tracker", () => {
    const { c, type, names } = setup();
    type("GitHub", { value: "b" });
    c.update(snap({ source: { name: "B", id: "2" }, details: [] }));
    expect(names()).toEqual([]);
  });
});

describe("a change that waited for Google", () => {
  it("a rename refused later gives the row its name back, and typed text stays with its own detail", async () => {
    const { c, row, type, answer, sent } = setup();
    const r = type("GitHub", { name: "Hub" });
    c.update(snap({ pendingDetails: [{ id: "w1", op: rename }] }));
    await answer(queued);
    r.value = "typing";
    c.update(
      snap({
        details: WITH_HUB,
        pendingDetails: [],
        failedDetails: [failure("w1")],
      }),
    );
    expect(r.saved).toEqual({ name: "GitHub", value: "gh.test/a" });
    expect([r.name, r.value]).toEqual(["GitHub", "typing"]);
    expect(row("Hub").value).toBe("other");
    expect(c.problem).toBe("“Hub” is already in the list.");
    c.leave(r);
    expect(sent().at(-1)).toEqual({
      type: "setDetail",
      name: "GitHub",
      value: "typing",
    });
  });

  it("two renames in a row, both refused, lead back to the first name", () => {
    const { c, row, names } = setup({
      pendingDetails: [
        { id: "1", op: rename },
        { id: "2", op: { ...rename, name: "Hub", to: "Lab" } },
      ],
    });
    const { id } = row("Lab");
    c.update(
      snap({ pendingDetails: [], failedDetails: [failure("1"), failure("2")] }),
    );
    expect(names()).toEqual(["Phone", "GitHub", "Website"]);
    expect(row("GitHub").id).toBe(id);
  });

  it("a rename that was discarded gives the name back too", () => {
    const { c, row } = setup({ pendingDetails: [{ id: "1", op: rename }] });
    const { id } = row("Hub");
    c.update(snap({ details: WITH_HUB, pendingDetails: [] }));
    expect(row("GitHub").id).toBe(id);
    expect(row("Hub").value).toBe("other");
  });

  it("a rename that was written keeps its row", () => {
    const { c, row } = setup({ pendingDetails: [{ id: "1", op: rename }] });
    const { id } = row("Hub");
    c.update(
      snap({ pendingDetails: [{ id: "1", op: rename, written: true }] }),
    );
    c.update(
      snap({
        details: [
          { name: "GitHub", value: "somebody's" },
          { name: "Hub", value: "gh.test/a" },
        ],
        pendingDetails: [],
      }),
    );
    expect(row("Hub").id).toBe(id);
    expect(row("GitHub").value).toBe("somebody's");
  });

  it("an add refused later does not take over the detail with that name", () => {
    const op: DetailOp = { type: "addDetail", name: "Hub", value: "mine" };
    const { c, row, texts } = setup({ pendingDetails: [{ id: "1", op }] });
    const r = row("Hub");
    r.value = "typing";
    c.update(
      snap({
        details: WITH_HUB,
        pendingDetails: [],
        failedDetails: [failure("1")],
      }),
    );
    expect(r.saved).toBeNull();
    expect(texts()).toContainEqual(["Hub", "typing"]);
    expect(row("Hub").value).toBe("other");
  });

  it("the line says it is saved once it is, and nothing once it is refused", async () => {
    for (const written of [true, false]) {
      const { c, type, answer } = setup();
      const op = type("GitHub", { value: "b" }) && {
        type: "setDetail" as const,
        name: "GitHub",
        value: "b",
      };
      await answer(queued);
      expect(c.status).toMatch(/^Not saved yet/);
      c.update(snap({ pendingDetails: [{ id: "w1", op }] }));
      expect(c.status).toMatch(/^Not saved yet/);
      if (written)
        c.update(snap({ pendingDetails: [{ id: "w1", op, written }] }));
      c.update(
        snap({
          pendingDetails: [],
          failedDetails: written ? [] : [failure("w1", "Refused.")],
        }),
      );
      expect(c.status).toBe(written ? "GitHub saved." : "");
    }
  });

  it("a removal refused later withdraws Undo, an Undo refused later is offered again", async () => {
    const { c, row, answer, sent } = setup();
    c.remove(row("GitHub"));
    await answer(queued);
    const op = sent()[0] as DetailOp;
    c.update(snap({ pendingDetails: [{ id: "w1", op }] }));
    expect(c.canUndo).toBe(true);
    c.update(
      snap({ pendingDetails: [], failedDetails: [failure("w1", "No.")] }),
    );
    expect(c.canUndo).toBe(false);

    c.remove(row("GitHub"));
    await answer(done);
    const rest = LIST.filter((d) => d.name !== "GitHub");
    c.update(snap({ details: rest }));
    c.undo();
    await answer({ ...queued, id: "w2" } as typeof queued);
    const restore: DetailOp = {
      type: "restoreDetail",
      row: {
        name: "GitHub",
        value: "gh.test/a",
        after: "Phone",
        offset: 1,
        twins: 1,
        rowIndex: 2,
        cells: [],
      },
    };
    c.update(
      snap({ details: rest, pendingDetails: [{ id: "w2", op: restore }] }),
    );
    expect(c.canUndo).toBe(false);
    c.update(
      snap({
        details: rest,
        pendingDetails: [],
        failedDetails: [failure("w2", "No.")],
      }),
    );
    expect(c.canUndo).toBe(true);
  });
});

describe("changes behind an Undo that is refused", () => {
  /** GitHub is removed, somebody adds another one, and Undo is on its way. */
  async function undoing() {
    const t = setup();
    const { c, answer } = t;
    c.remove(t.row("GitHub"));
    await answer(done);
    const rest = LIST.filter((d) => d.name !== "GitHub");
    c.update(snap({ details: rest }));
    c.undo();
    return { ...t, rest };
  }
  const NO = refused("Duplicate", "“GitHub” is already in the list.");

  it("are not sent, and their text stays in a row of its own", async () => {
    const { c, type, answer, sent, texts, rest } = await undoing();
    type("GitHub", { value: "typed" });
    c.update(snap({ details: [...rest, { name: "GitHub", value: "other" }] }));
    await answer(NO);
    expect(sent()).toHaveLength(2);
    expect(texts()).toContainEqual(["GitHub", "typed"]);
    expect(texts()).toContainEqual(["GitHub", "other"]);
    expect(c.rows.find((r) => r.value === "typed")?.saved).toBeNull();
    expect(c.problem).toBe("“GitHub” is already in the list.");
    expect(c.canUndo).toBe(true);
  });

  it("a removal behind it has what it wants", async () => {
    const { c, row, answer, sent, names } = await undoing();
    c.remove(row("GitHub"));
    await answer(NO);
    expect(sent()).toHaveLength(2);
    expect(names()).toEqual(["Phone", "Website"]);
    expect([c.status, c.problem]).toEqual(["GitHub removed.", ""]);
    expect(c.canUndo).toBe(true);
  });

  it("Undo pressed again brings the detail back beside the row with the typed text", async () => {
    const { c, type, answer, texts } = await undoing();
    type("GitHub", { value: "typed" });
    await answer(refused("Forbidden"));
    c.undo();
    const ids = c.rows.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    await answer(done);
    c.update(snap());
    expect(texts()).toContainEqual(["GitHub", "typed"]);
    expect(texts()).toContainEqual(["GitHub", "gh.test/a"]);
    expect(c.status).toBe("GitHub restored.");
  });

  it("are sent when it was the removal that was refused: the detail is still there", async () => {
    const { c, row, type, answer, sent } = setup();
    c.remove(row("GitHub"));
    c.undo();
    type("GitHub", { value: "typed" });
    await answer(refused("Forbidden"));
    await answer(done);
    expect(sent().at(-1)).toEqual({
      type: "setDetail",
      name: "GitHub",
      value: "typed",
    });
    expect(row("GitHub").value).toBe("typed");
    await answer(done);
    expect(c.status).toBe("GitHub saved.");
  });

  it("the row that comes back is the row that left", async () => {
    const { c, row } = setup();
    const { id } = row("GitHub");
    c.remove(row("GitHub"));
    c.undo();
    expect(row("GitHub").id).toBe(id);
  });
});

describe("several refusals", () => {
  it("that come one after the other are all shown, until the next change", () => {
    const { c, type } = setup();
    c.update(snap({ failedDetails: [failure("1", "A is gone.")] }));
    c.update(snap({ failedDetails: [failure("2", "B is gone.")] }));
    expect(c.problem).toBe("A is gone. B is gone.");
    type("Phone", { value: "1" });
    expect(c.problem).toBe("");
  });

  it("of two changes made in a row are both shown", async () => {
    const { c, type, answer } = setup();
    type("Phone", { value: "1" });
    type("GitHub", { value: "2" });
    await answer(refused("RowNotFound", "Phone is gone."));
    await answer(refused("RowNotFound", "GitHub is gone."));
    expect(c.problem).toBe("Phone is gone. GitHub is gone.");
  });
});

describe("a worker that stops before it answers", () => {
  const STOPPED = new Error("The message channel closed.");

  it("is asked again: the change is safe to repeat, and Undo stays", async () => {
    const { c, row, answer, sent } = setup();
    c.remove(row("GitHub"));
    await answer(STOPPED);
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toEqual(sent()[0]);
    expect(c.problem).toBe("");
    await answer(done);
    expect(c.status).toBe("GitHub removed.");
    expect(c.canUndo).toBe(true);
  });

  it("is asked once more only, then the change counts as failed", async () => {
    const { c, type, answer, sent } = setup();
    const r = type("GitHub", { value: "b" });
    await answer(STOPPED);
    await answer(STOPPED);
    expect(sent()).toHaveLength(2);
    expect(c.problem).toMatch(/^Could not save: /);
    expect(r.value).toBe("b");
  });

  it("an error the worker answered with is not repeated", async () => {
    const { type, answer, sent } = setup();
    type("GitHub", { value: "b" });
    await answer(Object.assign(new Error("No."), { code: "BadRequest" }));
    expect(sent()).toHaveLength(1);
  });
});
