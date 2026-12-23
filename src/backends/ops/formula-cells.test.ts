import { describe, expect, it } from "vitest";
import { categoriesTable } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import { typedCells, withFormulas, withTyped } from "./formula-cells";
import { parseDocument, type TrackerDocument } from "./table-ops";

function doc(formulas?: string[]): TrackerDocument {
  return {
    tables: {
      main: [
        ["Company", "Title", "Status", "Foo", "Foo"],
        ["Acme", "Eng", "", "a", "b"],
        ["Globex", "Dev", "", "c", "d"],
      ],
      statuses: statusesTable(SEED_LABELS),
      settings: settingsTable({ statusMode: "single" }),
      categories: categoriesTable([]),
    },
    rules: [],
    ...(formulas ? { formulas: new Set(formulas) } : {}),
  };
}

describe("withFormulas", () => {
  it("lists header names per row", () => {
    const d = doc(["1:0", "1:4", "9:1"]);
    const rows = withFormulas(d, parseDocument(d).rows);
    expect(rows[0]?.formulas).toEqual(["Company", "Foo (2)"]);
    expect(rows[1]).not.toHaveProperty("formulas");
  });

  it("lists names in sheet order for every row, whatever the set order", () => {
    const d = doc(["2:4", "2:1", "1:3", "1:0", "2:0"]);
    const rows = withFormulas(d, parseDocument(d).rows);
    expect(rows[0]?.formulas).toEqual(["Company", "Foo"]);
    expect(rows[1]?.formulas).toEqual(["Company", "Title", "Foo (2)"]);
  });

  it("leaves rows untouched when there are no formulas", () => {
    for (const d of [doc(), doc([])]) {
      const rows = withFormulas(d, parseDocument(d).rows);
      expect(rows.every((r) => !("formulas" in r))).toBe(true);
    }
  });
});

describe("typedCells", () => {
  it("marks numbers and booleans in user columns only, data rows only", () => {
    const main = [
      ["Company", "Title", "Status", "Updated on", "Foo", "Foo", "Bar"],
      ["Acme", 5, 7, 46372, 46372, "text", true],
      ["Globex", "Dev", "", "", "", 0, null],
    ];
    expect([...typedCells(main)]).toEqual([
      ["1:4", "46372"],
      ["1:6", "true"],
      ["2:5", "0"],
    ]);
  });

  it("gives the text a cell shows instead of its raw value, when that text is known", () => {
    const main = [
      ["Company", "Title", "Status", "Foo"],
      ["Acme", "Eng", "", 46100],
    ];
    expect([...typedCells(main, new Map([["1:3", "2026-03-19"]]))]).toEqual([
      ["1:3", "2026-03-19"],
    ]);
  });

  it("is empty without user columns", () => {
    expect(
      typedCells([
        ["Company", "Title"],
        ["A", 1],
      ]).size,
    ).toBe(0);
  });
});

describe("withTyped", () => {
  it("sets typed names and the display text in extra, sheet order", () => {
    const d = {
      ...doc(),
      typed: new Map([
        ["1:4", "b"],
        ["1:3", " a "],
      ]),
    };
    const rows = withTyped(d, parseDocument(d).rows);
    expect(rows[0]?.typed).toEqual(["Foo", "Foo (2)"]);
    expect(rows[0]?.extra).toEqual({ Foo: "a", "Foo (2)": "b" });
    expect(rows[1]).not.toHaveProperty("typed");
  });

  it("keeps rows without marks as they are", () => {
    const d = doc();
    const rows = parseDocument(d).rows;
    expect(withTyped(d, rows)).toBe(rows);
  });
});
