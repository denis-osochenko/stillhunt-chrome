import { describe, expect, it } from "vitest";
import { categoriesTable } from "../tracker/categories";
import { SEED_LABELS } from "../tracker/labels";
import { settingsTable, statusesTable } from "../tracker/tabs";
import { withFormulas } from "./formula-cells";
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

  it("leaves rows untouched when there are no formulas", () => {
    for (const d of [doc(), doc([])]) {
      const rows = withFormulas(d, parseDocument(d).rows);
      expect(rows.every((r) => !("formulas" in r))).toBe(true);
    }
  });
});
