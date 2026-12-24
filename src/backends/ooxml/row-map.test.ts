import { describe, expect, it } from "vitest";
import { MAX_ROW, mapRange, mapRow, splitRanges, type RowMap } from "./row-map";

/** Jobs in rows 2 to 5. */
const sort: RowMap = { last: 5, order: [5, 2, 3, 4] };
const insertFirst: RowMap = { last: 5, order: [null, 2, 3, 4, 5] };
const insertLast: RowMap = { last: 5, order: [2, 3, 4, 5, null] };
const empty: RowMap = { last: 1, order: [null] };
const one: RowMap = { last: 2, order: [null, 2] };

const range = (map: RowMap, a: number, b: number) => {
  const r = mapRange(map, a, b);
  return r === "split" ? r : r.rows;
};

describe("row map", () => {
  it("moves a row with its job, and rows below the jobs with an insert", () => {
    expect([1, 2, 5, 6].map((r) => mapRow(sort, r))).toEqual([1, 3, 2, 6]);
    expect([1, 2, 5, 6].map((r) => mapRow(insertFirst, r))).toEqual([
      1, 3, 6, 7,
    ]);
    expect(mapRow(empty, 2)).toBe(3);
  });

  it.each([
    ["the header only", sort, 1, 1, [1, 1]],
    ["one job", sort, 5, 5, [2, 2]],
    ["the only job", one, 2, 2, [3, 3]],
    ["all jobs", sort, 2, 5, [2, 5]],
    ["all jobs from the header", sort, 1, 5, [1, 5]],
    ["all jobs, the new one first", insertFirst, 2, 5, [2, 6]],
    ["all jobs, the new one last", insertLast, 2, 5, [2, 6]],
    ["more than all jobs", insertLast, 2, 100, [2, 101]],
    ["the whole column", insertFirst, 2, MAX_ROW, [2, MAX_ROW]],
    ["no jobs", empty, 2, 100, [2, 101]],
    ["below the jobs", insertFirst, 6, 8, [7, 9]],
    ["below the jobs, no insert", sort, 6, 8, [6, 8]],
    ["some jobs", sort, 2, 4, "split"],
    ["some jobs and below", sort, 3, 100, "split"],
    ["some jobs, on an insert", insertLast, 3, 5, "split"],
  ] as const)("maps %s", (_, map, a, b, expected) => {
    expect(range(map, a, b)).toEqual(expected);
  });

  it("lists the new rows of a split range", () => {
    expect(splitRanges(sort, 2, 4)).toEqual([[3, 5]]);
    expect(splitRanges(sort, 4, 5)).toEqual([
      [2, 2],
      [5, 5],
    ]);
    expect(splitRanges(insertFirst, 4, 10)).toEqual([[5, 11]]);
    expect(splitRanges(insertLast, 3, 100)).toEqual([
      [3, 5],
      [7, 101],
    ]);
  });
});
