// @vitest-environment happy-dom
import { flushSync } from "svelte";
import { describe, expect, it } from "vitest";
import { SEED_DETAIL_NAMES } from "@/tracker/details";
import {
  LIST,
  OFFLINE_TEXT,
  VIEW_ONLY_TEXT,
  detailsEditor,
  detailsSnap,
  exists,
  gone,
  otherTracker,
  queued,
  viewOnly,
} from "@@/test/helpers/details-editor";
import { createDetailsEditor } from "./editor.svelte";

const GENERIC = "Something went wrong. Try again.";

describe("rows", () => {
  it("come from the snapshot, in its order", () => {
    const { ed } = detailsEditor();
    expect(
      ed.rows.map(({ saved, name, value, error }) => ({
        saved,
        name,
        value,
        error,
      })),
    ).toEqual(
      LIST.map(({ name, value }) => ({
        saved: { name, value },
        name,
        value,
        error: "",
      })),
    );
    expect(new Set(ed.rows.map((r) => r.id)).size).toBe(3);
    expect([ed.status, ed.alert, ed.undoable]).toEqual(["", "", false]);
  });

  it("a snapshot without details gives the six predefined names", () => {
    const s = detailsSnap();
    delete s.details;
    const { ed, names } = detailsEditor(s);
    expect(names()).toEqual([...SEED_DETAIL_NAMES]);
    expect(ed.rows.every((r) => r.value === "")).toBe(true);
  });

  it("a new loadedAt keeps the id of a renamed row and the text of a dirty field", async () => {
    const t = detailsEditor();
    const id = await t.rename("GitHub", "GitHub profile");
    t.ed.setValue(id, "typed");
    t.push(
      detailsSnap({
        loadedAt: 2,
        details: [
          { name: "GitHub profile", value: "from the sheet", row: 2 },
          { name: "Email", value: "a@b.c", row: 3 },
        ],
      }),
    );
    expect(t.names()).toEqual(["GitHub profile", "Email"]);
    expect(t.row(id)).toMatchObject({
      saved: { name: "GitHub profile", value: "from the sheet" },
      name: "GitHub profile",
      value: "typed",
    });
  });

  it("a clean field follows a load, and a space being typed at its end stays", () => {
    const t = detailsEditor();
    const id = t.id("GitHub");
    t.ed.setValue(id, "alex ");
    t.push(detailsSnap({ loadedAt: 2 }));
    expect(t.row(id).value).toBe("alex ");
    t.push(
      detailsSnap({
        loadedAt: 3,
        details: [{ name: "GitHub", value: "new", row: 6 }],
      }),
    );
    expect(t.row(id).value).toBe("new");
  });

  it("a new row not written yet stays at the end through a load", () => {
    const t = detailsEditor();
    const id = t.ed.add();
    t.ed.setValue(id, "typed");
    t.push(detailsSnap({ loadedAt: 2 }));
    expect(t.names()).toEqual(["LinkedIn", "GitHub", "Website", null]);
    expect(t.row(id).value).toBe("typed");
  });

  it("a load that is not one (loadedAt null, same tracker) changes nothing", () => {
    const t = detailsEditor();
    t.push(detailsSnap({ loadedAt: null, details: [] }));
    expect(t.names()).toEqual(["LinkedIn", "GitHub", "Website"]);
  });

  it("sync follows the snapshot from an effect without depending on the rows", () => {
    let snapshot = $state.raw(detailsSnap());
    let runs = 0;
    const ed = createDetailsEditor({
      change: async () => ({ status: "done", result: {} }),
      cancel: async () => "notFound",
      snapshot: () => snapshot,
    });
    const stop = $effect.root(() => {
      $effect.pre(() => {
        runs++;
        ed.sync();
      });
    });
    flushSync();
    ed.add();
    flushSync();
    expect(runs).toBe(1);
    snapshot = detailsSnap({ loadedAt: 2, details: [] });
    flushSync();
    expect(runs).toBe(2);
    expect(ed.rows.map((r) => r.saved)).toEqual([null]);
    stop();
  });
});

describe("saving", () => {
  it("sends rename and says “GitHub profile saved.”", async () => {
    const t = detailsEditor();
    const id = await t.rename("GitHub", " GitHub profile ");
    expect(t.calls).toEqual([
      { kind: "rename", name: "GitHub", to: "GitHub profile" },
    ]);
    expect(t.ed.status).toBe("GitHub profile saved.");
    expect(t.row(id).saved).toEqual({ name: "GitHub profile", value: "alex" });
  });

  it("sends setValue, also an empty one", async () => {
    const t = detailsEditor();
    await t.setValue("Website", "https://alex.example");
    await t.setValue("GitHub", "");
    expect(t.calls).toEqual([
      { kind: "setValue", name: "Website", value: "https://alex.example" },
      { kind: "setValue", name: "GitHub", value: "" },
    ]);
    expect(t.ed.status).toBe("GitHub saved.");
  });

  it("sends nothing when the text did not change", async () => {
    const t = detailsEditor();
    await t.rename("GitHub", " GitHub ");
    await t.setValue("GitHub", "alex");
    expect(t.calls).toEqual([]);
    expect(t.ed.status).toBe("");
  });

  it("sends nothing for an unchanged value that has spaces around it in the sheet", async () => {
    const t = detailsEditor(
      detailsSnap({
        details: [
          { name: "GitHub", value: " alex ", row: 2 },
          { name: "Address", value: "Street 1\nTown", row: 3 },
        ],
      }),
    );
    await t.ed.commit(t.id("GitHub"), "value");
    await t.setValue("GitHub", "alex");
    // A one-line input drops the line break.
    await t.setValue("Address", "Street 1Town");
    expect(t.calls).toEqual([]);
  });

  it("refuses an empty name before sending: “Give this detail a name.”, text kept", async () => {
    const t = detailsEditor();
    const id = await t.rename("GitHub", "  ");
    expect(t.row(id).error).toBe("Give this detail a name.");
    expect(t.row(id).name).toBe("  ");
    expect(t.calls).toEqual([]);
  });

  it("refuses a taken name before sending: “GitHub” is already in the list.", async () => {
    const t = detailsEditor();
    const id = await t.rename("Website", "github");
    expect(t.row(id).error).toBe("“GitHub” is already in the list.");
    expect(t.row(id).name).toBe("github");
    expect(t.calls).toEqual([]);
    t.ed.setName(id, "Site");
    expect(t.row(id).error).toBe("");
  });

  it("refuses a value over the limit before sending", async () => {
    const t = detailsEditor();
    const id = await t.setValue("GitHub", "x".repeat(501));
    expect(t.row(id).error).toBe("A value can have up to 500 characters.");
    expect(t.calls).toEqual([]);
  });

  it("a name typed and not yet saved in another row counts as taken", async () => {
    const t = detailsEditor();
    t.ed.setName(t.id("GitHub"), "Portfolio");
    const id = await t.rename("Website", "portfolio");
    expect(t.row(id).error).toBe("“Portfolio” is already in the list.");
    expect(t.calls).toEqual([]);
  });

  it("a refused name's error survives a value save in the same row", async () => {
    const t = detailsEditor();
    const id = await t.rename("Website", "GitHub");
    await t.setValue("Website", "x");
    expect(t.calls).toEqual([
      { kind: "setValue", name: "Website", value: "x" },
    ]);
    expect(t.row(id).error).toBe("“GitHub” is already in the list.");
  });

  it("DetailExists on a rename lands under the row; DetailNotFound lands in alert", async () => {
    const t = detailsEditor();
    t.answer(exists("Blog"), gone("LinkedIn"));
    const id = await t.rename("GitHub", "Blog");
    expect(t.row(id)).toMatchObject({
      error: "“Blog” is already in the list.",
      name: "Blog",
      saved: { name: "GitHub" },
    });
    expect(t.ed.alert).toBe("");
    const other = await t.rename("LinkedIn", "Profile");
    expect(t.ed.alert).toBe("“LinkedIn” is no longer in your sheet.");
    expect(t.row(other)).toMatchObject({ error: "", name: "Profile" });
  });

  it("another failure shows “Could not save: …” and keeps the typed text", async () => {
    const t = detailsEditor();
    t.answer(viewOnly());
    const id = await t.setValue("GitHub", "typed");
    expect(t.ed.alert).toBe(VIEW_ONLY_TEXT);
    expect(t.row(id)).toMatchObject({ value: "typed" });
    expect(t.row(id).saved?.value).toBe("alex");
  });

  it("a rejected rename or value call sets alert and keeps saved and typed text", async () => {
    const t = detailsEditor();
    t.reject();
    const id = await t.rename("GitHub", "Code");
    expect(t.ed.alert).toBe(GENERIC);
    t.reject();
    await t.setValue("GitHub", "typed");
    expect(t.ed.alert).toBe(GENERIC);
    expect(t.row(id)).toMatchObject({
      saved: { name: "GitHub", value: "alex" },
      name: "Code",
      value: "typed",
    });
  });

  it("starting a change clears the lines", async () => {
    const t = detailsEditor();
    t.answer(viewOnly());
    await t.setValue("GitHub", "a");
    await t.setValue("Website", "b");
    expect([t.ed.status, t.ed.alert]).toEqual(["Website saved.", ""]);
  });
});

describe("a new row", () => {
  it("adds a new row once it has a name, with the value typed so far", async () => {
    const t = detailsEditor();
    const id = t.ed.add();
    t.ed.setValue(id, "https://alex.example");
    await t.ed.commit(id, "value");
    expect(t.calls).toEqual([]);
    t.ed.setName(id, "Portfolio");
    await t.ed.commit(id, "name");
    expect(t.calls).toEqual([
      { kind: "add", name: "Portfolio", value: "https://alex.example" },
    ]);
    expect(t.row(id).saved).toEqual({
      name: "Portfolio",
      value: "https://alex.example",
    });
    expect(t.ed.status).toBe("Portfolio saved.");
  });

  it("drops a new row left with neither name nor value", () => {
    const t = detailsEditor();
    const id = t.ed.add();
    t.ed.setName(id, "  ");
    t.ed.leaveRow(id);
    expect(t.names()).toEqual(["LinkedIn", "GitHub", "Website"]);
    t.ed.leaveRow(t.id("Website"));
    expect(t.ed.rows).toHaveLength(3);
  });

  it("left with a value and no name, it asks for the name", async () => {
    const t = detailsEditor();
    const id = t.ed.add();
    t.ed.setValue(id, "x");
    // What the browser does: blur, then focusout.
    const left = t.ed.commit(id, "name");
    t.ed.leaveRow(id);
    await left;
    expect(t.row(id).error).toBe("Give this detail a name.");
    expect(t.calls).toEqual([]);
  });

  it("no error for a name passed over on the way to the value", async () => {
    const t = detailsEditor();
    const id = t.ed.add();
    await t.ed.commit(id, "name");
    expect(t.row(id).error).toBe("");
  });

  it("an add refused by the sheet keeps the text under its error", async () => {
    const t = detailsEditor();
    t.answer(exists("Blog"));
    const id = t.ed.add();
    t.ed.setName(id, "Blog");
    await t.ed.commit(id, "name");
    expect(t.row(id)).toMatchObject({
      saved: null,
      name: "Blog",
      error: "“Blog” is already in the list.",
    });
    t.ed.setValue(id, "x");
    await t.ed.commit(id, "value");
    expect(t.calls).toHaveLength(1);
  });

  it("an add that failed is sent again when its value is saved", async () => {
    const t = detailsEditor();
    t.answer(viewOnly());
    const id = t.ed.add();
    t.ed.setName(id, "Blog");
    await t.ed.commit(id, "name");
    t.ed.setValue(id, "x");
    await t.ed.commit(id, "value");
    expect(t.calls[1]).toEqual({ kind: "add", name: "Blog", value: "x" });
    expect(t.row(id).saved).toEqual({ name: "Blog", value: "x" });
  });

  it("an add whose answer was lost becomes the row the next load shows", async () => {
    const t = detailsEditor();
    t.reject();
    const id = t.ed.add();
    t.ed.setName(id, "Blog");
    await t.ed.commit(id, "name");
    t.ed.setValue(id, "typed later");
    t.push(
      detailsSnap({
        loadedAt: 2,
        details: [...LIST, { name: "Blog", value: "", row: 8 }],
      }),
    );
    expect(t.names()).toEqual(["LinkedIn", "GitHub", "Website", "Blog"]);
    expect(t.row(id)).toMatchObject({
      saved: { name: "Blog", value: "" },
      value: "typed later",
    });
  });

  it("is just dropped by Remove", async () => {
    const t = detailsEditor();
    const id = t.ed.add();
    t.ed.setValue(id, "x");
    await t.ed.remove(id);
    expect(t.ed.rows).toHaveLength(3);
    expect(t.calls).toEqual([]);
    expect(t.ed.undoable).toBe(false);
  });
});

describe("a waiting change", () => {
  it("queued: shows the shared Not saved yet text, keeps the change through an older snapshot, takes the sheet's state when pendingWrites is 0", async () => {
    const t = detailsEditor();
    t.answer(queued());
    const id = await t.rename("GitHub", "Code");
    expect(t.ed.status).toBe(OFFLINE_TEXT);
    expect(t.row(id).saved?.name).toBe("Code");
    t.push(detailsSnap({ loadedAt: 2, pendingWrites: 1 }));
    expect(t.names()).toEqual(["LinkedIn", "Code", "Website"]);
    t.push(detailsSnap({ loadedAt: 3 }));
    expect(t.names()).toEqual(["LinkedIn", "GitHub", "Website"]);
  });

  it("after queued with pendingWrites still 0 the rows keep the change until a new load with an empty queue", async () => {
    const t = detailsEditor();
    t.answer(queued());
    await t.setValue("GitHub", "x");
    t.ed.sync();
    t.push(detailsSnap());
    expect(t.at("GitHub").value).toBe("x");
    t.push(detailsSnap({ pendingWrites: 1 }));
    expect(t.at("GitHub").value).toBe("x");
    t.push(detailsSnap({ loadedAt: 2 }));
    expect(t.at("GitHub").value).toBe("alex");
  });

  it("the end of the wait alone does not bring back a load made during it", async () => {
    const t = detailsEditor();
    t.answer(queued());
    await t.rename("GitHub", "Code");
    t.push(detailsSnap({ loadedAt: 2, pendingWrites: 1 }));
    // The queue drained and the reload after it failed.
    t.push(detailsSnap({ loadedAt: 2, pendingWrites: 0 }));
    expect(t.names()).toEqual(["LinkedIn", "Code", "Website"]);
  });

  it("a load that arrived before the queued answer does not undo the change", async () => {
    const t = detailsEditor();
    const rename = t.wait();
    const p = t.rename("GitHub", "Code");
    t.push(detailsSnap({ loadedAt: 2, pendingWrites: 0 }));
    rename.resolve(queued());
    await p;
    expect(t.names()).toEqual(["LinkedIn", "Code", "Website"]);
    await t.setValue("Code", "x");
    expect(t.calls[1]).toEqual({ kind: "setValue", name: "Code", value: "x" });
  });

  it("after done with an unchanged snapshot the rows keep the saved change", async () => {
    const t = detailsEditor();
    await t.setValue("GitHub", "x");
    t.push(detailsSnap({ stale: true }));
    expect(t.at("GitHub").value).toBe("x");
    t.push(detailsSnap({ loadedAt: 2 }));
    expect(t.at("GitHub").value).toBe("alex");
  });
});

describe("another tracker", () => {
  it("another tracker replaces the rows at once and drops the Undo offer", async () => {
    const t = detailsEditor();
    const old = t.id("GitHub");
    t.answer(queued());
    await t.ed.remove(t.id("Website"));
    t.ed.setValue(old, "typed for the first tracker");
    t.ed.add();
    t.push({ ...otherTracker(), pendingWrites: 1 });
    expect(t.names()).toEqual(["GitHub"]);
    expect(t.at("GitHub").value).toBe("other");
    expect(t.id("GitHub")).not.toBe(old);
    expect([t.ed.status, t.ed.alert, t.ed.undoable]).toEqual(["", "", false]);
    await t.ed.undo();
    expect(t.calls).toHaveLength(1);
  });
});
