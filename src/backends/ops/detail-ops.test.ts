import { describe, expect, it } from "vitest";
import {
  detailsTable,
  type DetailOp,
  type RemovedDetail,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { applyDetailEdit, planDetailOp } from "./detail-ops";

const tab = (): Cell[][] => [
  ["Name", "Value", "Note"],
  ["Email", "a@example.com", "home"],
  ["", "lost", ""],
  ["Phone", "+48 1", ""],
  ["GitHub", "", "x"],
  ["phone", "second", "twin"],
];
const run = (
  table: Cell[][] | undefined,
  op: DetailOp,
  kept?: RemovedDetail,
): Cell[][] => {
  const plan = planDetailOp(table, op, kept);
  return applyDetailEdit(plan.table, plan.edit);
};
const removal = (table: Cell[][], name: string): RemovedDetail => {
  const { edit } = planDetailOp(table, { type: "removeDetail", name, id: "1" });
  if (edit.kind !== "delete") throw new Error("not a delete");
  return edit.removed;
};
const refused = (fn: () => unknown): { code?: string; message?: string } => {
  try {
    fn();
  } catch (e) {
    return e as { code: string; message: string };
  }
  return {};
};

describe("planDetailOp", () => {
  it("writes one cell for a value, in the row that has the name", () => {
    const op: DetailOp = { type: "setDetail", name: "PHONE", value: "=1" };
    expect(planDetailOp(tab(), op)).toMatchObject({
      seed: false,
      edit: { kind: "cells", row: 3, cells: [{ col: 1, value: "=1" }] },
    });
    expect(planDetailOp(run(tab(), op), op).edit).toEqual({ kind: "none" });
  });

  it("writes one cell for a name, and recognises a repeated rename", () => {
    const op: DetailOp = {
      type: "renameDetail",
      name: "GitHub",
      to: "Code",
      value: "",
    };
    expect(planDetailOp(tab(), op).edit).toEqual({
      kind: "cells",
      row: 4,
      cells: [{ col: 0, value: "Code" }],
    });
    expect(planDetailOp(run(tab(), op), op).edit).toEqual({ kind: "none" });
  });

  it("follows moved columns", () => {
    const moved: Cell[][] = [
      ["Value", "x", "Name"],
      ["v", "", "Email"],
    ];
    const op: DetailOp = { type: "addDetail", name: "City", value: "Oslo" };
    expect(run(moved, op)[2]).toEqual(["Oslo", "", "City"]);
  });

  it("adds below everything with content, unticked checkboxes aside", () => {
    const table = [...tab(), ["", "", "FALSE"], ["", "", false]];
    const op: DetailOp = { type: "addDetail", name: "City", value: "" };
    expect(planDetailOp(table, op).edit).toEqual({
      kind: "cells",
      row: 6,
      cells: [{ col: 0, value: "City" }],
    });
    expect(planDetailOp(run(table, op), op).edit).toEqual({ kind: "none" });
    expect(
      planDetailOp(
        [
          ["Name", "Value"],
          ["", "", "note"],
        ],
        op,
      ).edit,
    ).toMatchObject({ row: 2 });
    expect(planDetailOp([["Name", "Value"]], op).edit).toMatchObject({
      row: 1,
    });
  });

  it.each<[string, DetailOp, string, string]>([
    [
      "a value",
      { type: "setDetail", name: "City", value: "x" },
      "RowNotFound",
      "“City” is no longer in your sheet.",
    ],
    [
      "a rename of a missing detail",
      { type: "renameDetail", name: "City", to: "Email", value: "other" },
      "RowNotFound",
      "“City” is no longer in your sheet.",
    ],
    [
      "a rename onto a name in use",
      { type: "renameDetail", name: "Email", to: " github", value: "" },
      "Duplicate",
      "“GitHub” is already in the list.",
    ],
    [
      "adding a name in use",
      { type: "addDetail", name: "github", value: "x" },
      "Duplicate",
      "“GitHub” is already in the list.",
    ],
    [
      "removing a missing detail",
      { type: "removeDetail", name: "City", id: "1" },
      "RowNotFound",
      "“City” is no longer in your sheet.",
    ],
  ])("refuses %s", (_, op, code, message) => {
    expect(refused(() => planDetailOp(tab(), op))).toMatchObject({
      code,
      message,
    });
  });

  describe("remove and restore", () => {
    it("puts the row back where it stood, with its other cells", () => {
      const op: DetailOp = { type: "removeDetail", name: "GitHub", id: "1" };
      const row = removal(tab(), "GitHub");
      const after = run(tab(), op);
      expect(after).toHaveLength(5);
      const back: DetailOp = { type: "restoreDetail", row };
      expect(run(after, back)).toEqual(tab());
      expect(planDetailOp(tab(), back).edit).toEqual({ kind: "none" });
      expect(planDetailOp(after, op, row).edit).toEqual({ kind: "none" });
    });

    it("keeps a repeated name apart from the removed row", () => {
      const op: DetailOp = { type: "removeDetail", name: "Phone", id: "1" };
      const row = removal(tab(), "Phone");
      expect(row).toMatchObject({ twins: 2, after: "Email", offset: 2 });
      const after = run(tab(), op);
      // The retry must not delete the second "phone" row.
      expect(planDetailOp(after, op, row).edit).toEqual({ kind: "none" });
      expect(run(after, { type: "restoreDetail", row })).toEqual(tab());
    });

    it("does not delete on a retry when the value changed meanwhile", () => {
      const row = removal(tab(), "Email");
      const changed = tab();
      changed[1] = ["Email", "b@example.com", "home"];
      const op: DetailOp = { type: "removeDetail", name: "Email", id: "1" };
      expect(refused(() => planDetailOp(changed, op, row)).code).toBe(
        "Conflict",
      );
    });

    it("refuses to restore over a new detail of that name", () => {
      const row = removal(tab(), "Email");
      const other = tab();
      other[1] = ["email", "new", ""];
      expect(
        refused(() => planDetailOp(other, { type: "restoreDetail", row })),
      ).toMatchObject({
        code: "Duplicate",
        message: "“Email” is already in the list.",
      });
    });

    it.each<[string, Cell[][], number]>([
      [
        "below the detail above, wherever it moved",
        [["Name"], ["City"], ["Phone"], ["Email"]],
        3,
      ],
      [
        "at the old row when that detail is gone",
        [["Name"], ["City"], ["A"], ["B"], ["C"]],
        4,
      ],
      ["at the end of a short tab", [["Name"], ["City"]], 2],
    ])("goes back %s", (_, table, row) => {
      const kept = removal(tab(), "GitHub");
      expect(
        planDetailOp(table, { type: "restoreDetail", row: kept }).edit,
      ).toMatchObject({ kind: "insert", row });
    });

    it("does not jump over the next detail when ignored rows are gone", () => {
      const kept = removal(tab(), "Phone");
      expect(
        planDetailOp([["Name"], ["Email"], ["GitHub"]], {
          type: "restoreDetail",
          row: { ...kept, twins: 1 },
        }).edit,
      ).toMatchObject({ kind: "insert", row: 2 });
    });
  });

  describe("on a missing or blank tab", () => {
    it.each([
      ["missing", undefined],
      ["blank", [[""], [" "]]],
    ])("applies the change to the predefined names: %s", (_, table) => {
      const plan = planDetailOp(table, {
        type: "setDetail",
        name: "Phone",
        value: "+48 1",
      });
      expect(plan.seed).toBe(true);
      const expected = detailsTable();
      expected[3] = ["Phone", "+48 1"];
      expect(applyDetailEdit(plan.table, plan.edit)).toEqual(expected);
    });

    it("restores into a tab deleted after the removal", () => {
      const seeded = removal(detailsTable(), "Email");
      expect(
        run(undefined, {
          type: "restoreDetail",
          row: { ...seeded, value: "a@example.com" },
        })[2],
      ).toEqual(["Email", "a@example.com"]);
      const own = removal([["Name"], ["City"]], "City");
      expect(run(undefined, { type: "restoreDetail", row: own })[1]).toEqual([
        "City",
      ]);
    });

    it("treats a header alone as an empty list", () => {
      const op: DetailOp = { type: "setDetail", name: "Email", value: "x" };
      expect(refused(() => planDetailOp([["Name", "Value"]], op)).code).toBe(
        "RowNotFound",
      );
    });
  });
});
