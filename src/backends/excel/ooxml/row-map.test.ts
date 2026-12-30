import { describe, expect, it } from "vitest";
import { mapRefs } from "./formula";
import { parseSqref, printSqref } from "./refs";
import { mapAreas, RowMap, type Span } from "./row-map";

// Four jobs in rows 2 to 5.
const SORT = new RowMap(5, [2, 0, 3, 1]); // rows 4, 2, 5, 3
const INSERT = new RowMap(5, [0, 1, 2, 3, "new"]);
const BOTH = new RowMap(5, [2, "new", 0, 3, 1]); // rows 4, new, 2, 5, 3
const span = (top: number, bottom = top): Span => ({ top, bottom });
const sqref = (text: string, map: RowMap): string =>
  printSqref(mapAreas(parseSqref(text) ?? [], map));

describe("RowMap", () => {
  it.each<[string, RowMap, number, number[]]>([
    ["sort", SORT, 5, [3, 5, 2, 4]],
    ["insert", INSERT, 6, [2, 3, 4, 5]],
    ["both", BOTH, 6, [4, 6, 2, 5]],
  ])("%s: rows 2 to 5 go to their places", (_, map, newLast, to) => {
    expect(map.moves).toBe(true);
    expect(map.newLast).toBe(newLast);
    expect([2, 3, 4, 5].map((r) => map.mapRow(r))).toEqual(to);
    expect([1, 6, 99].map((r) => map.mapRow(r))).toEqual([1, 6, 99]);
  });

  it.each<[string, RowMap, number]>([
    ["sort", SORT, 5],
    ["insert", INSERT, 6],
    ["both", BOTH, 6],
  ])("%s: the cases of an area", (_, map, last) => {
    // Outside the data rows.
    expect(map.mapSpan(span(1))).toEqual(span(1));
    expect(map.mapSpan(span(last + 1))).toEqual(span(last + 1));
    // Rows that later jobs would grow into.
    expect(map.mapSpan(span(last + 1, 9))).toBeNull();
    // Whole columns, and longer than the data.
    expect(map.mapSpan(span(1, 1_048_576))).toEqual(span(1, 1_048_576));
    expect(map.mapSpan(span(2, 1000))).toEqual(span(2, 1000));
    // One job.
    expect(map.mapSpan(span(4))).toEqual(span(map.mapRow(4)));
    // All jobs, with and without the header.
    expect(map.mapSpan(span(2, 5))).toEqual(span(2, last));
    expect(map.mapSpan(span(1, 5))).toEqual(span(1, last));
    // Some jobs.
    expect(map.mapSpan(span(2, 3))).toBeNull();
    expect(map.mapSpan(span(1, 3))).toBeNull();
    expect(map.mapSpan(span(4, 9))).toBeNull();
  });

  it("an area over the only job follows that job", () => {
    const map = new RowMap(2, ["new", 0]);
    expect(map.mapSpan(span(2))).toEqual(span(3));
    expect(map.mapSpan(span(1, 2))).toEqual(span(1, 3));
  });

  it("a list grows from its header, with its only job and with all jobs", () => {
    const first = new RowMap(1, ["new"]);
    expect(first.mapSpan(span(1))).toEqual(span(1));
    expect(first.mapList(span(1), false)).toEqual(span(1, 2));
    const second = new RowMap(2, ["new", 0]);
    expect(second.mapList(span(1, 2), false)).toEqual(span(1, 3));
    expect(second.mapList(span(2), false)).toEqual(span(2, 3));
    expect(BOTH.mapList(span(1, 5), false)).toEqual(span(1, 6));
    expect(BOTH.mapList(span(1, 99), false)).toEqual(span(1, 99));
    expect(BOTH.mapList(span(8, 9), false)).toBeNull();
    expect(BOTH.mapList(span(8), false)).toEqual(span(8));
  });

  it("a list over some jobs is refused, unless it is one that stretches", () => {
    expect(SORT.mapList(span(1, 3), false)).toBeNull();
    expect(SORT.mapList(span(1, 3), true)).toEqual(span(1, 5));
    expect(SORT.mapList(span(1), true)).toEqual(span(1, 5));
    expect(SORT.mapList(span(3, 5), true)).toBeNull();
    expect(RowMap.still(5).mapList(span(1, 3), true)).toEqual(span(1, 3));
  });

  it("a split area does not take in a new job when told so", () => {
    expect(BOTH.splitSpan(span(2, 5), false)).toEqual([span(2), span(4, 6)]);
    expect(BOTH.splitSpan(span(2, 9), false)).toEqual([span(2, 9)]);
  });

  it("with no jobs an ordinary area stays", () => {
    const map = new RowMap(1, ["new"]);
    expect(map.mapSpan(span(2, 50))).toEqual(span(2, 50));
  });

  it("rows below totals go down with a new job, and only then", () => {
    const add = new RowMap(5, [0, 1, 2, 3, "new"], true);
    expect([1, 5, 6, 7].map((r) => add.mapRow(r))).toEqual([1, 5, 7, 8]);
    expect(add.mapSpan(span(7, 9))).toEqual(span(8, 10));
    expect(add.mapSpan(span(2, 9))).toEqual(span(2, 10));
    expect(add.mapList(span(1, 1_048_576), false)).toEqual(span(1, 1_048_576));
    const sort = new RowMap(5, [2, 0, 3, 1], true);
    expect(sort.mapRow(7)).toBe(7);
  });

  it("the still map moves nothing and still finds what covers some jobs", () => {
    const map = RowMap.still(5);
    expect(map.moves).toBe(false);
    expect(map.mapSpan(span(2, 5))).toEqual(span(2, 5));
    expect(map.mapSpan(span(3, 4))).toBeNull();
    expect(RowMap.still(1).moves).toBe(false);
  });
});

describe("mapAreas", () => {
  it("splits an area over some jobs and joins neighbours", () => {
    expect(sqref("A2:H3", SORT)).toBe("A3:H3 A5:H5");
    expect(sqref("A2:H4", SORT)).toBe("A2:H3 A5:H5");
    expect(sqref("A1:B3", SORT)).toBe("A1:B1 A3:B3 A5:B5");
    expect(sqref("A5:A9", SORT)).toBe("A4 A6:A9");
  });

  it("keeps and grows an area over all jobs, also when it comes in halves", () => {
    expect(sqref("A2:H5", INSERT)).toBe("A2:H6");
    expect(sqref("A4:H5 A2:H3", BOTH)).toBe("A2:H6");
    expect(sqref("A2:A1000 C3", SORT)).toBe("A2:A1000 C5");
  });

  it("grows an area over the only job, wherever that job goes", () => {
    for (const order of [
      ["new", 0],
      [0, "new"],
    ] as const) {
      expect(sqref("A2:H2 J2", new RowMap(2, order))).toBe("A2:H3 J2:J3");
      expect(sqref("A2", new RowMap(2, order, true))).toBe("A2:A3");
    }
    expect(sqref("A2 C3", RowMap.still(2))).toBe("A2 C3");
  });

  it("a new job does not take the format of its neighbours", () => {
    expect(sqref("A2:H3", BOTH)).toBe("A4:H4 A6:H6");
  });
});

/** A small generator with a seed, so that a failure can be repeated. */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1_103_515_245) + 12_345) >>> 0;
    return s / 2 ** 32;
  };
}

describe("any order", () => {
  it("a mapped reference always holds the same job's value", () => {
    const rnd = random(7);
    for (let round = 0; round < 300; round++) {
      const jobs = 1 + Math.floor(rnd() * 12);
      const last = jobs + 1;
      const order: (number | "new")[] = Array.from(
        { length: jobs },
        (_, i) => i,
      );
      if (rnd() < 0.5) order.push("new");
      order.sort(() => rnd() - 0.5);
      const map = new RowMap(last, order);
      const before = Array.from({ length: last + 4 }, (_, r) =>
        r >= 2 && r <= last ? `job ${r}` : `other ${r}`,
      );
      const after = [...before];
      order.forEach((from, i) => {
        after[i + 2] = from === "new" ? "new" : (before[from + 2] as string);
      });
      // Row last + 1 is blank: a new job takes it.
      const row = 1 + Math.floor(rnd() * last);
      const formula = mapRefs(`$B$${row}`, (_, rows) => map.mapSpan(rows));
      expect(after[Number(formula.slice(3))]).toBe(before[row]);
      // The jobs of a formatting range are the same jobs after the split.
      const top = 1 + Math.floor(rnd() * last);
      const bottom = top + Math.floor(rnd() * (last - top + 1));
      const jobsIn = (
        values: string[],
        areas: { top: number; bottom: number }[],
      ) =>
        areas
          .flatMap((a) => values.slice(a.top, a.bottom + 1))
          .filter((v) => v.startsWith("job"))
          .sort();
      const areas = [{ top, bottom, left: 1, right: 3 }];
      expect(jobsIn(after, mapAreas(areas, map))).toEqual(
        jobsIn(before, areas),
      );
    }
  });
});
