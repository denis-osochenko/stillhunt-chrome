/** board HLD §7: the toolbar's job count and load time, pure. */
import { clockTime } from "@/ui/shared/tracker-words";

/** `47 jobs · 14:05`, or `31 of 47 jobs · 14:05` while filtered (PRD §5.1). */
export function countText(
  visible: number,
  total: number,
  filtered: boolean,
  loadedAt: number | null | undefined,
): string {
  const jobs = `${filtered ? `${visible} of ${total}` : total} ${total === 1 ? "job" : "jobs"}`;
  const at = clockTime(loadedAt ?? null);
  return at === "" ? jobs : `${jobs} · ${at}`;
}
