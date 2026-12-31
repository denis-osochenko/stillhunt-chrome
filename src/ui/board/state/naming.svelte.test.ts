// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { controllerRow, controllerSnap, GLOBEX } from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { rowKey } from "@/tracker/keys";
import { REFUSAL } from "@/ui/statuses/options";
import { createNaming } from "./naming.svelte";

const ACME = rowKey("Acme", "");
const COLUMN = "In progress";

function setup(over: Partial<TrackerSnapshot> = {}) {
  let snapshot: TrackerSnapshot = controllerSnap(
    [
      controllerRow("Acme", ["Saved"], 2),
      controllerRow("Globex", ["Saved", "Applied"], 3),
    ],
    over,
  );
  const renames = new Map<string, string>();
  const move = vi.fn(async () => {});
  const naming = createNaming({
    snapshot: () => snapshot,
    schema: () => snapshot.schema,
    rowOf: (key) => snapshot.rows.find((r) => r.ref.key === key),
    keyNow: (key) => renames.get(key) ?? key,
    move,
  });
  const arrive = (next: Partial<TrackerSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    naming.prune();
  };
  const name = (text: string, key = GLOBEX) => {
    naming.start(key, COLUMN);
    naming.type(text);
  };
  return { naming, move, arrive, name, renames };
}

describe("naming", () => {
  it("starts empty, in the column of the drop", () => {
    const t = setup();
    expect(t.naming.current).toBeNull();
    t.naming.start(GLOBEX, COLUMN);
    expect(t.naming.current).toEqual({ key: GLOBEX, column: COLUMN, text: "" });
    expect(t.naming.at).toEqual({ key: GLOBEX, column: COLUMN });
  });

  it("keeps what is typed, and nothing is sent", () => {
    const t = setup();
    t.name("Phone");
    expect(t.naming.current?.text).toBe("Phone");
    expect(t.move).not.toHaveBeenCalled();
    t.naming.cancel();
    expect(t.naming.current).toBeNull();
    t.naming.type("x");
    expect(t.naming.current).toBeNull();
  });

  it("a new name moves under the column, with the chain noted at the start", () => {
    const t = setup();
    t.name("  Phone   screen ");
    // Changed in the sheet while the name was typed.
    t.arrive({ rows: [controllerRow("Globex", ["Offer"], 3)] });
    expect(t.naming.confirm(true)).toBe(true);
    expect(t.move.mock.calls).toEqual([
      [GLOBEX, "Phone screen", COLUMN, ["Saved", "Applied"]],
    ]);
    expect(t.naming.current).toBeNull();
  });

  it("an existing status moves to it, in the list's spelling and without a category", () => {
    const t = setup();
    t.name("rejected");
    expect(t.naming.confirm(false)).toBe(true);
    expect(t.move.mock.calls).toEqual([
      [GLOBEX, "Rejected", undefined, ["Saved", "Applied"]],
    ]);
  });

  it("confirmed twice: the second call does nothing", () => {
    const t = setup();
    t.name("Phone screen");
    expect(t.naming.confirm(true)).toBe(true);
    expect(t.naming.confirm(false)).toBe(true);
    expect(t.move).toHaveBeenCalledOnce();
  });

  it("is over before the move starts, so a blur from within it does nothing", () => {
    const t = setup();
    t.move.mockImplementation(async () => {
      t.naming.confirm(false);
    });
    t.name("Phone screen");
    t.naming.confirm(true);
    expect(t.move).toHaveBeenCalledOnce();
  });

  it.each(["", "   ", "\u200B"])("an empty name %j ends it", (text) => {
    const t = setup();
    t.name(text);
    expect(t.naming.confirm(true)).toBe(true);
    expect(t.naming.current).toBeNull();
    expect(t.move).not.toHaveBeenCalled();
  });

  it("a name that is not allowed stays on Enter and ends on leaving", () => {
    const t = setup();
    t.name("a, b");
    expect(REFUSAL).toContain("comma");
    expect(t.naming.confirm(true)).toBe(false);
    expect(t.naming.current?.text).toBe("a, b");
    expect(t.naming.confirm(false)).toBe(true);
    expect(t.naming.current).toBeNull();
    expect(t.move).not.toHaveBeenCalled();
  });

  it("a second card: the first is confirmed as when the box is left", () => {
    const t = setup();
    t.name("Phone screen");
    t.naming.start(ACME, "Closed");
    expect(t.move.mock.calls).toEqual([
      [GLOBEX, "Phone screen", COLUMN, ["Saved", "Applied"]],
    ]);
    expect(t.naming.current).toEqual({ key: ACME, column: "Closed", text: "" });
  });

  it("a second card drops a first name that is not allowed", () => {
    const t = setup();
    t.name("a;b");
    t.naming.start(ACME, COLUMN);
    expect(t.move).not.toHaveBeenCalled();
    expect(t.naming.current?.key).toBe(ACME);
  });

  it("the same card dropped on another column keeps the text and the noted chain", () => {
    const t = setup();
    t.name("Phone screen");
    t.arrive({ rows: [controllerRow("Globex", ["Offer"], 3)] });
    t.naming.start(GLOBEX, "Closed");
    expect(t.move).not.toHaveBeenCalled();
    expect(t.naming.current).toEqual({
      key: GLOBEX,
      column: "Closed",
      text: "Phone screen",
    });
    t.naming.confirm(true);
    expect(t.move.mock.calls).toEqual([
      [GLOBEX, "Phone screen", "Closed", ["Saved", "Applied"]],
    ]);
  });

  it("a snapshot that arrives keeps the name", () => {
    const t = setup();
    t.name("Pho");
    t.arrive({ loadedAt: 1 });
    expect(t.naming.current?.text).toBe("Pho");
  });

  it("ends when the job is removed or renamed in the sheet", () => {
    const t = setup();
    t.name("Phone screen");
    t.arrive({ rows: [controllerRow("Globex Inc", ["Applied"], 3)] });
    expect(t.naming.current).toBeNull();
    expect(t.naming.confirm(true)).toBe(true);
    expect(t.move).not.toHaveBeenCalled();
  });

  it("follows a rename made on this page", () => {
    const t = setup();
    t.name("Phone screen");
    const renamed = rowKey("Globex Inc", "");
    t.renames.set(GLOBEX, renamed);
    t.arrive({ rows: [controllerRow("Globex Inc", ["Saved", "Applied"], 3)] });
    expect(t.naming.current?.key).toBe(renamed);
    expect(t.naming.at?.key).toBe(renamed);
    t.naming.confirm(true);
    expect(t.move).toHaveBeenCalledWith(renamed, "Phone screen", COLUMN, [
      "Saved",
      "Applied",
    ]);
  });

  it("ends when the column's category is gone", () => {
    const t = setup();
    t.name("Phone screen");
    const schema = must(controllerSnap([]).schema);
    t.arrive({
      schema: {
        ...schema,
        categories: schema.categories.filter((c) => c.name !== COLUMN),
      },
    });
    expect(t.naming.current).toBeNull();
  });

  it("ends when the tracker becomes view-only", () => {
    const t = setup();
    t.name("Phone screen");
    t.arrive({ readOnly: true });
    expect(t.naming.current).toBeNull();
  });

  it("does not start for a job or a column that is not there, or a view-only tracker", () => {
    const t = setup();
    t.name("Phone screen");
    t.naming.start(rowKey("Nobody", ""), COLUMN);
    t.naming.start(ACME, "Nowhere");
    expect(t.naming.current?.key).toBe(GLOBEX);
    expect(t.move).not.toHaveBeenCalled();
    const ro = setup({ readOnly: true });
    ro.naming.start(GLOBEX, COLUMN);
    expect(ro.naming.current).toBeNull();
  });
});
