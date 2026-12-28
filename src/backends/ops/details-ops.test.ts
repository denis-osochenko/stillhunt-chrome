import { describe, expect, it } from "vitest";
import { seedDetailsTable } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { TrackerError, type TrackerErrorCode } from "@/errors";
import { must } from "@@/test/helpers/must";
import { changeDetails } from "./details-ops";

/** A tab edited by hand: an extra column, a row without a name, a repeated name. */
const byHand = (): Cell[][] => [
  ["Name", "Value", "Where"],
  ["Phone", "+48 555 010 199", "mobile"],
  ["", "left over", "ignored"],
  ["GitHub", "https://github.example/alex"],
  ["github", "a repeat", "ignored too"],
  ["Website", ""],
];

function refused(fn: () => unknown, code: TrackerErrorCode): string {
  let caught: unknown;
  try {
    fn();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(TrackerError);
  expect((caught as TrackerError).code).toBe(code);
  return (caught as TrackerError).message;
}

describe("changeDetails on a stored tab", () => {
  it("a new value writes that one cell of the row that has the name", () => {
    const stored = byHand();
    const edit = changeDetails(stored, {
      kind: "value",
      name: "website",
      value: " https://alex.example ",
    });
    expect(edit.seeded).toBe(false);
    expect(edit.steps).toEqual([
      { type: "write", row: 5, column: 1, cells: ["https://alex.example"] },
    ]);
    expect(edit.table[5]).toEqual(["Website", "https://alex.example"]);
    expect(stored).toEqual(byHand()); // the input is never mutated
  });

  it("a new name writes that one name cell", () => {
    const edit = changeDetails(byHand(), {
      kind: "rename",
      name: "Phone",
      to: " Mobile ",
    });
    expect(edit.steps).toEqual([
      { type: "write", row: 1, column: 0, cells: ["Mobile"] },
    ]);
    expect(edit.table[1]).toEqual(["Mobile", "+48 555 010 199", "mobile"]);
  });

  it.each([
    ["value", { kind: "value", name: "Phone", value: "+48 555 010 199 " }],
    ["name", { kind: "rename", name: "Phone", to: "Phone" }],
  ] as const)("an unchanged %s writes nothing", (_, change) => {
    expect(changeDetails(byHand(), change).steps).toEqual([]);
  });

  it("a rename may change only the case of its own name", () => {
    const edit = changeDetails(byHand(), {
      kind: "rename",
      name: "Phone",
      to: "PHONE",
    });
    expect(edit.steps).toEqual([
      { type: "write", row: 1, column: 0, cells: ["PHONE"] },
    ]);
  });

  it("a new detail goes after the last row that holds anything", () => {
    const stored = [...byHand(), ["", "", ""], []];
    const edit = changeDetails(stored, {
      kind: "add",
      name: "Portfolio",
      value: "",
    });
    expect(edit.steps).toEqual([
      { type: "write", row: 6, column: 0, cells: ["Portfolio", ""] },
    ]);
    expect(edit.table[6]?.slice(0, 2)).toEqual(["Portfolio", ""]);
  });

  it("a new detail on a header-only tab goes to row 2", () => {
    const edit = changeDetails([["Name", "Value"]], {
      kind: "add",
      name: "Portfolio",
      value: "x",
    });
    expect(edit.seeded).toBe(false);
    expect(edit.steps).toEqual([
      { type: "write", row: 1, column: 0, cells: ["Portfolio", "x"] },
    ]);
  });

  it("removing takes the row out and returns it whole, extra cells included", () => {
    const edit = changeDetails(byHand(), { kind: "remove", name: "PHONE" });
    expect(edit.steps).toEqual([{ type: "deleteRow", row: 1 }]);
    expect(edit.removed).toEqual({
      row: 1,
      cells: ["Phone", "+48 555 010 199", "mobile"],
    });
    expect(edit.table).toEqual(byHand().filter((_, i) => i !== 1));
  });

  it("restoring puts the removed row back in its place with every cell", () => {
    const removed = changeDetails(byHand(), { kind: "remove", name: "Phone" });
    const back = changeDetails(removed.table, {
      kind: "restore",
      ...(removed.removed as { row: number; cells: Cell[] }),
    });
    expect(back.steps).toEqual([
      { type: "insertRow", row: 1 },
      {
        type: "write",
        row: 1,
        column: 0,
        cells: ["Phone", "+48 555 010 199", "mobile"],
      },
    ]);
    expect(back.table).toEqual(byHand());
  });

  it("restoring into a tab that got shorter appends after its last row", () => {
    const back = changeDetails(
      [["Name", "Value"], ["Email", "a@example.test"], []],
      { kind: "restore", row: 9, cells: ["Phone", "1"] },
    );
    expect(back.steps[0]).toEqual({ type: "insertRow", row: 2 });
    expect(back.table).toEqual([
      ["Name", "Value"],
      ["Email", "a@example.test"],
      ["Phone", "1"],
      [],
    ]);
  });

  it("keeps values as text: a leading plus or zero, an equals sign, a number, a date", () => {
    for (const value of ["+48 555", "0048", "=1+1", "12345", "2026-01-05"]) {
      const edit = changeDetails(byHand(), {
        kind: "value",
        name: "Website",
        value,
      });
      expect(edit.steps).toEqual([
        { type: "write", row: 5, column: 1, cells: [value] },
      ]);
      expect(typeof edit.table[5]?.[1]).toBe("string");
    }
  });

  it("turns a value pasted with line breaks into one line", () => {
    const edit = changeDetails(byHand(), {
      kind: "value",
      name: "Website",
      value: "a\nb",
    });
    expect(edit.table[5]?.[1]).toBe("a b");
  });
});

describe("changeDetails refusals", () => {
  it.each([
    ["value", { kind: "value", name: "Email", value: "x" }],
    ["rename", { kind: "rename", name: "Email", to: "Mail" }],
    ["remove", { kind: "remove", name: "Email" }],
  ] as const)(
    "a %s of a name no row has is RowNotFound with the PRD's words",
    (_, change) => {
      expect(
        refused(() => changeDetails(byHand(), change), "RowNotFound"),
      ).toBe("“Email” is no longer in your sheet.");
    },
  );

  it("a rename or an add to a name another row has is Duplicate", () => {
    expect(
      refused(
        () =>
          changeDetails(byHand(), {
            kind: "rename",
            name: "Phone",
            to: " GITHUB ",
          }),
        "Duplicate",
      ),
    ).toBe("“GITHUB” is already in the list.");
    refused(
      () => changeDetails(byHand(), { kind: "add", name: "PHONE", value: "" }),
      "Duplicate",
    );
    refused(
      () =>
        changeDetails(byHand(), {
          kind: "restore",
          row: 2,
          cells: ["phone", "1"],
        }),
      "Duplicate",
    );
  });

  it("an empty or over-long name, and an over-long value, are SchemaInvalid", () => {
    expect(
      refused(
        () => changeDetails(byHand(), { kind: "add", name: " ", value: "v" }),
        "SchemaInvalid",
      ),
    ).toBe("Give this detail a name.");
    refused(
      () => changeDetails(byHand(), { kind: "rename", name: "Phone", to: "" }),
      "SchemaInvalid",
    );
    refused(
      () =>
        changeDetails(byHand(), {
          kind: "add",
          name: "x".repeat(41),
          value: "",
        }),
      "SchemaInvalid",
    );
    refused(
      () =>
        changeDetails(byHand(), {
          kind: "value",
          name: "Phone",
          value: "x".repeat(501),
        }),
      "SchemaInvalid",
    );
    refused(
      () => changeDetails(byHand(), { kind: "restore", row: 1, cells: [""] }),
      "SchemaInvalid",
    );
  });
});

describe("changeDetails on a missing or blank tab", () => {
  it.each([
    ["missing", undefined],
    ["blank", [[""], []]],
  ])(
    "a %s tab is seeded with the predefined names and the change",
    (_, tab) => {
      const edit = changeDetails(tab, {
        kind: "value",
        name: "Phone",
        value: "+48 555",
      });
      expect(edit.seeded).toBe(true);
      expect(edit.steps).toEqual([]);
      const want = seedDetailsTable();
      (want[3] as string[])[1] = "+48 555";
      expect(edit.table).toEqual(want);
    },
  );

  it("the first change may add, rename or remove a predefined name", () => {
    expect(
      changeDetails(undefined, { kind: "add", name: "Portfolio", value: "p" })
        .table,
    ).toEqual([...seedDetailsTable(), ["Portfolio", "p"]]);
    expect(
      changeDetails(undefined, { kind: "rename", name: "Email", to: "Mail" })
        .table[2],
    ).toEqual(["Mail", ""]);
    const removed = changeDetails(undefined, { kind: "remove", name: "Email" });
    expect(removed.table).toEqual(
      seedDetailsTable().filter((r) => r[0] !== "Email"),
    );
    expect(removed.removed).toEqual({ row: 2, cells: ["Email", ""] });
  });

  it("a header-only tab is not seeded: the user removed every detail", () => {
    const edit = changeDetails([["Name", "Value"]], {
      kind: "add",
      name: "Phone",
      value: "",
    });
    expect(edit.seeded).toBe(false);
    expect(edit.table).toEqual([
      ["Name", "Value"],
      ["Phone", ""],
    ]);
  });
});

describe("a tab with a repeated name (the first row counts, the other is ignored)", () => {
  const repeated = (): Cell[][] => [
    ["Name", "Value"],
    ["GitHub", "first"],
    ["Email", "e"],
    ["github", "second"],
  ];

  it("Undo puts the removed first row back above its ignored repeat", () => {
    const gone = changeDetails(repeated(), { kind: "remove", name: "GitHub" });
    const back = changeDetails(gone.table, {
      kind: "restore",
      ...must(gone.removed),
    });
    expect(back.table).toEqual(repeated());
    expect(back.steps[0]).toEqual({ type: "insertRow", row: 1 });
  });
  it("still refuses to put a row back below a row that has its name", () => {
    expect(() =>
      changeDetails(repeated(), {
        kind: "restore",
        row: 3,
        cells: ["GITHUB", "x"],
      }),
    ).toThrow("“GITHUB” is already in the list.");
  });
  it("renames the first row to another casing of its own name", () => {
    const edit = changeDetails(repeated(), {
      kind: "rename",
      name: "GitHub",
      to: "Github",
    });
    expect(edit.steps).toEqual([
      { type: "write", row: 1, column: 0, cells: ["Github"] },
    ]);
    expect(edit.table[3]).toEqual(["github", "second"]);
  });
  it("still refuses a name that another counting row has", () => {
    expect(() =>
      changeDetails(repeated(), {
        kind: "rename",
        name: "Email",
        to: "GITHUB",
      }),
    ).toThrow("“GITHUB” is already in the list.");
    expect(() =>
      changeDetails(repeated(), { kind: "add", name: "github ", value: "" }),
    ).toThrow("“github” is already in the list.");
  });
});
