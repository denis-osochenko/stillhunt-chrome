import { describe, expect, it } from "vitest";
import {
  classifyArea,
  mapArea,
  mapRow,
  newRow,
  type RowMap,
  type RowSpan,
} from "./row-map";

const span = (from: number, to = from): RowSpan => ({ from, to });
/** Jobs in rows 2..10; `reverse` sorts them upside down after an insert or not. */
const map = (inserted: boolean, reverse: boolean, jobEnd = 10): RowMap => {
  const count = jobEnd - 1 + (inserted ? 1 : 0);
  return {
    inserted,
    order: reverse
      ? Array.from({ length: count }, (_, i) => count - 1 - i)
      : null,
    jobEnd,
  };
};
const MAPS = [
  ["nothing", map(false, false)],
  ["insert", map(true, false)],
  ["sort", map(false, true)],
  ["insert and sort", map(true, true)],
] as const;

describe("row map", () => {
  it.each([
    ["columns", null, ["a", "a", "a", "a"]],
    ["single job row", span(3), [3, 4, 9, 9]],
    ["single header", span(1), [1, 1, 1, 1]],
    ["single row below", span(12), [12, 13, 12, 13]],
    ["header", span(1, 1), [1, 1, 1, 1]],
    [
      "covering",
      span(2, 10),
      [
        [2, 10],
        [2, 11],
        [2, 10],
        [2, 11],
      ],
    ],
    [
      "covering with header",
      span(1, 1000),
      [
        [1, 1000],
        [1, 1001],
        [1, 1000],
        [1, 1001],
      ],
    ],
    [
      "below",
      span(11, 12),
      [
        [11, 12],
        [12, 13],
        [11, 12],
        [12, 13],
      ],
    ],
  ])("%s maps by its class", (_, area, expected) => {
    MAPS.forEach(([, m], i) => {
      const e = expected[i];
      const want =
        e === "a"
          ? area
          : typeof e === "number"
            ? span(e)
            : span(...(e as [number, number]));
      expect(mapArea(area, m)).toEqual(want);
    });
  });

  it.each([span(2, 5), span(3, 10), span(3, 1000), span(10, 12)])(
    "cannot keep %j over some of the jobs",
    (area) => {
      expect(classifyArea(area, 10)).toBe("partial");
      for (const [, m] of MAPS) expect(mapArea(area, m)).toBeUndefined();
    },
  );

  it("an empty tracker's A2:A1000 counts the jobs added to it", () => {
    let area = span(2, 1000);
    for (const jobEnd of [1, 2])
      area = mapArea(area, map(true, false, jobEnd)) as RowSpan;
    expect(area).toEqual(span(2, 1002));
  });

  it("a total over the jobs grows, and its row moves down", () => {
    const m = map(true, false);
    expect(mapArea(span(2, 10), m)).toEqual(span(2, 11));
    expect(mapRow(11, m)).toBe(12);
  });

  it("caps at the last row of a sheet", () => {
    expect(mapArea(span(1, 1048576), map(true, false))).toEqual(
      span(1, 1048576),
    );
  });

  it("knows where the inserted row ends", () => {
    expect(newRow(map(true, false))).toBe(2);
    expect(newRow(map(true, true))).toBe(11);
  });

  it("random sorts: each job's row is followed, and spans keep their class", () => {
    let seed = 7;
    const random = (n: number): number => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    for (let round = 0; round < 200; round++) {
      const jobEnd = 2 + random(12);
      const inserted = random(2) === 1;
      const count = jobEnd - 1 + (inserted ? 1 : 0);
      const order = Array.from({ length: count }, (_, i) => i);
      for (let i = count - 1; i > 0; i--) {
        const j = random(i + 1);
        [order[i], order[j]] = [order[j] as number, order[i] as number];
      }
      const m: RowMap = { inserted, order, jobEnd };
      const rows = Array.from({ length: jobEnd - 1 }, (_, i) => `job${i + 2}`);
      const before = inserted ? ["new", ...rows] : rows;
      const after = order.map((from) => before[from]);
      for (let row = 2; row <= jobEnd; row++)
        expect(after[mapRow(row, m) - 2]).toBe(`job${row}`);
      const nextEnd = jobEnd + (inserted ? 1 : 0);
      for (const area of [span(2, jobEnd), span(1, 500), span(jobEnd + 1, 99)])
        if (area.from < area.to)
          expect(classifyArea(mapArea(area, m) as RowSpan, nextEnd)).toBe(
            classifyArea(area, jobEnd),
          );
    }
  });
});
