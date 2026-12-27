/** The details as the popup and Settings show them (my-details HLD §5). */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  overlayDetail,
  predefinedDetails,
  type Detail,
} from "@/tracker/details";

/** Sheet order, with the changes the loaded copy does not have yet; the predefined names while the tracker has no My details tab. */
export const shownDetails = (s: TrackerSnapshot | null): Detail[] =>
  (s?.pendingDetails ?? []).reduce<Detail[]>(
    (list, p) => overlayDetail(list, p.change),
    s?.schema?.details ?? predefinedDetails(),
  );
