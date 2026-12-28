// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  OFFLINE_TEXT,
  VIEW_ONLY_TEXT,
  detailsEditor,
  detailsSnap,
  done,
  exists,
  gone,
  queued,
  viewOnly,
} from "@@/test/helpers/details-editor";

const GENERIC = "Something went wrong. Try again.";
/** What the page knows of GitHub. */
const PAGE_COPY = { name: "GitHub", value: "alex", row: 6, after: "LinkedIn" };
const RESTORE = { kind: "restore", ...PAGE_COPY };
/** What the sheet held when the row was deleted. */
const DELETED = {
  name: "GitHub",
  value: "edited in the sheet",
  row: 6,
  after: "LinkedIn",
  extra: [{ value: 5, source: { note: "work" } }],
};
const ALL = ["LinkedIn", "GitHub", "Website"];
const WITHOUT = ["LinkedIn", "Website"];

describe("Remove", () => {
  it("Remove hides the row; done says “GitHub removed.” and offers Undo", async () => {
    const t = detailsEditor();
    const answer = t.wait();
    const p = t.ed.remove(t.id("GitHub"));
    expect(t.names()).toEqual(WITHOUT);
    expect(t.ed.undoable).toBe(true);
    answer.resolve(done(DELETED));
    await p;
    expect(t.calls).toEqual([{ kind: "remove", name: "GitHub" }]);
    expect(t.names()).toEqual(WITHOUT);
    expect(t.ed.status).toBe("GitHub removed.");
    expect(t.ed.undoable).toBe(true);
  });

  it("queued: the row stays out through a load that still has it", async () => {
    const t = detailsEditor();
    t.answer(queued());
    await t.ed.remove(t.id("GitHub"));
    expect(t.ed.status).toBe(OFFLINE_TEXT);
    expect(t.ed.undoable).toBe(true);
    t.push(detailsSnap({ loadedAt: 2, pendingWrites: 1 }));
    expect(t.names()).toEqual(WITHOUT);
  });

  it("a failed Remove puts the row back and leaves another row's waiting rename as it is", async () => {
    const t = detailsEditor();
    t.answer(queued(), viewOnly());
    await t.rename("LinkedIn", "Profile");
    const id = t.id("GitHub");
    await t.ed.remove(id);
    expect(t.names()).toEqual(["Profile", "GitHub", "Website"]);
    expect(t.id("GitHub")).toBe(id);
    expect(t.ed.alert).toBe(VIEW_ONLY_TEXT);
    expect(t.ed.undoable).toBe(false);
  });

  it("DetailNotFound puts the row back until the reload takes it out", async () => {
    const t = detailsEditor();
    t.answer(gone("GitHub"));
    await t.ed.remove(t.id("GitHub"));
    expect(t.names()).toEqual(ALL);
    expect(t.ed.alert).toBe("“GitHub” is no longer in your sheet.");
    t.push(
      detailsSnap({
        loadedAt: 2,
        details: [{ name: "LinkedIn", value: "in/alex", row: 5 }],
      }),
    );
    expect(t.names()).toEqual(["LinkedIn"]);
    expect(t.ed.alert).toBe("“GitHub” is no longer in your sheet.");
  });

  it("a Remove whose call rejects keeps the row out, shows the reason and offers Undo, which sends restore without cancel", async () => {
    const t = detailsEditor();
    t.reject();
    await t.ed.remove(t.id("GitHub"));
    expect(t.names()).toEqual(WITHOUT);
    expect(t.ed.alert).toBe(GENERIC);
    expect(t.ed.undoable).toBe(true);
    t.answer(exists("GitHub"));
    await t.ed.undo();
    expect(t.cancel).not.toHaveBeenCalled();
    expect(t.calls[1]).toEqual(RESTORE);
    expect(t.names()).toEqual(ALL);
    expect([t.ed.status, t.ed.alert]).toEqual(["GitHub restored.", ""]);
  });
});

describe("Undo", () => {
  it("Undo sends restore with exactly the removed record of the answer, then says “GitHub restored.”", async () => {
    const t = detailsEditor();
    const id = t.id("GitHub");
    t.answer(done(DELETED));
    await t.ed.remove(id);
    await t.ed.undo();
    expect(t.calls[1]).toEqual({ kind: "restore", ...DELETED });
    expect(t.cancel).not.toHaveBeenCalled();
    expect(t.names()).toEqual(ALL);
    expect(t.row(id)).toMatchObject({
      saved: { name: "GitHub", value: "edited in the sheet" },
      value: "edited in the sheet",
    });
    expect(t.ed.status).toBe("GitHub restored.");
    expect(t.ed.undoable).toBe(false);
  });

  it("the first and the last row come back in their places", async () => {
    const t = detailsEditor();
    for (const name of ["LinkedIn", "Website"]) {
      await t.ed.remove(t.id(name));
      await t.ed.undo();
      expect(t.names()).toEqual(ALL);
    }
    expect(t.calls[1]).toMatchObject({ row: 5, after: null });
    expect(t.calls[3]).toMatchObject({ row: 7, after: "GitHub" });
  });

  it("a detail the snapshot does not list is restored with an unknown row", async () => {
    const t = detailsEditor();
    await t.rename("GitHub", "Code");
    await t.ed.remove(t.id("Code"));
    await t.ed.undo();
    expect(t.calls[2]).toEqual({ ...RESTORE, name: "Code", row: 0 });
  });

  it("Undo of a queued Remove calls cancel, then sends restore from the page's copy", async () => {
    const t = detailsEditor();
    t.answer(queued("q7"));
    await t.ed.remove(t.id("GitHub"));
    await t.ed.undo();
    expect(t.log).toEqual(["remove", "cancel q7", "restore"]);
    expect(t.calls[1]).toEqual(RESTORE);
    expect(t.names()).toEqual(ALL);
    expect(t.ed.status).toBe("GitHub restored.");
  });

  it("does the same when cancel answers notFound or rejects", async () => {
    for (const how of ["notFound", "rejects"]) {
      const t = detailsEditor();
      if (how === "notFound") t.cancel.mockResolvedValueOnce("notFound");
      else t.cancel.mockRejectedValueOnce(new Error("closed"));
      t.answer(queued());
      await t.ed.remove(t.id("GitHub"));
      await t.ed.undo();
      expect(t.cancel).toHaveBeenCalledOnce();
      expect(t.calls[1]).toEqual(RESTORE);
      expect(t.ed.status).toBe("GitHub restored.");
      expect(t.ed.alert).toBe("");
    }
  });

  it("reads DetailExists after a queued Remove as restored", async () => {
    const t = detailsEditor();
    t.answer(queued(), exists("GitHub"));
    await t.ed.remove(t.id("GitHub"));
    await t.ed.undo();
    expect(t.names()).toEqual(ALL);
    expect(t.ed.status).toBe("GitHub restored.");
    expect(t.ed.alert).toBe("");
    expect(t.ed.undoable).toBe(false);
  });

  it("shows DetailExists after a confirmed Remove in alert and keeps the Undo offer", async () => {
    const t = detailsEditor();
    t.answer(done(DELETED), exists("GitHub"));
    await t.ed.remove(t.id("GitHub"));
    await t.ed.undo();
    expect(t.names()).toEqual(WITHOUT);
    expect(t.ed.alert).toBe("“GitHub” is already in the list.");
    expect([t.ed.status, t.ed.undoable]).toEqual(["", true]);
  });

  it("a queued Undo puts the row back and says it is not saved yet", async () => {
    for (const first of [done(DELETED), queued()]) {
      const t = detailsEditor();
      t.answer(first, queued("q2"));
      await t.ed.remove(t.id("GitHub"));
      await t.ed.undo();
      expect(t.names()).toEqual(ALL);
      expect(t.ed.status).toBe(OFFLINE_TEXT);
      expect(t.ed.undoable).toBe(false);
      t.push(detailsSnap({ loadedAt: 2, pendingWrites: 1, details: [] }));
      expect(t.names()).toEqual(ALL);
    }
  });

  it("a failed or unanswered Undo keeps the row out and the offer, and can be tried again", async () => {
    for (const first of [done(DELETED), queued()]) {
      const t = detailsEditor();
      t.answer(first, viewOnly());
      await t.ed.remove(t.id("GitHub"));
      await t.ed.undo();
      expect(t.names()).toEqual(WITHOUT);
      expect([t.ed.alert, t.ed.undoable]).toEqual([VIEW_ONLY_TEXT, true]);
      t.reject();
      await t.ed.undo();
      expect(t.names()).toEqual(WITHOUT);
      expect([t.ed.alert, t.ed.undoable]).toEqual([GENERIC, true]);
      await t.ed.undo();
      expect(t.names()).toEqual(ALL);
      expect([t.ed.alert, t.ed.undoable]).toEqual(["", false]);
    }
  });

  it("Undo of a queued Remove leaves another row's waiting rename as it is", async () => {
    const t = detailsEditor();
    t.answer(queued("q1"), queued("q2"), exists("GitHub"));
    await t.rename("LinkedIn", "Profile");
    await t.ed.remove(t.id("GitHub"));
    t.push(detailsSnap({ loadedAt: 2, pendingWrites: 2 }));
    await t.ed.undo();
    expect(t.names()).toEqual(["Profile", "GitHub", "Website"]);
    expect(t.calls[2]).toMatchObject({ after: "Profile" });
  });

  it("the Undo offer ends when another change starts", async () => {
    const t = detailsEditor();
    await t.ed.remove(t.id("GitHub"));
    await t.ed.commit(t.id("Website"), "value"); // nothing to save
    expect(t.ed.undoable).toBe(true);
    await t.setValue("Website", "x");
    expect(t.ed.undoable).toBe(false);
    await t.ed.undo();
    expect(t.calls.map((c) => c.kind)).toEqual(["remove", "setValue"]);
  });

  it("does not list a row twice that a load already brought back", async () => {
    const t = detailsEditor();
    t.reject();
    await t.ed.remove(t.id("GitHub"));
    t.push(detailsSnap({ loadedAt: 2, pendingWrites: 1 }));
    expect(t.names()).toEqual(ALL);
    t.answer(exists("GitHub"));
    await t.ed.undo();
    expect(t.names()).toEqual(ALL);
    expect(t.ed.status).toBe("GitHub restored.");
  });

  it("does nothing without an offer", async () => {
    const t = detailsEditor();
    await t.ed.undo();
    expect(t.calls).toEqual([]);
  });
});
