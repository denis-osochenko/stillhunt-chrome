import { describe, expect, it } from "vitest";
import { applyOrder } from "../ops/sorting";
import { moveRowsRequests } from "./move-rows";

type MoveRequest = {
  moveDimension: {
    source: {
      sheetId: number;
      dimension: string;
      startIndex: number;
      endIndex: number;
    };
    destinationIndex: number;
  };
};

function asMoveRequests(requests: object[]): MoveRequest[] {
  return requests as MoveRequest[];
}

/** Replays moveDimension requests over identity rows the way the Sheets API would. */
function simulate(
  requests: object[],
  rowCount: number,
  firstRow = 1,
): number[] {
  const rows = Array.from({ length: rowCount }, (_, i) => i);
  for (const { moveDimension } of asMoveRequests(requests)) {
    const { startIndex, endIndex } = moveDimension.source;
    const [row] = rows.splice(startIndex - firstRow, endIndex - startIndex);
    if (row === undefined) throw new Error("replay: source row missing");
    // destinationIndex counts rows before the source is removed.
    const dest = moveDimension.destinationIndex - firstRow;
    rows.splice(dest > startIndex - firstRow ? dest - 1 : dest, 0, row);
  }
  return rows;
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  const result: T[][] = [];
  for (const [i, item] of items.entries()) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const perm of permutations(rest)) result.push([item, ...perm]);
  }
  return result;
}

describe("moveRowsRequests", () => {
  it("identity order emits no requests", () => {
    expect(moveRowsRequests(42, [0, 1, 2, 3])).toEqual([]);
    expect(moveRowsRequests(42, [])).toEqual([]);
  });

  it("moves a row to the middle", () => {
    expect(moveRowsRequests(7, [0, 2, 1, 3])).toEqual([
      {
        moveDimension: {
          source: {
            sheetId: 7,
            dimension: "ROWS",
            startIndex: 3,
            endIndex: 4,
          },
          destinationIndex: 2,
        },
      },
    ]);
  });

  it("reverses four rows in three requests", () => {
    expect(moveRowsRequests(7, [3, 2, 1, 0])).toEqual([
      {
        moveDimension: {
          source: { sheetId: 7, dimension: "ROWS", startIndex: 4, endIndex: 5 },
          destinationIndex: 1,
        },
      },
      {
        moveDimension: {
          source: { sheetId: 7, dimension: "ROWS", startIndex: 4, endIndex: 5 },
          destinationIndex: 2,
        },
      },
      {
        moveDimension: {
          source: { sheetId: 7, dimension: "ROWS", startIndex: 4, endIndex: 5 },
          destinationIndex: 3,
        },
      },
    ]);
  });

  it("throws on a non-permutation order", () => {
    expect(() => moveRowsRequests(1, [0, 0])).toThrow(Error);
    expect(() => moveRowsRequests(1, [0, 2])).toThrow(Error);
    expect(() => moveRowsRequests(1, [-1, 0])).toThrow(Error);
    expect(() => moveRowsRequests(1, [0, 0.5])).toThrow(Error);
  });
});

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

describe("moveRowsRequests replayed against the API semantics", () => {
  it("reaches the desired order for every permutation of 4 rows", () => {
    for (const order of permutations([0, 1, 2, 3])) {
      const requests = moveRowsRequests(0, order);
      expect(asMoveRequests(requests).length).toBeLessThanOrEqual(3);
      expect(simulate(requests, 4)).toEqual(applyOrder([0, 1, 2, 3], order));
    }
  });

  it("reaches the desired order with a firstRow offset", () => {
    const firstRow = 5;
    for (const order of permutations([0, 1, 2])) {
      const requests = moveRowsRequests(0, order, firstRow);
      expect(simulate(requests, 3, firstRow)).toEqual(
        applyOrder([0, 1, 2], order),
      );
    }
  });
});

describe("moveRowsRequests minimal moves", () => {
  it("moving the first of 500 rows to the end is 1 request", () => {
    const order = [...Array.from({ length: 499 }, (_, i) => i + 1), 0];
    const requests = moveRowsRequests(0, order);
    expect(requests).toHaveLength(1);
    expect(simulate(requests, 500)).toEqual(order);
  });

  it("moves a row down with a pre-removal destinationIndex", () => {
    expect(moveRowsRequests(7, [1, 2, 0], 1)).toEqual([
      {
        moveDimension: {
          source: { sheetId: 7, dimension: "ROWS", startIndex: 1, endIndex: 2 },
          destinationIndex: 4,
        },
      },
    ]);
  });

  it("replays to the right order for seeded random permutations", () => {
    let seed = 12345;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let round = 0; round < 200; round++) {
      const n = 1 + Math.floor(rand() * 25);
      const order = Array.from({ length: n }, (_, i) => i);
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [order[i], order[j]] = [order[j] as number, order[i] as number];
      }
      const firstRow = round % 3;
      const requests = moveRowsRequests(0, order, firstRow);
      expect(simulate(requests, n, firstRow)).toEqual(order);
      expect(requests.length).toBeLessThan(Math.max(n, 1));
    }
  });
});

describe("row moves are correct and minimal (seeded random permutations)", () => {
  /** mulberry32: deterministic PRNG so failures reproduce. */
  function mulberry32(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffled<T>(items: readonly T[], rand: () => number): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const a = copy[i];
      const b = copy[j];
      if (a === undefined || b === undefined) continue; // unreachable
      copy[i] = b;
      copy[j] = a;
    }
    return copy;
  }

  /** Longest strictly increasing subsequence length, O(n log n) patience method. */
  function lisLength(order: readonly number[]): number {
    const tails: number[] = [];
    for (const x of order) {
      let lo = 0;
      let hi = tails.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((tails[mid] ?? Number.POSITIVE_INFINITY) < x) lo = mid + 1;
        else hi = mid;
      }
      tails[lo] = x;
    }
    return tails.length;
  }

  /**
   * Replays moveDimension requests over the sheet the way the API would:
   * `firstRow` placeholder rows sit above the data so indexes are sheet
   * indexes; destinationIndex is in pre-removal coordinates.
   */
  function simulate(
    rows: readonly string[],
    requests: object[],
    firstRow: number,
  ): string[] {
    const sheet: string[] = [];
    for (let k = 0; k < firstRow; k++) sheet.push(`__pad-${k}`);
    sheet.push(...rows);
    for (const request of asMoveRequests(requests)) {
      const { source, destinationIndex } = request.moveDimension;
      const removed = sheet.splice(
        source.startIndex,
        source.endIndex - source.startIndex,
      );
      const insertAt =
        destinationIndex > source.startIndex
          ? destinationIndex - removed.length
          : destinationIndex;
      sheet.splice(insertAt, 0, ...removed);
    }
    return sheet.slice(firstRow);
  }

  it("simulating the requests gives applyOrder for 300 seeded random permutations of up to 30 rows", () => {
    const rand = mulberry32(20261216);
    for (let n = 1; n <= 30; n++) {
      for (let sample = 0; sample < 10; sample++) {
        const order = shuffled(
          Array.from({ length: n }, (_, i) => i),
          rand,
        );
        const rows = Array.from({ length: n }, (_, i) => `row-${n}-${i}`);
        const requests = moveRowsRequests(0, order, 1);
        expect(
          simulate(rows, requests, 1),
          `order ${JSON.stringify(order)}`,
        ).toEqual(applyOrder(rows, order));
      }
    }
  });

  it("the request count is n minus the longest increasing subsequence of order", () => {
    const rand = mulberry32(20261216);
    for (let n = 1; n <= 30; n++) {
      for (let sample = 0; sample < 10; sample++) {
        const order = shuffled(
          Array.from({ length: n }, (_, i) => i),
          rand,
        );
        const requests = moveRowsRequests(0, order, 1);
        expect(requests.length, `order ${JSON.stringify(order)}`).toBe(
          n - lisLength(order),
        );
      }
    }
  });

  it("moving the first of 500 rows to the end is 1 request", () => {
    const order = Array.from({ length: 500 }, (_, i) => (i + 1) % 500);
    expect(moveRowsRequests(0, order)).toHaveLength(1);
  });

  it("an already sorted order is 0 requests", () => {
    expect(moveRowsRequests(0, [0, 1, 2, 3, 4])).toEqual([]);
  });

  it("a reversed order of n rows is n − 1 requests", () => {
    const order = Array.from({ length: 10 }, (_, i) => 9 - i);
    expect(moveRowsRequests(0, order)).toHaveLength(9);
  });
});
