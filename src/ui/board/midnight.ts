/** Milliseconds from `now` to one second after the next local midnight. */
export function msToNextMidnight(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next.getTime() + 1000 - now.getTime();
}
