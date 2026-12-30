import { PRODUCT_NAME } from "@/config";
import { wayOut } from "@/errors";
import { APP_VIEWS, type AppView } from "@/platform/app-page";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { setupPartsOf } from "@/ui/storage/setup";
import type { Current, Step } from "@/ui/storage/types";
import { viewOfHash } from "@/ui/shared/app-view";

export type View = AppView | "setup";

/** No tracker is connected, or it is a file this computer has never opened. */
export const unconfigured = (s: TrackerSnapshot | null): boolean =>
  s === null ||
  s.backend === null ||
  s.error?.code === "NotConfigured" ||
  wayOut(s.error) === "openHere";

/** Where set-up begins, and the tracker it would replace (excel LLD §11.6). */
export function setupFor(s: TrackerSnapshot | null): {
  start: Step;
  current: Current | null;
} {
  const notHere = wayOut(s?.error) === "openHere";
  return {
    start: notHere ? setupPartsOf(s?.backend).openHere : "storage",
    current:
      s?.backend && s.error?.code !== "NotConfigured"
        ? { backend: s.backend, name: s.source?.name ?? "", notHere }
        : null,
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
