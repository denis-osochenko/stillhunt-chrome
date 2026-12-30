/** The My details list a page shows: the only reader of `snapshot.details` (my-details LLD §1). */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { givenName, listWith, type Detail } from "@/tracker/details";

/** The stored list with the changes that are still waiting; not read yet means the predefined names without values. */
export function shownDetails(
  snapshot: Pick<TrackerSnapshot, "details" | "pendingDetails"> | null,
): Detail[] {
  return listWith(
    snapshot?.details,
    snapshot?.pendingDetails?.map((p) => p.change),
  );
}

/** The same without the changes that name a detail: every name in it is one the sheet has (my-details HLD §6.3). */
export function settledDetails(
  snapshot: Pick<TrackerSnapshot, "details" | "pendingDetails">,
): Detail[] {
  return listWith(
    snapshot.details,
    snapshot.pendingDetails
      ?.map((p) => p.change)
      .filter((c) => givenName(c) === null),
  );
}

/** The details the popup shows: those with a value. */
export function filledDetails(
  snapshot: Parameters<typeof shownDetails>[0],
): Detail[] {
  return shownDetails(snapshot).filter((d) => d.value !== "");
}
