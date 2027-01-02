import { fold } from "@/tracker/keys";
import type { TrackerRow } from "@/tracker/types";

/**
 * `fold` (initial §4.2) followed by NFD with the combining marks stripped, so
 * `Résumé` and `Resume` compare equal (board HLD §6).
 */
function foldSearch(s: string): string {
  return fold(s).normalize("NFD").replace(/\p{M}/gu, "");
}

/**
 * Search text of a row, built once per snapshot (board HLD §6): Company,
 * Title, Link, Notes, Salary, the current label (the last status entry) and
 * every user-column value. Pure; case and accents are folded away.
 */
export function searchText(row: TrackerRow): string {
  return foldSearch(
    [
      row.company,
      row.title,
      row.link,
      row.notes,
      row.salary,
      row.status.at(-1),
      ...Object.values(row.extra),
    ].join(" "),
  );
}

/** The words of a query, as `searchText` writes them; none for an empty query. */
export function queryWords(query: string): string[] {
  return foldSearch(query).split(" ").filter(Boolean);
}

/** Every whitespace-separated word of the query is a substring of the text; an empty query matches all (board HLD §6). */
export function matches(text: string, query: string): boolean {
  return queryWords(query).every((word) => text.includes(word));
}
