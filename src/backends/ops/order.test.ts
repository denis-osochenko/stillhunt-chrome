import { describe, expect, it } from "vitest";
import { applyOrder, reorderDocument } from "./order";
import type { TrackerDocument } from "./table-ops";

describe("applyOrder", () => {
  it("returns a new array in the desired order", () => {
    const rows = ["a", "b", "c", "d"];
    const ordered = applyOrder(rows, [2, 0, 3, 1]);
    expect(ordered).toEqual(["c", "a", "d", "b"]);
    expect(ordered).not.toBe(rows);
    expect(rows).toEqual(["a", "b", "c", "d"]);
  });

  it("throws when an order index is out of range", () => {
    expect(() => applyOrder(["a", "b"], [0, 2])).toThrow(Error);
    expect(() => applyOrder(["a", "b"], [-1])).toThrow(Error);
  });
});

describe("reorderDocument", () => {
  it("moves formula and typed marks with their rows", () => {
    const doc = {
      tables: {
        main: [
          ["Company", "Title"],
          ["b", "=x"],
          ["a", "7"],
          ["c", "plain"],
        ],
        statuses: [],
        settings: [],
        categories: [],
      },
      rules: [],
      formulas: new Set(["1:1"]),
      typed: new Map([["2:1", "7"]]),
    } as unknown as TrackerDocument;
    const next = reorderDocument(doc, [1, 0, 2]);
    expect(next.tables.main).toEqual([
      ["Company", "Title"],
      ["a", "7"],
      ["b", "=x"],
      ["c", "plain"],
    ]);
    // The formula row "b" moves from row 1 to row 2; the typed row "a" moves from row 2 to row 1.
    expect(next.formulas).toEqual(new Set(["2:1"]));
    expect(next.typed).toEqual(new Map([["1:1", "7"]]));
    expect(doc.tables.main[1]).toEqual(["b", "=x"]);
  });
});
