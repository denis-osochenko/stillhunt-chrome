import { STANDARD_COLUMNS } from "./columns";
import { fold } from "./keys";
import type { Cell } from "./parse";

/**
 * The one name -> column index map (board HLD §8.3), in column order: a standard column by its
 * canonical name (first occurrence), a user column by its parsed name, a repeated header as
 * "Foo", "Foo (2)", "Foo (3)". Blank headers are skipped.
 */
export function columnNames(header: Cell[]): Map<string, number> {
  const names = new Map<string, number>();
  const byFold = new Map<string, string>(
    STANDARD_COLUMNS.map((c) => [fold(c), c]),
  );
  const seenStandard = new Set<string>();
  const userSeen = new Map<string, number>();
  header.forEach((cell, i) => {
    const h = String(cell ?? "").trim();
    if (h === "") return;
    const std = byFold.get(fold(h));
    if (std !== undefined) {
      if (seenStandard.has(std)) return;
      seenStandard.add(std);
      names.set(std, i);
      return;
    }
    const n = (userSeen.get(h) ?? 0) + 1;
    userSeen.set(h, n);
    names.set(n === 1 ? h : `${h} (${n})`, i);
  });
  return names;
}
