/** Keeps a card open while a save, here or elsewhere, changes the key of its row (Excel HLD §4.7). */
import { jobKey } from "@/tracker/keys";
import type { TrackerRow } from "@/tracker/types";

/**
 * The key the row `key` has in `after`. One that is gone is followed when the
 * same job has exactly one new row there and lost no other; else it stays
 * gone, so an edit never lands on the other row.
 */
export function followTwin(
  key: string,
  before: readonly TrackerRow[],
  after: readonly TrackerRow[],
): string {
  const job = jobKey(key);
  const keys = (rows: readonly TrackerRow[]): string[] =>
    rows.map((r) => r.ref.key).filter((k) => jobKey(k) === job);
  const old = keys(before);
  const now = keys(after);
  if (now.includes(key) || !old.includes(key) || old.length !== now.length)
    return key;
  const [fresh, ...more] = now.filter((k) => !old.includes(k));
  return fresh !== undefined && more.length === 0 ? fresh : key;
}
