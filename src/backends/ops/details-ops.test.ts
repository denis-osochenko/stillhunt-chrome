import { describe, expect, it } from "vitest";
import type { DetailChange } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { must } from "@@/test/helpers/must";
import { editDetails } from "./details-ops";

const HEADER = ["Name", "Value"];
const table = (): Cell[][] => [
  [...HEADER],
  ["Email", "a@b.test"],
  ["", "ignored"],
  ["GitHub", "gh"],
  ["Phone", "1"],
];
const step = (t: Cell[][], change: DetailChange) => editDetails(t, change).step;

describe("editDetails", () => {
  it("names the one cell a value or a name change writes", () => {
    expect(
      step(table(), { kind: "setValue", name: " github ", value: " x\r\ny " }),
    ).toEqual({ kind: "cells", row: 3, cells: [{ column: 1, value: "x y" }] });
    expect(
      step(table(), { kind: "rename", name: "GitHub", to: " Git " }),
    ).toEqual({ kind: "cells", row: 3, cells: [{ column: 0, value: "Git" }] });
  });

  it("writes to the columns the headers name", () => {
    const t = [
      ["Value", "Note", "Name"],
      ["v", "n", "Email"],
    ];
    expect(step(t, { kind: "setValue", name: "Email", value: "w" })).toEqual({
      kind: "cells",
      row: 1,
      cells: [{ column: 0, value: "w" }],
    });
    expect(
      editDetails(t, { kind: "add", name: "A", value: "b" }).table,
    ).toEqual([...t, ["b", "", "A"]]);
  });

  it("writes nothing when the text is the same", () => {
    for (const change of [
      { kind: "setValue", name: "Email", value: " a@b.test " },
      { kind: "rename", name: "email", to: "Email" },
    ] as const)
      expect(step(table(), change)).toEqual({ kind: "none" });
  });

  it("a name may change its case, but not become another's", () => {
    expect(
      step(table(), { kind: "rename", name: "GitHub", to: "github" }).kind,
    ).toBe("cells");
    expect(() =>
      editDetails(table(), { kind: "rename", name: "GitHub", to: "EMAIL" }),
    ).toThrow("“Email” is already in the list.");
  });

  it("a restore finds its place again when rows moved meanwhile", () => {
    const { table: after, removed } = editDetails(table(), {
      kind: "remove",
      name: "GitHub",
    });
    expect(removed).toMatchObject({
      index: 3,
      previous: { name: "Email", index: 1 },
      others: 0,
    });
    const moved = [after[0], ["New", ""], ["Newer", ""], ...after.slice(1)];
    const back = editDetails(moved as Cell[][], {
      kind: "restore",
      removed: must(removed),
    });
    expect(back.step).toMatchObject({ kind: "insertRow", row: 5 });
    expect(back.table.map((r) => r[0])).toEqual([
      "Name",
      "New",
      "Newer",
      "Email",
      "",
      "GitHub",
      "Phone",
    ]);
  });

  it("a restore stays inside a tab that got shorter, below the header", () => {
    const { removed } = editDetails(table(), { kind: "remove", name: "Phone" });
    expect(
      step([[...HEADER]], { kind: "restore", removed: must(removed) }),
    ).toMatchObject({ kind: "insertRow", row: 1 });
  });

  it("a repeat uncovered by a removal does not block the restore; a second restore is refused", () => {
    const t = [...table(), ["github", "other"]];
    const { table: after, removed } = editDetails(t, {
      kind: "remove",
      name: "GitHub",
    });
    const restore = { kind: "restore", removed: must(removed) } as const;
    const back = editDetails(after, restore);
    expect(back.table).toEqual(t);
    expect(() => editDetails(back.table, restore)).toThrow(
      "“GitHub” is already in the list.",
    );
  });

  it("never changes its input", () => {
    const t = Object.freeze(table().map((r) => Object.freeze(r))) as never;
    for (const change of [
      { kind: "add", name: "A", value: "" },
      { kind: "rename", name: "Email", to: "B" },
      { kind: "setValue", name: "Email", value: "c" },
      { kind: "remove", name: "Email" },
    ] as const)
      expect(() => editDetails(t, change)).not.toThrow();
  });
});
