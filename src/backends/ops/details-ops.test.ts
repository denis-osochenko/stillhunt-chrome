import { describe, expect, it } from "vitest";
import type { DetailChange, RemovedDetail } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";
import {
  applyDetailPlan,
  planDetailChange,
  removedBy,
  type DetailPlan,
} from "./details-ops";

/** Two ignored rows and an extra column. */
const TABLE: Cell[][] = [
  ["Name", "Value", "Note"],
  ["Phone", "+48", "mobile"],
  ["", "loose", "kept"],
  ["GitHub", "gh", 7],
  ["github", "second", ""],
  ["Email", "a@b"],
];
const refused = (change: DetailChange, table = TABLE): TrackerError => {
  try {
    planDetailChange(table, change);
  } catch (e) {
    return e as TrackerError;
  }
  throw new Error("expected a refusal");
};
const removal = (table: Cell[][], name: string): RemovedDetail => {
  const r = removedBy(planDetailChange(table, { kind: "remove", name }));
  if (r === null) throw new Error("nothing was removed");
  return r;
};
const run = (table: Cell[][], change: DetailChange): Cell[][] =>
  applyDetailPlan(table, planDetailChange(table, change));

describe("planDetailChange", () => {
  it("setValue and rename are one cell of the row that counts", () => {
    expect(
      planDetailChange(TABLE, {
        kind: "setValue",
        name: " GITHUB",
        value: " new ",
      }),
    ).toEqual({ kind: "cell", row: 3, column: 1, value: "new" });
    expect(
      planDetailChange(TABLE, {
        kind: "rename",
        name: "Phone",
        to: " Mobile ",
      }),
    ).toEqual({ kind: "cell", row: 1, column: 0, value: "Mobile" });
  });

  it("a detail may take another spelling of its own name", () => {
    expect(
      planDetailChange(TABLE, { kind: "rename", name: "GitHub", to: "GITHUB" }),
    ).toMatchObject({ kind: "cell", value: "GITHUB" });
  });

  it("writes nothing when the cell already holds the text", () => {
    expect(
      planDetailChange(TABLE, {
        kind: "setValue",
        name: "Phone",
        value: "+48",
      }),
    ).toEqual({ kind: "none" });
  });

  it("turns a stored number into text even when it reads the same", () => {
    const table: Cell[][] = [
      ["Name", "Value"],
      ["Phone", 48555],
    ];
    expect(
      planDetailChange(table, {
        kind: "setValue",
        name: "Phone",
        value: "48555",
      }),
    ).toMatchObject({ kind: "cell", value: "48555" });
  });

  it("add goes after the last row that holds anything", () => {
    expect(
      planDetailChange([...TABLE, ["", "", "tail"]], {
        kind: "add",
        name: " Portfolio ",
        value: "=1+1",
      }),
    ).toEqual({
      kind: "insert",
      row: 7,
      cells: ["Portfolio", "=1+1"],
      columns: { name: 0, value: 1 },
    });
  });

  it("add writes into the columns the header names", () => {
    expect(
      planDetailChange(
        [
          ["Note", "Value", "x", "Name"],
          ["", "", "", "A"],
        ],
        {
          kind: "add",
          name: "B",
          value: "v",
        },
      ),
    ).toMatchObject({ cells: [null, "v", null, "B"] });
  });

  it("refuses an empty, used or long name and a long value", () => {
    expect(refused({ kind: "add", name: "gitHUB", value: "x" })).toMatchObject({
      code: "Duplicate",
      message: "“GitHub” is already in the list.",
    });
    expect(
      refused({ kind: "rename", name: "Phone", to: "Email" }),
    ).toMatchObject({ code: "Duplicate" });
    expect(refused({ kind: "rename", name: "Phone", to: "  " })).toMatchObject({
      code: "SchemaInvalid",
      message: "Give this detail a name.",
    });
    expect(refused({ kind: "add", name: "x".repeat(41), value: "" }).code).toBe(
      "SchemaInvalid",
    );
    expect(
      refused({ kind: "setValue", name: "Phone", value: "x".repeat(501) }).code,
    ).toBe("SchemaInvalid");
  });

  it("refuses a change of a detail that is gone", () => {
    for (const change of [
      { kind: "setValue", name: "Website", value: "x" },
      { kind: "rename", name: "Website", to: "x" },
      { kind: "remove", name: "Website" },
    ] as const)
      expect(refused(change)).toMatchObject({
        code: "RowNotFound",
        message: "“Website” is no longer in your sheet.",
      });
  });

  /** The change as it was sent, and the table with it made. */
  const sentOf = (change: DetailChange, table = TABLE) => ({
    sent: { removed: removedBy(planDetailChange(table, change)) },
    after: run(table, change),
  });

  it.each([
    { kind: "add", name: "X", value: "1" },
    { kind: "rename", name: "Phone", to: "Tel" },
    { kind: "rename", name: "GitHub", to: "GH" }, // a second "github" shows now
    { kind: "rename", name: "Phone", to: "PHONE" },
    { kind: "setValue", name: "Phone", value: "9" },
    { kind: "remove", name: "Phone" },
    { kind: "remove", name: "GitHub" }, // a second "github" shows now
  ] as const)(
    "%o that was sent and is in the sheet is not made again",
    (change) => {
      const { sent, after } = sentOf(change);
      const plan = planDetailChange(after, change, sent);
      expect(plan.kind).toBe("none");
      expect(removedBy(plan)).toEqual(sent.removed);
    },
  );

  it.each([
    { kind: "add", name: "X", value: "1" },
    { kind: "rename", name: "Phone", to: "Tel" },
    { kind: "rename", name: "Phone", to: "PHONE" },
    { kind: "remove", name: "GitHub" },
  ] as const)("%o that did not reach the sheet is made", (change) => {
    const { sent } = sentOf(change);
    expect(planDetailChange(TABLE, change, sent)).toEqual(
      planDetailChange(TABLE, change),
    );
  });

  it("a removal that did not reach the sheet is made although the value changed since", () => {
    const change = { kind: "remove", name: "Phone" } as const;
    const { sent } = sentOf(change);
    const edited = run(TABLE, { kind: "setValue", name: "Phone", value: "9" });
    expect(planDetailChange(edited, change, sent)).toMatchObject({
      kind: "delete",
      removed: { value: "9" },
    });
  });

  it("only a change that was sent may take what is there for its own work", () => {
    const add = { kind: "add", name: "Phone", value: "+48" } as const;
    expect(refused(add).code).toBe("Duplicate");
    expect(() =>
      planDetailChange(TABLE, { ...add, value: "other" }, { removed: null }),
    ).toThrow("already in the list");
    expect(() =>
      planDetailChange(
        TABLE,
        { kind: "rename", name: "A", to: "B" },
        { removed: null },
      ),
    ).toThrow("no longer in your sheet");
  });
});

describe("remove and restore", () => {
  it("give the same rows back, extra cells and ignored rows included", () => {
    for (const name of ["Phone", "GitHub", "Email"]) {
      const removed = removal(TABLE, name);
      const after = run(TABLE, { kind: "remove", name });
      expect(after).toHaveLength(TABLE.length - 1);
      const back = run(after, { kind: "restore", removed });
      expect(back.map((r) => r.map((c) => c ?? ""))).toEqual(TABLE);
    }
  });

  it("keeps the place by the detail above when rows moved meanwhile", () => {
    const removed = removal(TABLE, "GitHub");
    expect(removed).toMatchObject({
      after: "Phone",
      gap: 2,
      cells: [null, null, 7],
    });
    const moved: Cell[][] = [
      ["Name", "Value"],
      ["New", ""],
      ["Phone", ""],
      ["", "loose"],
      ["Email", ""],
    ];
    expect(planDetailChange(moved, { kind: "restore", removed })).toMatchObject(
      { kind: "insert", row: 4 },
    );
  });

  it("goes last when the detail above is gone", () => {
    const removed = removal(TABLE, "GitHub");
    const rowIn = (table: Cell[][]) =>
      (
        planDetailChange(table, { kind: "restore", removed }) as Extract<
          DetailPlan,
          { kind: "insert" }
        >
      ).row;
    expect(rowIn([["Name", "Value"], ["A"], ["B"]])).toBe(3);
    // Rows between them that are blank now are not in the table.
    expect(rowIn([["Name", "Value"], ["Phone"]])).toBe(3);
  });

  it("keeps the blank rows above the last detail", () => {
    const table: Cell[][] = [["Name", "Value"], ["A", "1"], [], [], ["B", "2"]];
    const removed = removal(table, "B");
    const back = run(table.slice(0, 2), { kind: "restore", removed });
    expect(back).toEqual(table);
  });

  it("puts a detail back above the ignored rows of its name", () => {
    const removed = removal(TABLE, "GitHub");
    expect(removed.repeats).toBe(1);
    expect(removal(TABLE, "Phone")).not.toHaveProperty("repeats");
    const same = TABLE.map((r) => (r[0] === "github" ? ["github", "gh"] : r));
    const after = run(same, { kind: "remove", name: "GitHub" });
    expect(run(after, { kind: "restore", removed })).toHaveLength(same.length);
  });

  it("refuses to add a second row for a detail typed in again by hand", () => {
    const removed = removal(TABLE, "Phone");
    const after = [
      ...run(TABLE, { kind: "remove", name: "Phone" }),
      ["phone", "+1"],
    ];
    expect(refused({ kind: "restore", removed }, after)).toMatchObject({
      code: "Duplicate",
      message: "“phone” is already in the list.",
    });
  });

  it("restoring twice writes once", () => {
    const change = {
      kind: "restore",
      removed: removal(TABLE, "GitHub"),
    } as const;
    const back = run(run(TABLE, { kind: "remove", name: "GitHub" }), change);
    expect(planDetailChange(back, change)).toEqual({ kind: "none" });
  });
});

describe("a missing or blank tab", () => {
  it("is written whole, with the predefined names and the change", () => {
    for (const table of [[], [["", ""], []]] as Cell[][][]) {
      const plan = planDetailChange(table, {
        kind: "setValue",
        name: "Phone",
        value: "+48",
      });
      expect(plan).toEqual({
        kind: "seed",
        table: [
          ["Name", "Value"],
          ["Full name", ""],
          ["Email", ""],
          ["Phone", "+48"],
          ["LinkedIn", ""],
          ["GitHub", ""],
          ["Website", ""],
        ],
      });
    }
  });

  it("a removal seeds the others and can be undone", () => {
    const plan = planDetailChange([], { kind: "remove", name: "GitHub" });
    expect(plan.kind).toBe("seed");
    expect(removedBy(plan)).toMatchObject({
      name: "GitHub",
      after: "LinkedIn",
    });
    expect(applyDetailPlan([], plan).map((r) => r[0])).not.toContain("GitHub");
  });

  it("restoring a predefined detail into it does not list it twice", () => {
    const removed = { ...removal(TABLE, "GitHub"), after: null };
    const rows = run([], { kind: "restore", removed });
    expect(rows.filter((r) => r[0] === "GitHub")).toEqual([["GitHub", "gh"]]);
  });

  it("a header-only tab is not seeded", () => {
    expect(
      run([["Name", "Value"]], { kind: "add", name: "A", value: "1" }),
    ).toEqual([
      ["Name", "Value"],
      ["A", "1"],
    ]);
  });
});
