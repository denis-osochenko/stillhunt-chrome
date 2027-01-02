import type { Board, Card } from "./types";

/** Whether two plain values hold the same data. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const [x, y] = [Object.entries(a), b as Record<string, unknown>];
  return (
    x.length === Object.keys(b).length &&
    x.every(([k, v]) => k in y && same(v, y[k]))
  );
}

/**
 * `next` with every card and column that did not change taken from `prev`, and `prev` itself when nothing
 * did (board HLD §7 Responsiveness). A snapshot arrives several times per move with new objects for the
 * same jobs: the page redraws a card only when its object is another one.
 */
export function reuseBoard(prev: Board, next: Board): Board {
  const cards = new Map<string, Card>();
  for (const c of prev.columns)
    for (const card of c.cards) cards.set(card.id, card);
  const earlier = new Map(prev.columns.map((c) => [c.id, c]));
  const columns = next.columns.map((column) => {
    const kept = column.cards.map((card) => {
      const old = cards.get(card.id);
      return old !== undefined && same(old, card) ? old : card;
    });
    const now = { ...column, cards: kept };
    const old = earlier.get(column.id);
    return old !== undefined && same(old, now) ? old : now;
  });
  const board = { ...next, columns };
  return same(prev, board) ? prev : board;
}
