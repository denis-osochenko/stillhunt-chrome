/** A block of totals below the jobs, typed by hand (excel LLD §6.1). */
import { references, rowsOf } from "./formula";
import type { Worksheet } from "./worksheet";

/**
 * Whether the row after `last` has no value and no formula, and a formula further down reads the
 * rows above it. Formulas filled down for the next jobs leave no such blank row.
 */
export function totalsBelow(
  sheet: Worksheet,
  last: number,
  title: string,
): boolean {
  const main = title.toLowerCase();
  let below = false;
  for (const { number, cells } of sheet.eachRow()) {
    if (number <= last) continue;
    for (const { el } of cells) {
      const f = el.child("f");
      if (number === last + 1) {
        if (f || el.child("v")?.text || el.child("is")) return false;
      } else if (
        f &&
        references(f.text).some((ref) => {
          const { top, bottom } = rowsOf(ref);
          return (
            (ref.sheet ?? main).toLowerCase() === main &&
            top <= last &&
            bottom >= 2
          );
        })
      )
        below = true;
    }
  }
  return below;
}
