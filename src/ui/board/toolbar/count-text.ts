/** board HLD §7: the toolbar's job count and load time, pure. */

const pad = (n: number): string => String(n).padStart(2, "0");

/** Local `HH:MM` of a load time; "" when unknown. */
export function clockOf(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `47 jobs · 14:05`, or `31 of 47 jobs · 14:05` while filtered (PRD §5.1). */
export function countText(
  visible: number,
  total: number,
  filtered: boolean,
  loadedAt: number | null | undefined,
): string {
  const jobs = `${filtered ? `${visible} of ${total}` : total} ${total === 1 ? "job" : "jobs"}`;
  const at = clockOf(loadedAt);
  return at === "" ? jobs : `${jobs} · ${at}`;
}
