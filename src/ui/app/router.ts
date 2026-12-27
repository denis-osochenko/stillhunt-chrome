import { PRODUCT_NAME } from "@/config";
import { APP_VIEWS, type AppView } from "@/platform/app-page";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { CurrentTracker } from "@/ui/onboarding/types";
import { viewOfHash } from "@/ui/shared/app-view";

export type View = AppView | "setup";

const disconnected = (s: TrackerSnapshot | null): boolean =>
  s === null || s.backend === null || s.error?.code === "NotConfigured";

/** No tracker can be used here: none is connected, or its file was never opened on this computer (Excel storage PRD §7.3). */
export const unconfigured = (s: TrackerSnapshot | null): boolean =>
  disconnected(s) || s?.error?.code === "FileElsewhere";

/** The connected tracker, as set-up needs it; undefined when there is none. */
export function connectedTracker(
  s: TrackerSnapshot | null,
): CurrentTracker | undefined {
  if (disconnected(s) || !s?.backend || !s.source) return undefined;
  return {
    type: s.backend,
    id: s.source.id,
    name: s.source.name,
    ...(s.error?.code === "FileElsewhere" ? { elsewhere: true } : {}),
  };
}

/** Which view the page shows (board HLD §5.1): set-up wins, `#board` is the board, anything else is Settings. */
export function viewFor(
  snapshot: TrackerSnapshot | null,
  hash: string,
  forceOnboarding: boolean,
): View {
  if (forceOnboarding || unconfigured(snapshot)) return "setup";
  return viewOfHash(hash);
}

/** The document title: the product name and the view's title from the view table; set-up borrows the settings title. */
export const titleFor = (view: View): string => {
  const id: AppView = view === "setup" ? "settings" : view;
  return `${PRODUCT_NAME} ${APP_VIEWS.find((v) => v.id === id)?.title ?? ""}`;
};
