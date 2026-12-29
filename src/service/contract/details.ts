import { applyDetailChanges, type Detail } from "@/tracker/details";
import type { TrackerSnapshot } from "./snapshot";

/**
 * The details every page shows: the last read of the tab with the waiting changes
 * applied (my-details HLD §2). Null while the tab was never read: what it holds is
 * not known, so nothing may be shown as empty or be changed.
 */
export function shownDetails(
  s: Pick<TrackerSnapshot, "details" | "pendingDetails"> | null,
): Detail[] | null {
  if (!s?.details) return null;
  return applyDetailChanges(
    s.details,
    (s.pendingDetails ?? []).map((p) => p.change),
  );
}
