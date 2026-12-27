import { describe, expect, it } from "vitest";
import { TrackerError } from "@/errors";
import type { Cell } from "@/tracker/parse";
import {
  detailsTable,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import { restoreOf } from "@@/test/helpers/details";
import { applyDetailStep, planDetailChange } from "./details-ops";

/** Row 2 has no name, row 4 repeats GitHub; Notes is the user's own column. */
const TABLE: Cell[][] = [
  ["Name", "Value", "Notes"],
  ["Email", "a@b.c", "work"],
  ["", "orphan", "keep"],
  ["GitHub", "gh", 7],
  ["github", "second", ""],
  ["Phone"],
];

const run = (table: Cell[][], change: DetailChange, kept?: RemovedDetail) => {
  const plan = planDetailChange(table, change, kept && { removed: kept });
  return { ...plan, after: applyDetailStep(plan.base, plan.step) };
};
const refusal = (
  table: Cell[][],
  change: DetailChange,
  kept?: RemovedDetail,
) => {
  try {
    planDetailChange(table, change, kept && { removed: kept });
  } catch (e) {
    expect(e).toBeInstanceOf(TrackerError);
    return [(e as TrackerError).code, (e as TrackerError).message];
  }
  return null;
};
/** Removes `name`; what Undo gives back, with the row's plain cells. */
const remove = (table: Cell[][], name: string) => {
  const r = run(table, { kind: "remove", name });
  if (r.removed === null) throw new Error("nothing removed");
  return {
    table: r.after,
    removed: { ...r.removed, cells: r.base[r.removed.row] ?? [] },
  };
};

describe("one change is one step", () => {
  it("a rename and a value are one cell of the first row with the name", () => {
    expect(
      run(TABLE, { kind: "rename", name: "GITHUB", to: "Git" }).step,
    ).toEqual({ type: "cell", row: 3, col: 0, value: "Git" });
    expect(
      run(TABLE, { kind: "setValue", name: "Phone", value: " +48 " }).step,
    ).toEqual({ type: "cell", row: 5, col: 1, value: "+48" });
  });

  it("a rename may change only the case", () => {
    expect(
      run(TABLE, { kind: "rename", name: "Phone", to: "PHONE" }).step,
    ).toMatchObject({ type: "cell", value: "PHONE" });
  });

  it("a new detail goes below the last row, in the tab's own columns", () => {
    expect(
      run(TABLE, { kind: "add", name: " Site ", value: "s" }).step,
    ).toEqual({
      type: "append",
      row: 6,
      cells: ["Site", "s"],
    });
    expect(
      run([["Notes", "Value", "Name"]], { kind: "add", name: "A", value: "1" })
        .step,
    ).toEqual({ type: "append", row: 1, cells: ["", "1", "A"] });
  });

  it("a removal deletes the row and tells its place", () => {
    const r = run(TABLE, { kind: "remove", name: "GitHub" });
    expect(r.step).toEqual({ type: "delete", row: 3 });
    expect(r.removed).toEqual({
      name: "GitHub",
      value: "gh",
      after: "Email",
      skip: 1,
      row: 3,
      others: 1,
      header: ["Name", "Value", "Notes"],
    });
  });
});

describe("restore", () => {
  const restore = (table: Cell[][], removed: RemovedDetail) =>
    run(table, restoreOf(removed), removed);

  it.each(["Email", "GitHub", "Phone"])(
    "gives back the same tab after removing %s",
    (name) => {
      const r = remove(TABLE, name);
      expect(r.table).toHaveLength(TABLE.length - 1);
      const back = restore(r.table, r.removed).after;
      // The short row comes back with its blank Value.
      const full = (t: Cell[][]) => t.map((c) => [...c, "", ""].slice(0, 3));
      expect(full(back)).toEqual(full(TABLE));
    },
  );

  it("follows the detail above when rows moved meanwhile", () => {
    const r = remove(TABLE, "Phone");
    const moved: Cell[][] = [
      ["Name", "Value", "Notes"],
      ["New", "n"],
      ...r.table.slice(1),
    ];
    expect(restore(moved, r.removed).step).toMatchObject({ row: 6 });
  });

  it("without the detail above, uses the old place, at most the end", () => {
    const r = remove(TABLE, "Phone");
    expect(restore([["Name", "Value"]], r.removed).step).toMatchObject({
      type: "insert",
      row: 1,
    });
  });

  it("run twice, it inserts once", () => {
    for (const name of ["GitHub", "Phone"]) {
      const r = remove(TABLE, name);
      const once = restore(r.table, r.removed).after;
      expect(restore(once, r.removed).step).toEqual({ type: "none" });
    }
  });

  it("when the name was added meanwhile: fills an empty value, refuses another one", () => {
    const { removed } = remove(TABLE, "Email");
    const head = ["Name", "Value"];
    expect(restore([head, ["Email", ""]], removed).step).toEqual({
      type: "cell",
      row: 1,
      col: 1,
      value: "a@b.c",
    });
    expect(
      refusal([head, ["Email", "z"]], restoreOf(removed), removed),
    ).toEqual(["Duplicate", "“Email” is already in the list."]);
  });

  it("without the row's cells, it writes the name and the value", () => {
    const { table, removed } = remove(TABLE, "Email");
    expect(restore(table, { ...removed, cells: [] }).step).toEqual({
      type: "insert",
      row: 1,
      cells: ["Email", "a@b.c"],
    });
  });

  it("puts every cell under its own heading when the columns moved", () => {
    const { removed } = remove(TABLE, "GitHub");
    const cells = (header: Cell[]) =>
      restore([header, header.map(() => "x")], removed).step;
    expect(cells(["Value", "Name", "Notes"])).toMatchObject({
      cells: ["gh", "GitHub", 7],
    });
    expect(cells(["Notes", "Name", "New", "Value"])).toMatchObject({
      cells: [7, "GitHub", null, "gh"],
    });
    // Renamed: known by its place. Deleted: its cell is left out.
    expect(cells(["Name", "Value", "Remarks"])).toMatchObject({
      cells: ["GitHub", "gh", 7],
    });
    const wide = remove(
      [
        ["Name", "Value", "Notes", "Since"],
        ["A", "1", "note", "2020"],
      ],
      "A",
    ).removed;
    expect(
      restore([["Name", "Value", "Since"], ["B"]], wide).step,
    ).toMatchObject({ cells: ["A", "1", "2020"] });
  });

  it("without a kept row: nothing when the name is there, else the name and the value", () => {
    const change = restoreOf({ name: "Phone", value: "old", after: "Email" });
    expect(run(TABLE, change).step).toEqual({ type: "none" });
    expect(run(remove(TABLE, "Phone").table, change).step).toEqual({
      type: "insert",
      row: 2,
      cells: ["Phone", "old"],
    });
  });
});

describe("a removal run again after a lost answer", () => {
  it("leaves the lower row that has the same name", () => {
    const { table, removed } = remove(TABLE, "GitHub");
    const again = run(table, { kind: "remove", name: "GitHub" }, removed);
    expect(again.step).toEqual({ type: "none" });
  });

  it("removes the row when the earlier try did not reach the sheet", () => {
    const { table, removed } = remove(TABLE, "GitHub");
    const again = run(TABLE, { kind: "remove", name: "GitHub" }, removed);
    expect(again.after).toEqual(table);
  });
});

describe("run again after a lost answer, a change writes nothing", () => {
  it.each<DetailChange>([
    { kind: "add", name: "Site", value: "s" },
    { kind: "rename", name: "Phone", to: "Mobile" },
    { kind: "setValue", name: "Email", value: "new" },
  ])("$kind", (change) => {
    const { after, renamed } = run(TABLE, change);
    const again = planDetailChange(after, change, renamed ? { renamed } : {});
    expect(again.step).toEqual({ type: "none" });
  });
});

describe("a repeated rename whose row is not there", () => {
  const rename = { kind: "rename", name: "Phone", to: "Mobile" } as const;
  const renamed = { others: 0, rest: ["1"] };
  const repeat = (...rows: Cell[][]) => {
    try {
      const table = [["Name", "Value"], ...rows];
      return planDetailChange(table, rename, { renamed }).step.type;
    } catch (e) {
      return (e as TrackerError).code;
    }
  };

  it("is done only when the row with the new name is the renamed one", () => {
    expect(repeat(["Mobile", "1"])).toBe("none");
    expect(repeat(["Mobile", "999"])).toBe("RowNotFound");
    expect(repeat(["Email", "e"])).toBe("RowNotFound");
  });
});

describe("refusals", () => {
  it.each<[DetailChange, string, string]>([
    [
      { kind: "setValue", name: "Gone", value: "x" },
      "RowNotFound",
      "“Gone” is no longer in your sheet.",
    ],
    [
      { kind: "rename", name: "Gone", to: "New" },
      "RowNotFound",
      "“Gone” is no longer in your sheet.",
    ],
    [
      { kind: "rename", name: "Gone", to: "Phone" },
      "RowNotFound",
      "“Gone” is no longer in your sheet.",
    ],
    [
      { kind: "remove", name: "Gone" },
      "RowNotFound",
      "“Gone” is no longer in your sheet.",
    ],
    [
      { kind: "rename", name: "Phone", to: "git\u200bhub" },
      "Duplicate",
      "“GitHub” is already in the list.",
    ],
    [
      { kind: "add", name: "EMAIL", value: "x" },
      "Duplicate",
      "“Email” is already in the list.",
    ],
    [
      { kind: "add", name: " ", value: "x" },
      "SchemaInvalid",
      "Give this detail a name.",
    ],
  ])("%j", (change, code, message) => {
    expect(refusal(TABLE, change)).toEqual([code, message]);
  });
});

describe("a missing or blank tab", () => {
  it("is filled with the predefined names and the change", () => {
    for (const table of [[], [["", " "]]] as Cell[][][]) {
      const r = run(table, { kind: "setValue", name: "Email", value: "e" });
      expect(r.seeded).toBe(true);
      const want = detailsTable();
      want[2] = ["Email", "e"];
      expect(r.after).toEqual(want);
    }
  });

  it("a tab with only its header stays without the predefined names", () => {
    const r = run([["Name", "Value"]], { kind: "add", name: "A", value: "" });
    expect(r.seeded).toBe(false);
    expect(r.after).toEqual([
      ["Name", "Value"],
      ["A", ""],
    ]);
  });
});
