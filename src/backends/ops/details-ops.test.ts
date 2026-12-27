import { describe, expect, it } from "vitest";
import { seedDetailsTable, type DetailChange } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { changeDetails } from "./details-ops";

const TABLE: Cell[][] = [
  ["Name", "Value", "Note"],
  ["A", "1", "x"],
  ["", "", "kept"],
  ["B", "2"],
  ["a", "repeat"],
];

function refused(change: DetailChange, table = TABLE) {
  try {
    changeDetails(table, change);
  } catch (e) {
    return e;
  }
  throw new Error("not refused");
}

describe("changeDetails", () => {
  it("plans one cell for a value or a name", () => {
    expect(
      changeDetails(TABLE, { kind: "setValue", name: " b", value: " 3\n4 " })
        .edit,
    ).toEqual({
      kind: "cells",
      rowIndex: 3,
      cells: [{ columnIndex: 1, value: "3 4" }],
    });
    expect(
      changeDetails(TABLE, { kind: "rename", name: "B", to: "b" }).edit,
    ).toEqual({
      kind: "cells",
      rowIndex: 3,
      cells: [{ columnIndex: 0, value: "b" }],
    });
  });

  it("plans nothing when the sheet already says so", () => {
    expect(
      changeDetails(TABLE, { kind: "setValue", name: "A", value: "1" }),
    ).toEqual({ table: TABLE, edit: null });
    expect(
      changeDetails(TABLE, { kind: "rename", name: "A", to: " A " }).edit,
    ).toBeNull();
  });

  it("adds after the last row, extra columns included", () => {
    const { edit, table } = changeDetails([...TABLE, ["", "", "tail"]], {
      kind: "add",
      name: "C",
      value: "",
    });
    expect(edit).toEqual({
      kind: "cells",
      rowIndex: 6,
      cells: [{ columnIndex: 0, value: "C" }],
    });
    expect(table[6]).toEqual(["C"]);
  });

  it("uses the columns the header names", () => {
    const moved: Cell[][] = [
      ["Note", "Value", "Name"],
      ["n", "1", "A"],
    ];
    expect(
      changeDetails(moved, { kind: "add", name: "B", value: "2" }).edit,
    ).toMatchObject({
      cells: [
        { columnIndex: 2, value: "B" },
        { columnIndex: 1, value: "2" },
      ],
    });
  });

  it("a blank tab becomes the predefined names plus the change", () => {
    const { edit } = changeDetails([[""]], { kind: "remove", name: "Email" });
    expect(edit).toEqual({
      kind: "create",
      table: seedDetailsTable().filter((r) => r[0] !== "Email"),
    });
  });

  it("does not change the table it was given", () => {
    const before = structuredClone(TABLE);
    changeDetails(TABLE, { kind: "setValue", name: "A", value: "9" });
    changeDetails(TABLE, { kind: "remove", name: "A" });
    expect(TABLE).toEqual(before);
  });

  describe("remove and restore", () => {
    it("a removed row comes back in its place, whole", () => {
      const gone = changeDetails(TABLE, { kind: "remove", name: "B" });
      expect(gone.edit).toEqual({ kind: "delete", rowIndex: 3 });
      expect(gone.removed).toEqual({
        name: "B",
        value: "2",
        after: "A",
        gap: 2,
        rowIndex: 3,
        cells: ["B", "2"],
      });
      const back = changeDetails(gone.table, {
        kind: "restore",
        detail: gone.removed as NonNullable<typeof gone.removed>,
      });
      expect(back.table).toEqual(TABLE);
    });

    it("the first detail comes back first even though a repeat of it now counts", () => {
      const gone = changeDetails(TABLE, { kind: "remove", name: "A" });
      expect(gone.removed?.after).toBeNull();
      const back = changeDetails(gone.table, {
        kind: "restore",
        detail: gone.removed as NonNullable<typeof gone.removed>,
      });
      expect(back.table).toEqual(TABLE);
    });

    describe("sent again because no answer came", () => {
      const retryOf = (table: Cell[][], change: DetailChange) => {
        const first = changeDetails(table, change);
        return { ...first, again: first.retry as DetailChange };
      };

      // "A" is repeated below, so its name is in the tab before and after.
      it.each(["A", "B"])("a removal of %s that was written", (name) => {
        const first = retryOf(TABLE, { kind: "remove", name });
        const second = changeDetails(first.table, first.again);
        expect(second).toEqual({
          table: first.table,
          edit: null,
          removed: first.removed,
        });
      });

      it.each(["A", "B"])("a restore of %s that was written", (name) => {
        const gone = changeDetails(TABLE, { kind: "remove", name });
        const first = retryOf(gone.table, {
          kind: "restore",
          detail: gone.removed as NonNullable<typeof gone.removed>,
        });
        expect(first.table).toEqual(TABLE);
        const second = changeDetails(first.table, first.again);
        expect(second).toEqual({ table: TABLE, edit: null });
      });

      it("neither was written: the second try does it", () => {
        const removal = retryOf(TABLE, { kind: "remove", name: "A" });
        expect(changeDetails(TABLE, removal.again).edit).toEqual(removal.edit);
        const restore = retryOf(removal.table, {
          kind: "restore",
          detail: removal.removed as NonNullable<typeof removal.removed>,
        });
        const second = changeDetails(removal.table, restore.again);
        expect(second.table).toEqual(TABLE);
        expect(second.retry).toEqual(restore.again);
      });

      it("the other kinds of change need no second form", () => {
        expect(
          changeDetails(TABLE, { kind: "add", name: "C", value: "" }),
        ).not.toHaveProperty("retry");
      });
    });

    it("follows the detail it was under when rows moved meanwhile", () => {
      const moved: Cell[][] = [["Name", "Value"], ["C"], ["D"], ["A"], ["E"]];
      const { edit } = changeDetails(moved, {
        kind: "restore",
        detail: { name: "B", value: "2", after: "A", gap: 1, rowIndex: 2 },
      });
      expect(edit).toEqual({
        kind: "insert",
        rowIndex: 4,
        cells: ["B", "2"],
      });
    });

    it("without the detail it followed, takes its old row or the end", () => {
      const at = (rowIndex: number) =>
        changeDetails(TABLE, {
          kind: "restore",
          detail: { name: "Z", value: "", after: "gone", rowIndex },
        }).edit;
      expect(at(2)).toMatchObject({ rowIndex: 2 });
      expect(at(99)).toMatchObject({ rowIndex: 5 });
    });

    it("keeps a formula cell for the backend and shows its text in the table", () => {
      const { edit, table } = changeDetails([["Name", "Value"]], {
        kind: "restore",
        detail: {
          name: "X",
          value: "3",
          after: null,
          cells: ["X", { formula: "=1+2" }],
        },
      });
      expect(edit).toMatchObject({ cells: ["X", { formula: "=1+2" }] });
      expect(table[1]).toEqual(["X", "=1+2"]);
    });

    it("refuses a name that is used above that place", () => {
      expect(
        refused({
          kind: "restore",
          detail: { name: "a", value: "", after: "B" },
        }),
      ).toMatchObject({ code: "Duplicate" });
    });
  });

  it.each([
    [{ kind: "add", name: "b ", value: "" }, "Duplicate"],
    [{ kind: "add", name: "", value: "v" }, "SchemaInvalid"],
    [{ kind: "add", name: "N", value: "x".repeat(501) }, "SchemaInvalid"],
    [{ kind: "rename", name: "A", to: "B" }, "Duplicate"],
    [{ kind: "rename", name: "A", to: "x".repeat(41) }, "SchemaInvalid"],
    [{ kind: "rename", name: "gone", to: "x" }, "RowNotFound"],
    [{ kind: "setValue", name: "A", value: "x".repeat(501) }, "SchemaInvalid"],
    [{ kind: "remove", name: "gone" }, "RowNotFound"],
  ] as const)("refuses %j with %s", (change, code) => {
    expect(refused(change)).toMatchObject({ code });
  });
});
