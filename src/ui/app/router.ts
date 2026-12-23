import { PRODUCT_NAME } from "@/config";
import { APP_VIEWS, type AppView } from "@/platform/app-page";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { SETUP_HASH, viewOfHash } from "@/ui/shared/app-view";

export type View = AppView | "setup";

/** No tracker is connected. */
export const unconfigured = (s: TrackerSnapshot | null): boolean =>
  s === null || s.backend === null || s.error?.code === "NotConfigured";

/** Which view the page shows (board HLD §5.1): set-up wins, `#setup` is set-up even when a tracker is connected, `#board` is the board, anything else is Settings. */
export function viewFor(
  snapshot: TrackerSnapshot | null,
  hash: string,
  forceOnboarding: boolean,
): View {
  if (forceOnboarding || unconfigured(snapshot) || hash === SETUP_HASH)
    return "setup";
  return viewOfHash(hash);
}

/** The document title: the product name and the view's title from the view table; set-up borrows the settings title. */
export const titleFor = (view: View): string => {
  const id: AppView = view === "setup" ? "settings" : view;
  return `${PRODUCT_NAME} ${APP_VIEWS.find((v) => v.id === id)?.title ?? ""}`;
};
