export const FRESH_MINUTES = 720; // 12 hours

export function isFresh(
  ageMinutes: number | null | undefined,
  freshMinutes: number = FRESH_MINUTES,
): boolean {
  return (
    ageMinutes !== null && ageMinutes !== undefined && ageMinutes < freshMinutes
  );
}

/** Original indices in display order: newest first, untimed last, stable. */
export function sortCards(items: { ageMinutes?: number | null }[]): number[] {
  const key = (i: number) => items[i]?.ageMinutes ?? Infinity;
  return items.map((_, i) => i).sort((a, b) => key(a) - key(b) || a - b);
}
