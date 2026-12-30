/** The links to the tracker; which there are is up to the storage (extension points HLD §4.2). */
import { wayOut } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { storageOf } from "@/ui/storage";

/** The tracker's page is not offered while the sign-in it needs has lapsed. */
const hidden = (s: TrackerSnapshot): boolean =>
  s.backend === null || wayOut(s.error) === "signIn";

/** The link to the tracker; null when there is none to open. */
export const sheetUrl = (s: TrackerSnapshot): string | null =>
  hidden(s) ? null : storageOf(s.backend).link.tracker(s);

/** board HLD §11: the link to one row of it. */
export const rowUrl = (s: TrackerSnapshot, rowNumber: number): string | null =>
  hidden(s) ? null : storageOf(s.backend).link.row(s, rowNumber);
