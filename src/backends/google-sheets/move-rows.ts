/** order[i] = current index (relative to firstRow) of the row that must end at position i; order is a permutation of 0..n-1. */
export function moveRowsRequests(
  sheetId: number,
  order: number[],
  firstRow = 1,
): object[] {
  const n = order.length;
  const seen = new Array<boolean>(n).fill(false);
  for (const i of order) {
    if (!Number.isInteger(i) || i < 0 || i >= n || seen[i]) {
      throw new Error(
        `order must be a permutation of 0..${n - 1}, got ${JSON.stringify(order)}`,
      );
    }
    seen[i] = true;
  }
  const keep = longestIncreasingSubsequence(order);
  // cur[pos] = original index of the row currently at position pos (relative to firstRow).
  const cur = Array.from({ length: n }, (_, pos) => pos);
  const requests: object[] = [];
  // Rows off the kept run move in final order, each directly after its final predecessor, so the placed rows stay sorted relative to each other.
  for (const [i, target] of order.entries()) {
    if (keep.has(target)) continue;
    const p = cur.indexOf(target);
    const q = i === 0 ? -1 : cur.indexOf(order[i - 1] as number);
    const destination = q + 1;
    if (destination === p || destination === p + 1) continue;
    // destinationIndex is in coordinates before the source row is removed.
    requests.push({
      moveDimension: {
        source: {
          sheetId,
          dimension: "ROWS",
          startIndex: firstRow + p,
          endIndex: firstRow + p + 1,
        },
        destinationIndex: firstRow + destination,
      },
    });
    cur.splice(p, 1);
    cur.splice(destination > p ? destination - 1 : destination, 0, target);
  }
  return requests;
}

/** Values of one longest strictly increasing subsequence of seq (patience sorting, O(n log n)). */
function longestIncreasingSubsequence(seq: number[]): Set<number> {
  const tails: number[] = []; // tails[k] = index in seq of the smallest tail of a run of length k+1
  const prev: number[] = new Array<number>(seq.length).fill(-1);
  for (const [i, value] of seq.entries()) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((seq[tails[mid] as number] as number) < value) lo = mid + 1;
      else hi = mid;
    }
    prev[i] = lo > 0 ? (tails[lo - 1] as number) : -1;
    tails[lo] = i;
  }
  const result = new Set<number>();
  for (let i = tails.at(-1) ?? -1; i >= 0; i = prev[i] as number) {
    result.add(seq[i] as number);
  }
  return result;
}

export function applyOrder<T>(rows: readonly T[], order: number[]): T[] {
  const result: T[] = [];
  for (const i of order) {
    if (!(i in rows)) {
      throw new Error(
        `applyOrder: index ${i} out of range for ${rows.length} rows`,
      );
    }
    result.push(rows[i] as T);
  }
  return result;
}
