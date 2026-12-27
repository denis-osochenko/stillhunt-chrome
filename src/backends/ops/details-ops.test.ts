import { describe, expect, it } from "vitest";
import {
  NAMELESS,
  NO_TAB,
  detailsTable,
  gone,
  taken,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { applyDetailChange } from "./details-ops";

/** A hand-edited tab: an extra column, ignored rows and a note below the last detail. */
const messy = (): Cell[][] => [
  ["Note", "Name", "Value"],
  ["mine", "Email", "a@b.c"],
  ["nameless", "", "lost"],
  ["", " GitHub ", "g"],
  ["repeat", "email", "second"],
  [],
  ["a note of my own"],
];

const set = (
  name: string,
  field: "name" | "value",
  text: string,
): DetailChange => ({ kind: "set", name, field, text });
const add = (name: string, value = ""): DetailChange => ({
  kind: "add",
  name,
  value,
});
const remove = (name: string): DetailChange => ({
  kind: "remove",
  name,
  undoId: "u",
});
const restore = (row: Partial<RemovedDetail> = {}): DetailChange => ({
  kind: "restore",
  row: {
    name: "Phone",
    value: "1",
    position: 1,
    row: 2,
    cells: ["kept", "Phone", "1"],
    ...row,
  },
});

const refused = (code: string, message: string) =>
  expect.objectContaining({ code, message }) as Error;

describe("applyDetailChange: a missing or blank tab", () => {
  it.each([
    ["missing", undefined],
    ["without rows", []],
    ["completely blank", [["", " "], [null]]],
  ])("starts from the predefined names when it is %s", (_case, table) => {
    const r = applyDetailChange(table, set("Phone", "value", "1"));
    const expected = detailsTable();
    expected[3] = ["Phone", "1"];
    expect(r).toEqual({
      table: expected,
      created: true,
      edit: { kind: "cell", row: 3, column: 1, text: "1" },
    });
  });

  it("adds after the predefined names", () => {
    const r = applyDetailChange(undefined, add("Portfolio", "p"));
    expect(r.created).toBe(true);
    expect(r.table).toEqual([...detailsTable(), ["Portfolio", "p"]]);
  });

  it("removes one of the predefined names", () => {
    const r = applyDetailChange(undefined, remove("email"));
    expect(r.edit).toEqual({
      kind: "delete",
      row: 2,
      removed: { name: "Email", value: "", position: 1, row: 2 },
    });
    expect(r.table).toHaveLength(6);
  });

  it("refuses to put a row back", () => {
    for (const table of [undefined, []]) {
      expect(() => applyDetailChange(table, restore())).toThrow(
        refused("SchemaInvalid", NO_TAB),
      );
    }
  });

  it("leaves a header-only tab empty apart from the change", () => {
    const header = [["Name", "Value"]];
    expect(applyDetailChange(header, add("a", "1"))).toEqual({
      table: [...header, ["a", "1"]],
      created: false,
      edit: {
        kind: "append",
        row: 1,
        cells: [
          { column: 0, text: "a" },
          { column: 1, text: "1" },
        ],
      },
    });
    for (const change of [set("Email", "value", "x"), remove("Email")]) {
      expect(() => applyDetailChange(header, change)).toThrow(
        refused("RowNotFound", gone("Email")),
      );
    }
  });
});

describe("applyDetailChange: set", () => {
  it("writes one cell of the first row with the name", () => {
    const r = applyDetailChange(
      messy(),
      set("EMAIL", "value", "  new\nvalue "),
    );
    expect(r.edit).toEqual({
      kind: "cell",
      row: 1,
      column: 2,
      text: "new value",
    });
    const expected = messy();
    expected[1] = ["mine", "Email", "new value"];
    expect(r.table).toEqual(expected);
  });

  it("renames, the case of its own name included", () => {
    expect(
      applyDetailChange(messy(), set("github", "name", "GITHUB")).edit,
    ).toEqual({ kind: "cell", row: 3, column: 1, text: "GITHUB" });
    expect(
      applyDetailChange(messy(), set("GitHub", "name", " Code ")).edit,
    ).toEqual({ kind: "cell", row: 3, column: 1, text: "Code" });
  });

  it("clears a value and pads a short row", () => {
    expect(applyDetailChange(messy(), set("Email", "value", " ")).edit).toEqual(
      { kind: "cell", row: 1, column: 2, text: "" },
    );
    const short = [["Name", "Value"], ["Email"]];
    expect(
      applyDetailChange(short, set("Email", "value", "x")).table[1],
    ).toEqual(["Email", "x"]);
  });

  it.each([
    ["value", "a@b.c"],
    ["name", "Email"],
  ] as const)("does nothing for an equal %s", (field, text) => {
    const r = applyDetailChange(messy(), set("Email", field, text));
    expect(r.edit).toEqual({ kind: "none" });
    expect(r.table).toEqual(messy());
  });

  it.each([
    ["a blank name", " ", "SchemaInvalid", NAMELESS],
    ["another detail's name", "  github ", "Duplicate", taken("GitHub")],
  ])("refuses %s", (_case, text, code, message) => {
    expect(() =>
      applyDetailChange(messy(), set("Email", "name", text)),
    ).toThrow(refused(code, message));
  });

  it("says the name is gone", () => {
    expect(() =>
      applyDetailChange(messy(), set("Phone", "value", "1")),
    ).toThrow(refused("RowNotFound", gone("Phone")));
  });
});

describe("applyDetailChange: add", () => {
  it("writes after the last row that holds anything, never over a note", () => {
    const r = applyDetailChange(messy(), add(" Phone ", " 007 "));
    expect(r.edit).toEqual({
      kind: "append",
      row: 7,
      cells: [
        { column: 1, text: "Phone" },
        { column: 2, text: "007" },
      ],
    });
    expect(r.table).toEqual([...messy(), ["", "Phone", "007"]]);
  });

  it("uses a blank row left at the end", () => {
    const table = [["Name", "Value"], ["a", "1"], ["", ""], []];
    expect(applyDetailChange(table, add("b")).edit).toMatchObject({ row: 2 });
  });

  it("refuses a blank or used name", () => {
    expect(() => applyDetailChange(messy(), add(" "))).toThrow(
      refused("SchemaInvalid", NAMELESS),
    );
    expect(() => applyDetailChange(messy(), add("github"))).toThrow(
      refused("Duplicate", taken("GitHub")),
    );
  });
});

describe("applyDetailChange: remove and restore", () => {
  it("deletes the first row with the name and says where it was", () => {
    const r = applyDetailChange(messy(), remove("github"));
    expect(r.edit).toEqual({
      kind: "delete",
      row: 3,
      removed: { name: "GitHub", value: "g", position: 1, row: 3 },
    });
    const expected = messy();
    expected.splice(3, 1);
    expect(r.table).toEqual(expected);
  });

  it("says the name is gone", () => {
    expect(() => applyDetailChange(messy(), remove("Phone"))).toThrow(
      refused("RowNotFound", gone("Phone")),
    );
  });

  it("inserts the row at its old place, once", () => {
    const first = applyDetailChange(messy(), restore());
    expect(first.edit).toEqual({
      kind: "insert",
      row: 2,
      cells: ["kept", "Phone", "1"],
    });
    expect(first.table).toHaveLength(messy().length + 1);
    expect(first.table[2]).toEqual(["", "Phone", "1"]);
    const again = applyDetailChange(first.table, restore());
    expect(again.edit).toEqual({ kind: "none" });
    expect(again.table).toEqual(first.table);
  });

  it("limits the place to the end of the tab, also when run twice", () => {
    const table = [["Name", "Value"], ["a", "1"], []];
    const first = applyDetailChange(table, restore({ row: 9 }));
    expect(first.edit).toMatchObject({ kind: "insert", row: 2 });
    expect(applyDetailChange(first.table, restore({ row: 9 })).edit).toEqual({
      kind: "none",
    });
  });

  it("never goes above the header", () => {
    const r = applyDetailChange([["Name", "Value"]], restore({ row: 0 }));
    expect(r.edit).toMatchObject({ row: 1 });
  });

  it("does not check for a second row of the name", () => {
    const r = applyDetailChange(
      messy(),
      restore({ name: "Email", value: "third", row: 1 }),
    );
    expect(r.edit).toMatchObject({ kind: "insert", row: 1 });
  });
});

describe("applyDetailChange: the input", () => {
  it.each<[string, DetailChange]>([
    ["set", set("Email", "value", "x")],
    ["add", add("Phone")],
    ["remove", remove("Email")],
    ["restore", restore()],
  ])("is not mutated by %s", (_case, change) => {
    const table = messy();
    applyDetailChange(table, change);
    expect(table).toEqual(messy());
  });
});
