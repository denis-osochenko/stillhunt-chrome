/** board HLD §7: the small texts of the board view, pure. */
import type { Card } from "./model";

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

/** `today`, `1d`, `16d`; a future "Updated on" counts as today; "" without a date (PRD §6). */
export function ageText(ageDays: number | null): string {
  if (ageDays === null) return "";
  const d = Math.max(0, ageDays);
  return d === 0 ? "today" : `${d}d`;
}

/** What a card shows in place of its age (PRD §6): the waiting text, the stale mark or the age. */
export function cardAge(card: Card): {
  text: string;
  kind: "waiting" | "stale" | "age";
} {
  if (card.pending === "waiting")
    return { text: "Waiting to save", kind: "waiting" };
  const age = ageText(card.ageDays);
  if (card.stale)
    return { text: `⚠ ${Math.max(0, card.ageDays ?? 0)}d`, kind: "stale" };
  return { text: age, kind: "age" };
}
