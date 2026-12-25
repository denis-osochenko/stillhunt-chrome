import { describe, expect, it } from "vitest";
import { MAX_ROW } from "./a1";
import { RowMap } from "./row-map";

const area = (r1: number, r2: number) => ({ r1, c1: 1, r2, c2: 3 });

describe("row-map RowMap", () => {
  it("moves nothing without an order", () => {
    const map = new RowMap(5);
    expect(map.moves).toBe(false);
    expect([1, 2, 5, 6, 99].map((r) => map.row(r))).toEqual([1, 2, 5, 6, 99]);
  });

  it("sends each job to its place and leaves the header and the rows below", () => {
    const map = new RowMap(4, [4, 2, 3]);
    expect(map.moves).toBe(true);
    expect([1, 2, 3, 4, 5].map((r) => map.row(r))).toEqual([1, 3, 4, 2, 5]);
  });

  it("moves the rows below down when a new job needs the room", () => {
    const map = new RowMap(3, ["new", 3, 2], 1);
    expect([1, 2, 3, 4, 9].map((r) => map.row(r))).toEqual([1, 4, 3, 5, 10]);
    expect(map.lastAfter).toBe(4);
  });

  it("keeps an area over every job, and grows it when it ended at the last one", () => {
    const map = new RowMap(3, ["new", 2, 3]);
    expect(map.area(2, 3)).toEqual({ r1: 2, r2: 4 });
    expect(map.area(1, 3)).toEqual({ r1: 1, r2: 4 });
    expect(map.area(2, 100)).toEqual({ r1: 2, r2: 100 });
    expect(map.area(1, MAX_ROW)).toEqual({ r1: 1, r2: MAX_ROW });
    expect(new RowMap(3, ["new", 2, 3], 1).area(2, 100)).toEqual({
      r1: 2,
      r2: 101,
    });
  });

  it("follows one row, keeps the header, moves areas below, splits the rest", () => {
    const map = new RowMap(4, ["new", 4, 2, 3], 1);
    expect(map.area(4, 4)).toEqual({ r1: 3, r2: 3 });
    expect(map.area(1, 1)).toEqual({ r1: 1, r2: 1 });
    expect(map.area(6, 8)).toEqual({ r1: 7, r2: 9 });
    expect(map.area(2, 3)).toBe("split");
    expect(map.area(1, 3)).toBe("split");
    expect(map.area(3, 4)).toBe("split");
    expect(map.area(4, 9)).toBe("split");
  });

  it("splits cell areas into where their rows go", () => {
    const map = new RowMap(5, [5, 2, 4, 3]);
    expect(map.cells([area(2, 3)])).toEqual([area(3, 3), area(5, 5)]);
    expect(map.cells([area(1, 2)])).toEqual([area(1, 1), area(3, 3)]);
    expect(map.cells([area(5, 5)])).toEqual([area(2, 2)]);
    expect(map.cells([area(4, MAX_ROW)])).toEqual([
      area(2, 2),
      area(4, 4),
      area(6, MAX_ROW),
    ]);
    expect(map.cells([area(3, 9)])).toEqual([area(2, 2), area(4, 9)]);
  });

  it("handles a sheet without jobs", () => {
    const map = new RowMap(1, ["new"]);
    expect(map.lastAfter).toBe(2);
    expect(map.area(2, 50)).toEqual({ r1: 2, r2: 50 });
    expect(map.area(1, 50)).toEqual({ r1: 1, r2: 50 });
  });
});
