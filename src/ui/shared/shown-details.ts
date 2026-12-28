/** The My details list a page shows: the only reader of `snapshot.details` (my-details LLD §1). */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  applyDetailChange,
  parseDetails,
  type Detail,
} from "@/tracker/details";

/** The stored list with the changes that are still waiting; not read yet means the predefined names without values. */
export function shownDetails(
  snapshot: Pick<TrackerSnapshot, "details" | "pendingDetails"> | null,
): Detail[] {
  return (snapshot?.pendingDetails ?? []).reduce(
    applyDetailChange,
    snapshot?.details ?? parseDetails(undefined),
  );
}

/** The details the popup shows: those with a value. */
export function filledDetails(
  snapshot: Parameters<typeof shownDetails>[0],
): Detail[] {
  return shownDetails(snapshot).filter((d) => d.value !== "");
}
