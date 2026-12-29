import { describe, expect, it } from "vitest";
import { TrackerError } from "@/errors";
import { seedDetailsTable } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import {
  applyDetailPlan,
  cellsUnderHeader,
  FIRST_TRY,
  planDetailOp,
  type DetailOp,
  type DetailTry,
  type RemovedRow,
} from "./detail-ops";

const HEAD = ["Name", "Value"];
const base = (): string[][] => [
  HEAD,
  ["Phone", "007"],
  ["GitHub", "gh"],
  ["Email", ""],
];
const again: DetailTry = { started: true, removed: null };

const run = (table: Cell[][], op: DetailOp, t?: DetailTry): Cell[][] =>
  applyDetailPlan(table, planDetailOp(table, op, t));
const fails = (table: Cell[][], op: DetailOp, t?: DetailTry): string[] => {
  try {
    planDetailOp(table, op, t);
  } catch (e) {
    if (e instanceof TrackerError) return [e.code, e.message];
    throw e;
  }
  return [];
};
const none = (table: Cell[][], op: DetailOp, t: DetailTry) =>
  expect(planDetailOp(table, op, t)).toEqual({ kind: "none" });

const rename = (name: string, text: string): DetailOp => ({
  type: "editDetail",
  name,
  field: "name",
  text,
});
const setValue = (name: string, text: string): DetailOp => ({
  type: "editDetail",
  name,
  field: "value",
  text,
});
const add = (name: string, value = ""): DetailOp => ({
  type: "addDetail",
  name,
  value,
});
const remove = (name: string): DetailOp => ({
  type: "removeDetail",
  name,
  token: "t",
});
const removedBy = (table: Cell[][], name: string): RemovedRow => {
  const plan = planDetailOp(table, remove(name));
  if (plan.kind !== "delete") throw new Error(plan.kind);
  return plan.removed;
};
const restore = (row: RemovedRow): DetailOp => ({
  type: "restoreDetail",
  token: "t",
  name: row.name,
  value: row.value,
  after: row.above?.name ?? null,
  row,
});

describe("a change to one cell", () => {
  it("goes to the row that has the name now", () => {
    expect(planDetailOp(base(), setValue(" github ", " new\nvalue "))).toEqual({
      kind: "cell",
      row: 2,
      column: 1,
      text: "new value",
    });
    expect(planDetailOp(base(), rename("Email", "Work email"))).toEqual({
      kind: "cell",
      row: 3,
      column: 0,
      text: "Work email",
      copies: 1,
    });
  });

  it("Undo on a tab that was deleted fills in the predefined name, in its place", () => {
    const table = seedDetailsTable();
    table[5] = ["GitHub", "gh"];
    const plan = planDetailOp(table, remove("GitHub"));
    if (plan.kind !== "delete") throw new Error("no removal");
    const undo: DetailOp = {
      type: "restoreDetail",
      token: "t",
      name: "GitHub",
      value: "gh",
      after: "LinkedIn",
      row: plan.removed,
    };
    expect(planDetailOp([], undo)).toEqual({ kind: "create", table });
    // Without a value there is nothing to put back.
    none(
      [],
      { ...undo, value: "", row: { ...plan.removed, value: "" } },
      FIRST_TRY,
    );
  });

  it("a new name that is there already is ours only if a row lost the old one", () => {
    const table = [
      ["Name", "Value"],
      ["Code", ""],
      ["github", ""],
    ];
    const op = rename("GitHub", "Code");
    none(table, op, { ...again, copies: 2 });
    for (const t of [{ ...again, copies: 1 }, again])
      expect(() => planDetailOp(table, op, t)).toThrow("already in the list");
  });

  it("goes to the first of two rows with the name, in the columns the headers name", () => {
    const table = [
      ["Note", "Value", "Name"],
      ["", "1", "A"],
      ["", "2", "a"],
    ];
    expect(planDetailOp(table, setValue("A", "9"))).toEqual({
      kind: "cell",
      row: 1,
      column: 1,
      text: "9",
    });
  });

  it("writes nothing when the text is the same", () => {
    none(base(), setValue("GitHub", "gh"), FIRST_TRY);
    none(base(), rename("GitHub", "GitHub"), FIRST_TRY);
  });

  it("may change the case of a name", () => {
    expect(run(base(), rename("GitHub", "Github"))[2]).toEqual([
      "Github",
      "gh",
    ]);
  });

  it("refuses a gone row, a taken name and no name", () => {
    const gone = ["RowNotFound", "“Fax” is no longer in your sheet."];
    expect(fails(base(), setValue("Fax", "1"))).toEqual(gone);
    expect(fails(base(), rename("Fax", "Fax 2"))).toEqual(gone);
    expect(fails(base(), rename("Fax", "Phone"))).toEqual(gone);
    expect(fails(base(), rename("Phone", "github"))).toEqual([
      "Duplicate",
      "“GitHub” is already in the list.",
    ]);
    for (const blank of ["", " \n", "\u200B"])
      expect(fails(base(), rename("Phone", blank))).toEqual([
        "SchemaInvalid",
        "Give this detail a name.",
      ]);
  });

  it("is done when an earlier try already made it", () => {
    none(
      run(base(), rename("GitHub", "Code")),
      rename("GitHub", "Code"),
      again,
    );
    none(run(base(), setValue("GitHub", "x")), setValue("GitHub", "x"), again);
  });
});

describe("adding a detail", () => {
  it("goes after the last row that holds anything", () => {
    const table = [...base(), ["", "ignored"], ["", ""], []];
    expect(planDetailOp(table, add(" Fax ", " 1 "))).toEqual({
      kind: "append",
      row: 5,
      name: "Fax",
      value: "1",
    });
    expect(run(table, add("Fax", "1"))[4]).toEqual(["", "ignored"]);
  });

  it("fills only Name and Value", () => {
    const table = [
      ["Note", "Name", "Value"],
      ["n", "A", "1"],
    ];
    expect(run(table, add("B", "2"))[2]).toEqual(["", "B", "2"]);
  });

  it("refuses a taken name and no name", () => {
    expect(fails(base(), add("PHONE", "1"))).toEqual([
      "Duplicate",
      "“Phone” is already in the list.",
    ]);
    expect(fails(base(), add(" "))[0]).toBe("SchemaInvalid");
  });

  it("is done when an earlier try already made it, but not over another value", () => {
    none(run(base(), add("Fax", "1")), add("Fax", "1"), again);
    expect(fails(run(base(), add("Fax", "2")), add("Fax", "1"), again)[0]).toBe(
      "Duplicate",
    );
  });
});

describe("removing a detail", () => {
  it("remembers the row, its neighbours and how many rows had the name", () => {
    const table = [...base(), ["github", "other"]];
    expect(planDetailOp(table, remove("GitHub"))).toEqual({
      kind: "delete",
      row: 2,
      removed: {
        row: 2,
        name: "GitHub",
        value: "gh",
        copies: 2,
        above: { name: "Phone", row: 1 },
        below: { name: "Email", row: 3 },
        header: HEAD,
      },
    });
  });

  it("refuses a gone row", () => {
    expect(fails(base(), remove("Fax"))).toEqual([
      "RowNotFound",
      "“Fax” is no longer in your sheet.",
    ]);
  });

  it("never takes a second row with the name for the one an earlier try deleted", () => {
    const table = [...base(), ["github", "other"]];
    const removed = removedBy(table, "GitHub");
    const after = run(table, remove("GitHub"));
    none(after, remove("GitHub"), { started: true, removed });
    // The earlier try never reached the sheet: the row still goes.
    expect(
      planDetailOp(table, remove("GitHub"), { started: true, removed }).kind,
    ).toBe("delete");
  });

  it("is done when an earlier try took the only row", () => {
    const removed = removedBy(base(), "GitHub");
    const after = run(base(), remove("GitHub"));
    none(after, remove("GitHub"), { started: true, removed });
    none(after, remove("GitHub"), again);
  });
});

describe("putting a removed row back", () => {
  it.each(["Phone", "GitHub", "Email"])("puts %s in its old place", (name) => {
    const after = run(base(), remove(name));
    expect(run(after, restore(removedBy(base(), name)))).toEqual(base());
  });

  it("follows the neighbour above, then the one below, when rows moved", () => {
    const row = removedBy(base(), "GitHub");
    const names = (t: Cell[][]) => t.slice(1).map((r) => r[0]);
    expect(
      names(run([HEAD, ["New"], ["Email"], ["Phone"]], restore(row))),
    ).toEqual(["New", "Email", "Phone", "GitHub"]);
    expect(names(run([HEAD, ["New"], ["X"], ["Email"]], restore(row)))).toEqual(
      ["New", "X", "GitHub", "Email"],
    );
    expect(names(run([HEAD, ["X"]], restore(row)))).toEqual(["X", "GitHub"]);
    expect(names(run([HEAD], restore(row)))).toEqual(["GitHub"]);
  });

  it("keeps the ignored rows between it and its neighbour", () => {
    const table = [HEAD, ["A", "1"], ["", "note"], ["B", "2"], ["C", "3"]];
    const after = run(table, remove("B"));
    expect(run(after, restore(removedBy(table, "B")))).toEqual(table);
  });

  it("goes in front of a row that repeats its name", () => {
    const table = [HEAD, ["A", "1"], ["B", "2"], ["a", "9"]];
    const row = removedBy(table, "A");
    const after = [HEAD, ["a", "9"], ["B", "2"]];
    expect(
      run(after, restore({ ...row, above: { name: "B", row: 0 } })),
    ).toEqual([HEAD, ["A", "1"], ["a", "9"], ["B", "2"]]);
  });

  it("is done when the row is there, and refused when the name has another value", () => {
    const row = removedBy(base(), "GitHub");
    none(base(), restore(row), FIRST_TRY);
    none(base(), restore(row), again);
    const other = [HEAD, ["github", "else"]];
    expect(fails(other, restore(row))).toEqual([
      "Duplicate",
      "“github” is already in the list.",
    ]);
  });

  it("uses the whole stored row when the backend has it", () => {
    const head = ["Name", "Value", "Note"];
    const row = ["A", "1", "x"];
    const plan = planDetailOp([head], restore(removedBy([head, row], "A")));
    expect(applyDetailPlan([head], plan, row)).toEqual([head, row]);
  });
});

describe("cellsUnderHeader", () => {
  const row = (header: string[]): RemovedRow => ({
    ...removedBy([header, header.map((h) => h || "x")], "Name"),
    header,
  });

  it.each([
    [
      ["Name", "Value", "Note"],
      ["Name", "Value", "Note"],
      ["n", "v", "x"],
    ],
    // A column added in front, one moved, one deleted since the removal.
    [
      ["Name", "Value", "Note"],
      ["New", "Name", "Value", "Note"],
      [undefined, "n", "v", "x"],
    ],
    [
      ["Name", "Value", "Note"],
      ["Note", "Value", "Name"],
      ["x", "v", "n"],
    ],
    [
      ["Name", "Value", "Note"],
      ["Name", "Value"],
      ["n", "v"],
    ],
    // A column without a title stays where it was.
    [
      ["Name", "Value", ""],
      ["Name", "Value"],
      ["n", "v", "x"],
    ],
  ])("%j to %j", (then, now, cells) => {
    expect(cellsUnderHeader([now], row(then), ["n", "v", "x"])).toEqual(cells);
  });
});

describe("a missing or blank tab", () => {
  const seed = seedDetailsTable();

  it.each([[[]], [[["", ""], [" "]]]])(
    "gets the predefined names and the change (%j)",
    (table: Cell[][]) => {
      expect(planDetailOp(table, setValue("Phone", "007"))).toEqual({
        kind: "create",
        table: seed.map((r) => (r[0] === "Phone" ? ["Phone", "007"] : r)),
      });
      expect(run(table, add("Fax", "1"))).toEqual([...seed, ["Fax", "1"]]);
    },
  );

  it("remembers the row a removal leaves out", () => {
    const plan = planDetailOp([], remove("Phone"));
    expect(plan).toMatchObject({
      kind: "create",
      table: seed.filter((r) => r[0] !== "Phone"),
      removed: { row: 3, name: "Phone", copies: 1 },
    });
  });

  it("is not created by a change that finds no row or writes nothing", () => {
    expect(fails([], setValue("Fax", "1"))[0]).toBe("RowNotFound");
    none([], setValue("Phone", ""), FIRST_TRY);
  });

  it("stays empty when only the header is left", () => {
    expect(run([HEAD], add("Fax", "1"))).toEqual([HEAD, ["Fax", "1"]]);
  });
});
