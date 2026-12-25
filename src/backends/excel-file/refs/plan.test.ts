import { describe, expect, it } from "vitest";
import { RowMap } from "./row-map";
import { jobRowsIn, mentions, movedRange } from "./plan";

describe("jobRowsIn", () => {
  it("counts the job rows a span of rows covers", () => {
    expect(jobRowsIn(4, 1, 1)).toBe(0);
    expect(jobRowsIn(4, 1, 2)).toBe(1);
    expect(jobRowsIn(4, 3, 9)).toBe(2);
    expect(jobRowsIn(4, 9, 6)).toBe(0);
  });
});

describe("movedRange", () => {
  it("moves a range that stays one run", () => {
    const map = new RowMap(4, true, [2, 0, 1, 3]);
    expect(
      movedRange(map, {
        from: { row: 5, col: 0 },
        to: { row: 5, col: 2 },
      }),
    ).toEqual({ from: { row: 6, col: 0 }, to: { row: 6, col: 2 } });
  });

  it("returns null for a range whose rows split", () => {
    const map = new RowMap(4, true, [2, 0, 1, 3]);
    expect(
      movedRange(map, { from: { row: 3, col: 0 }, to: { row: 4, col: 0 } }),
    ).toBeNull();
  });
});

describe("mentions", () => {
  it("finds the title plain, escaped and with a doubled quote", () => {
    expect(mentions("<f>Tracker!A1</f>", "Tracker")).toBe(true);
    expect(mentions("<f>'Q&amp;A'!A1</f>", "Q&A")).toBe(true);
    expect(mentions("<f>'Tab''s'!A1</f>", "Tab's")).toBe(true);
    expect(mentions("<f>Other!A1</f>", "Tracker")).toBe(false);
  });
});
