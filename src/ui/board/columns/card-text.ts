/** board HLD §7: the small texts of a card, pure. */
import type { Card } from "../model";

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

/** The duplicate card's tooltip (PRD §8.1, §8.2): "sheet" becomes "file" for the Excel file. */
export function duplicateTip(excel: boolean): string {
  return excel
    ? "Two rows share this company and title. Edit one of them here or in the file."
    : "Two rows share this company and title. Edit one of them in the sheet.";
}
