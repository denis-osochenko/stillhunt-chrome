import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail } from "@/tracker/details";
import { canWrite } from "@/ui/shared/can-write";

export type Band =
  | { kind: "hidden" }
  | { kind: "hint" }
  | { kind: "copy"; details: Detail[]; edit: boolean };

/** my-details HLD §8: what the band shows, by the connection and not by the popup's view. */
export function bandOf(snapshot: TrackerSnapshot | null): Band {
  if (snapshot === null || snapshot.backend === null) return { kind: "hidden" };
  // A copy stored before this feature has no details: a list without values.
  const details = (snapshot.details ?? []).filter((d) => d.value !== "");
  const edit = snapshot.error?.code !== "AuthExpired" && canWrite(snapshot);
  if (details.length > 0) return { kind: "copy", details, edit };
  return edit ? { kind: "hint" } : { kind: "hidden" };
}
