/** board HLD §7 Drag, PRD §7.1: the sideways scroll while a card is dragged near the board's edge. */
export const EDGE_PX = 48;
const MAX_STEP = 24;

/** The scroll delta for a pointer at `x`: negative near the left edge, positive near the right, 0 elsewhere; faster closer to the edge. */
export function edgeScroll(
  x: number,
  rect: { left: number; right: number },
  edge = EDGE_PX,
): number {
  const left = x - rect.left;
  const right = rect.right - x;
  if (left < edge) return -step(left, edge);
  if (right < edge) return step(right, edge);
  return 0;
}

function step(distance: number, edge: number): number {
  const depth = Math.min(edge, Math.max(0, edge - distance));
  return Math.max(2, Math.ceil((depth / edge) * MAX_STEP));
}
