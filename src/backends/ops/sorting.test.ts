import { describe, expect, it } from "vitest";
import { baseTables } from "@@/test/contracts/backend/harness";
import { finalRowNumber, orderOf, sortedDocument } from "./sorting";
import type { TrackerDocument } from "./table-ops";

function doc(): TrackerDocument {
  const t = baseTables();
  const [header, saved, applied, tech] = t.main;
  return {
    tables: {
      main: [header, tech, saved, applied] as TrackerDocument["tables"]["main"],
      statuses: t.statuses ?? [],
      categories: t.categories ?? [],
      settings: t.settings ?? [],
    },
    rules: [],
    formulas: new Set(["1:5", "0:6"]),
    typed: new Map([["2:6", "7"]]),
  };
}

describe("sorting a document", () => {
  it("orders by the seed when the side tabs are blank", () => {
    const d = doc();
    d.tables.statuses = [];
    d.tables.categories = [];
    expect(orderOf(d)).toEqual([1, 2, 0]);
  });

  it("moves formula and typed cells with their rows and leaves the header", () => {
    const d = doc();
    const order = orderOf(d) as number[];
    const next = sortedDocument(d, order);
    expect(next.tables.main.map((r) => r[0])).toEqual([
      "Company",
      "Globex",
      "Acme",
      "Initech",
    ]);
    expect([...(next.formulas ?? [])]).toEqual(["3:5", "0:6"]);
    expect([...(next.typed ?? [])]).toEqual([["1:6", "7"]]);
    expect(orderOf(next)).toBeNull();
  });

  it("gives a row's number after the sort", () => {
    expect(finalRowNumber(2, [1, 2, 0])).toBe(4);
    expect(finalRowNumber(2, null)).toBe(2);
    expect(finalRowNumber(9, [1, 0])).toBe(9);
  });
});
