import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { viewOfHash, type AppView } from "@/ui/shared/app-view";

export type View = AppView | "setup";

/** No tracker is connected. */
export const unconfigured = (s: TrackerSnapshot | null): boolean =>
  s === null || s.backend === null || s.error?.code === "NotConfigured";

/** Which view the page shows (board HLD §5.1): set-up wins, `#board` is the board, anything else is Settings. */
export function viewFor(
  snapshot: TrackerSnapshot | null,
  hash: string,
  forceOnboarding: boolean,
): View {
  if (forceOnboarding || unconfigured(snapshot)) return "setup";
  return viewOfHash(hash);
}

export const titleFor = (view: View): string =>
  `${PRODUCT_NAME} ${view === "board" ? "board" : "settings"}`;
