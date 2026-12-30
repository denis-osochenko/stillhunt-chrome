import { describe, expect, it } from "vitest";
import { RowMove } from "./row-move";

// Jobs in rows 2-5; the last one goes to the top.
const sort = RowMove.sort(5, [3, 0, 1, 2]);
const reuse = RowMove.add(5, [4, 0, 1, 2, 3], false);
const room = RowMove.add(5, [4, 0, 1, 2, 3], true);

describe("RowMove", () => {
  it("sends each job row to its place and leaves the others", () => {
    expect([1, 2, 3, 4, 5, 6].map((r) => sort.row(r))).toEqual([
      1, 3, 4, 5, 2, 6,
    ]);
    expect(sort.newLast).toBe(5);
    expect(RowMove.check(5, 5).isNone).toBe(true);
  });

  it("adds a job, moving the rows below only when they are in the way", () => {
    expect(reuse.newRow).toBe(2);
    expect(reuse.row(7)).toBe(7);
    expect(room.row(6)).toBe(7);
    expect(room.newLast).toBe(6);
    expect(RowMove.add(1, null, false).newRow).toBe(2);
  });

  it("keeps a range over all jobs and lets it take in a new one", () => {
    expect(sort.range(2, 5)).toEqual({ r1: 2, r2: 5 });
    expect(reuse.range(2, 5)).toEqual({ r1: 2, r2: 6 });
    expect(reuse.range(1, 5)).toEqual({ r1: 1, r2: 6 });
    expect(reuse.range(2, 100)).toEqual({ r1: 2, r2: 100 });
    expect(room.range(2, 100)).toEqual({ r1: 2, r2: 101 });
    expect(room.range(1, 1_048_576)).toEqual({ r1: 1, r2: 1_048_576 });
  });

  it("follows one row, moves what is below and refuses a part of the jobs", () => {
    expect(sort.range(5, 5)).toEqual({ r1: 2, r2: 2 });
    expect(room.range(8, 9)).toEqual({ r1: 9, r2: 10 });
    expect(sort.range(1, 1)).toEqual({ r1: 1, r2: 1 });
    expect(sort.range(2, 4)).toBeNull();
    expect(sort.range(4, 9)).toBeNull();
  });

  it("keeps ranges of a tracker without jobs", () => {
    const first = RowMove.add(1, null, false);
    expect(first.range(1, 10)).toEqual({ r1: 1, r2: 10 });
    expect(first.range(2, 10)).toEqual({ r1: 2, r2: 10 });
    expect(first.hits(1, 10)).toBe(false);
  });

  it("leaves what floats where it is, also in the row a new job takes", () => {
    expect([5, 6, 7].map((r) => reuse.floating(r))).toEqual([5, 6, 7]);
    expect([5, 6, 7].map((r) => room.floating(r))).toEqual([5, 7, 8]);
  });

  it("counts the rows jobs will grow into when a file is checked", () => {
    const check = RowMove.check(3, 8);
    expect(check.range(2, 3)).toEqual({ r1: 2, r2: 3 });
    expect(check.range(2, 5)).toEqual({ r1: 2, r2: 5 });
    expect(check.range(5, 9)).toBeNull();
    expect(check.range(9, 12)).toEqual({ r1: 9, r2: 12 });
    expect(check.split(5, 9)).toEqual([{ r1: 5, r2: 9 }]);
    // No jobs and no free row: the first one still lands under the header.
    const empty = RowMove.check(1, 1);
    expect(empty.hits(1, 4)).toBe(true);
    expect(empty.hits(1, 1)).toBe(false);
    expect(empty.hits(2, 4)).toBe(false);
  });

  it("treats a list with one job as a list when asked", () => {
    const add = RowMove.add(2, [1, 0], false);
    expect(add.range(2, 2, true)).toEqual({ r1: 2, r2: 3 });
    expect(add.range(2, 2)).toEqual({ r1: 3, r2: 3 });
  });

  it("splits an area over some jobs so that each keeps its part", () => {
    expect(sort.split(2, 3)).toEqual([{ r1: 3, r2: 4 }]);
    expect(sort.split(4, 5)).toEqual([
      { r1: 2, r2: 2 },
      { r1: 5, r2: 5 },
    ]);
    expect(sort.split(1, 3)).toEqual([
      { r1: 1, r2: 1 },
      { r1: 3, r2: 4 },
    ]);
    expect(sort.split(5, 9)).toEqual([
      { r1: 2, r2: 2 },
      { r1: 6, r2: 9 },
    ]);
    expect(RowMove.check(5, 5).split(3, 9)).toEqual([{ r1: 3, r2: 9 }]);
    expect(RowMove.check(5, 5).split(1, 3)).toEqual([{ r1: 1, r2: 3 }]);
  });
});
