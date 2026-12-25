import { PRODUCT_NAME } from "@/config";
import { APP_VIEWS, type AppView } from "@/platform/app-page";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { viewOfHash } from "@/ui/shared/app-view";
import { fileState } from "@/ui/shared/file-state";

export type View = AppView | "setup";

/** No tracker is connected, or the Excel file was never opened on this computer (PRD §7.3). */
export const unconfigured = (s: TrackerSnapshot | null): boolean =>
  s === null ||
  s.backend === null ||
  s.error?.code === "NotConfigured" ||
  fileState(s) === "notHere";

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
