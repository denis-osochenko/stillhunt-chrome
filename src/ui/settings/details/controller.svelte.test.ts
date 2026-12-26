import { describe, expect, it, vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail, DetailChange } from "@/tracker/details";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import { createDetails } from "./controller.svelte";
import { must } from "@@/test/helpers/must";

const SHEET: Detail[] = [
  { name: "Phone", value: "1" },
  { name: "GitHub", value: "g" },
];
const OFFLINE = { code: "Offline", message: "No network." } as const;
const done = (result: unknown = null): WriteOutcome => ({
  status: "done",
  result,
});
const queued: WriteOutcome = { status: "queued", error: OFFLINE, id: "q1" };
const failed = (code: string, message: string) =>
  ({ status: "failed", error: { code, message } }) as WriteOutcome;

type Answer = WriteOutcome | Promise<WriteOutcome>;

function setup(details: Detail[] | null = SHEET, ...answers: Answer[]) {
  let snapshot: TrackerSnapshot = settingsSnap({ details });
  const changes: DetailChange[] = [];
  const cancel = vi.fn(async () => "cancelled" as const);
  const rpc = vi.fn(async (method: string, params: unknown) => {
    if (method === "tracker.cancelPending") return cancel();
    changes.push((params as { change: DetailChange }).change);
    return answers.shift() ?? done();
  });
  const ctl = createDetails(rpc as never, () => snapshot);
  return {
    ctl,
    rpc,
    changes,
    cancel,
    push(over: Partial<TrackerSnapshot>) {
      snapshot = { ...snapshot, ...over };
      ctl.snapshotChanged();
    },
    names: () => ctl.rows.map((r) => r.saved),
    row: (name: string | null) => must(ctl.rows.find((r) => r.saved === name)),
  };
}

type Setup = ReturnType<typeof setup>;

/** Types into a field and leaves it. */
function enter(
  s: Setup,
  id: number,
  field: "name" | "value",
  text: string,
): void {
  s.ctl.type(id, field, text);
  s.ctl.commit(id, field);
}

const says = (s: Setup, message: string) =>
  until(() => expect(s.ctl.message).toBe(message));

describe("My details: list", () => {
  it("shows the predefined names while the sheet has no tab, and writes nothing", () => {
    const s = setup(null);
    expect(s.names()).toEqual([
      "Full name",
      "Email",
      "Phone",
      "LinkedIn",
      "GitHub",
      "Website",
    ]);
    expect(s.rpc).not.toHaveBeenCalled();
  });
});

describe("My details: saving", () => {
  it("saves a changed value, trimmed, and says so", async () => {
    const s = setup();
    enter(s, s.row("Phone").id, "value", "  0048 ");
    expect(s.row("Phone").savedValue).toBe("0048");
    await says(s, "Phone saved.");
    expect(s.changes).toEqual([
      { kind: "value", name: "Phone", value: "0048" },
    ]);
  });

  it.each([
    ["value", "1 "],
    ["name", " Phone"],
  ] as const)("writes nothing when the %s did not change", (field, text) => {
    const s = setup();
    enter(s, s.row("Phone").id, field, text);
    s.ctl.commit(s.row("Phone").id, field);
    expect(s.rpc).not.toHaveBeenCalled();
  });

  it("renames, then addresses the row by its new name", async () => {
    const s = setup();
    const { id } = s.row("Phone");
    enter(s, id, "name", "Mobile");
    enter(s, id, "value", "2");
    expect(s.row("Mobile").id).toBe(id);
    await says(s, "Mobile saved.");
    expect(s.changes).toEqual([
      { kind: "rename", name: "Phone", to: "Mobile" },
      { kind: "value", name: "Mobile", value: "2" },
    ]);
  });

  it.each([
    ["  ", "Give this detail a name."],
    ["github", "“GitHub” is already in the list."],
  ])(
    "holds the row while the name is %j and keeps the typed text",
    async (name, error) => {
      const s = setup();
      const { id } = s.row("Phone");
      enter(s, id, "name", name);
      enter(s, id, "value", "9");
      expect(s.row("Phone")).toMatchObject({
        error,
        nameDraft: name,
        valueDraft: "9",
      });
      expect(s.rpc).not.toHaveBeenCalled();
      // Fixed: both are written.
      enter(s, id, "name", "Mobile");
      await says(s, "Mobile saved.");
      expect(s.changes.map((c) => c.kind)).toEqual(["rename", "value"]);
      expect(s.row("Mobile").error).toBe("");
    },
  );

  it("says why a save failed and keeps the typed text", async () => {
    const s = setup(SHEET, failed("Unknown", "Broken."));
    enter(s, s.row("Phone").id, "value", "9");
    await until(() => expect(s.ctl.message).toMatch(/^Could not save: /));
    expect(s.row("Phone")).toMatchObject({ savedValue: "1", valueDraft: "9" });
  });

  it("shows a name the sheet refuses under the row", async () => {
    const taken = "“Fax” is already in the list.";
    const s = setup(SHEET, failed("Duplicate", taken));
    const { id } = s.row("Phone");
    enter(s, id, "name", "Fax");
    await until(() => expect(s.row("Phone").error).toBe(taken));
    expect(s.row("Phone")).toMatchObject({ id, nameDraft: "Fax" });
    expect(s.names()).toEqual(["Phone", "GitHub"]);
  });

  it("says a name is gone and shows the current list", async () => {
    const gone = "“GitHub” is no longer in your sheet.";
    const s = setup(SHEET, failed("RowNotFound", gone));
    enter(s, s.row("GitHub").id, "value", "x");
    s.push({ details: [must(SHEET[0])] });
    await says(s, gone);
    expect(s.names()).toEqual(["Phone"]);
  });
});

describe("My details: waiting writes", () => {
  const pending = (change: DetailChange) => ({
    pendingDetails: [{ id: "q1", change }],
  });
  const change = { kind: "value", name: "Phone", value: "9" } as const;

  it("says a change will be saved later, then that it was", async () => {
    const s = setup(SHEET, queued);
    enter(s, s.row("Phone").id, "value", "9");
    await until(() =>
      expect(s.ctl.note).toMatch(
        /^Not saved yet .*saved when the tracker is reachable again\.$/,
      ),
    );
    s.push(pending(change));
    expect(s.row("Phone").savedValue).toBe("9");
    s.push({
      pendingDetails: undefined,
      details: [{ name: "Phone", value: "9" }, must(SHEET[1])],
    });
    expect([s.ctl.message, s.ctl.note]).toEqual(["Phone saved.", ""]);
  });

  it("says so when the name is gone by the time the change is written", async () => {
    const s = setup(SHEET, queued);
    enter(s, s.row("Phone").id, "value", "9");
    await until(() => expect(s.ctl.note).not.toBe(""));
    s.push(pending(change));
    s.push({ pendingDetails: undefined, details: [must(SHEET[1])] });
    expect(s.ctl.message).toBe("“Phone” is no longer in your sheet.");
    expect(s.names()).toEqual(["GitHub"]);
  });
});

describe("My details: adding", () => {
  it("writes nothing until the new row has a name", async () => {
    const s = setup();
    const id = s.ctl.add();
    expect(s.ctl.add()).toBe(id);
    enter(s, id, "value", "v");
    expect(s.rpc).not.toHaveBeenCalled();
    enter(s, id, "name", " Portfolio ");
    await says(s, "Portfolio saved.");
    expect(s.changes).toEqual([
      { kind: "add", detail: { name: "Portfolio", value: "v" } },
    ]);
    expect(s.names()).toEqual(["Phone", "GitHub", "Portfolio"]);
  });

  it("drops a row left empty, and asks a row with only a value for its name", () => {
    const s = setup();
    s.ctl.leave(s.ctl.add());
    expect(s.names()).toEqual(["Phone", "GitHub"]);
    const id = s.ctl.add();
    s.ctl.type(id, "value", "v");
    s.ctl.leave(id);
    expect(s.row(null).error).toBe("Give this detail a name.");
    expect(s.rpc).not.toHaveBeenCalled();
  });

  it("answers Enter on an empty name", () => {
    const s = setup();
    s.ctl.commit(s.ctl.add(), "name", true);
    expect(s.row(null).error).toBe("Give this detail a name.");
  });

  it("refuses a taken name", () => {
    const s = setup();
    enter(s, s.ctl.add(), "name", "phone");
    expect(s.row(null)).toMatchObject({
      error: "“Phone” is already in the list.",
      nameDraft: "phone",
    });
    expect(s.rpc).not.toHaveBeenCalled();
  });

  it("keeps the typed row when the add fails", async () => {
    const s = setup(SHEET, failed("Unknown", "Broken."));
    enter(s, s.ctl.add(), "name", "Fax");
    await until(() => expect(s.ctl.message).toMatch(/^Could not save: /));
    expect(s.row(null).nameDraft).toBe("Fax");
    expect(s.ctl.rows).toHaveLength(3);
  });
});

describe("My details: remove and Undo", () => {
  const removed = { index: 1, after: "", cells: [{ note: "n" }] };

  it("removes at once and puts the row back with what the sheet gave up", async () => {
    const s = setup(SHEET, done(removed));
    s.ctl.remove(s.row("Phone").id);
    expect(s.names()).toEqual(["GitHub"]);
    expect([s.ctl.message, s.ctl.canUndo]).toEqual(["Phone removed.", true]);
    const undone = s.ctl.undo();
    expect(s.names()).toEqual(["Phone", "GitHub"]);
    expect(s.ctl.canUndo).toBe(false);
    await undone;
    expect(s.ctl.message).toBe("Phone restored.");
    expect(s.changes[1]).toEqual({
      kind: "restore",
      detail: SHEET[0],
      position: 0,
      ...removed,
    });
    expect(s.row("Phone").savedValue).toBe("1");
  });

  it("saves what was typed before removing, so Undo brings it back", async () => {
    const s = setup(SHEET, done(), done(removed));
    const { id } = s.row("Phone");
    s.ctl.type(id, "value", "typed");
    s.ctl.remove(id);
    await s.ctl.undo();
    expect(s.changes.map((c) => c.kind)).toEqual([
      "value",
      "remove",
      "restore",
    ]);
    expect(s.row("Phone").savedValue).toBe("typed");
  });

  it("cancels a removal that is still waiting", async () => {
    const s = setup(SHEET, queued);
    s.ctl.remove(s.row("Phone").id);
    await until(() => expect(s.ctl.note).not.toBe(""));
    await s.ctl.undo();
    expect(s.cancel).toHaveBeenCalled();
    expect(s.changes.map((c) => c.kind)).toEqual(["remove"]);
    expect(s.names()).toEqual(["Phone", "GitHub"]);
  });

  it("offers Undo only until the next change", () => {
    const s = setup();
    s.ctl.remove(s.row("Phone").id);
    enter(s, s.row("GitHub").id, "value", "x");
    expect(s.ctl.canUndo).toBe(false);
  });

  it("brings the row back with the reason when the removal fails", async () => {
    const s = setup(SHEET, failed("Unknown", "Broken."));
    s.ctl.remove(s.row("Phone").id);
    await until(() => expect(s.ctl.message).toMatch(/^Could not save: /));
    expect([s.names(), s.ctl.canUndo]).toEqual([["Phone", "GitHub"], false]);
  });

  it("drops an empty new row without writing", () => {
    const s = setup();
    s.ctl.remove(s.ctl.add());
    expect(s.ctl.rows).toHaveLength(2);
    expect(s.rpc).not.toHaveBeenCalled();
  });
});

describe("My details: overlay", () => {
  it("keeps the last of two changes while the snapshot is older than both", async () => {
    const s = setup();
    const { id } = s.row("Phone");
    enter(s, id, "value", "9");
    enter(s, id, "value", "1");
    await says(s, "Phone saved.");
    expect(s.row("Phone").savedValue).toBe("1");
    s.push({ loadedAt: 2 });
    expect(s.row("Phone").savedValue).toBe("1");
  });
});

describe("My details: leaving the page", () => {
  it("saves what is typed", () => {
    const s = setup();
    s.ctl.type(s.row("Phone").id, "value", "2");
    s.ctl.type(s.ctl.add(), "name", "Fax");
    s.ctl.flush();
    expect(s.changes.map((c) => c.kind)).toEqual(["add", "value"]);
  });
});
