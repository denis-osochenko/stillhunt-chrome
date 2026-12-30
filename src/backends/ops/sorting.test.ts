import { describe, expect, it } from "vitest";
import { baseTables } from "@@/test/contracts/backend/harness";
import { finalRowNumber, orderOf } from "./sorting";
import type { TrackerDocument } from "./table-ops";

const doc = (
  over: Partial<TrackerDocument["tables"]> = {},
): TrackerDocument => ({
  tables: {
    statuses: [],
    settings: [],
    categories: [],
    ...baseTables(),
    ...over,
  } as TrackerDocument["tables"],
  rules: [],
});

describe("row order", () => {
  it("is null for sorted rows, also when the side tabs are still blank", () => {
    expect(orderOf(doc())).toBeNull();
    expect(orderOf(doc({ statuses: [], categories: [] }))).toBeNull();
  });

  it("tells where a row ends up", () => {
    const main = baseTables().main;
    const order = orderOf(
      doc({
        main: [main[0] ?? [], main[3] ?? [], main[1] ?? [], main[2] ?? []],
      }),
    );
    expect(order).toEqual([1, 2, 0]);
    expect(finalRowNumber(2, order)).toBe(4);
    expect(finalRowNumber(3, order)).toBe(2);
    expect(finalRowNumber(9, order)).toBe(9);
    expect(finalRowNumber(3, null)).toBe(3);
  });
});
