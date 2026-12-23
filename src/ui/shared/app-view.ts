/** The page's address hashes and the view a hash addresses (board HLD §5.1). */

import { APP_VIEWS, DEFAULT_VIEW, type AppView } from "@/platform/app-page";

export type { AppView };

/** The address hash that shows the view. */
export const hashOf = (view: AppView): string => `#${view}`;

/** Point the page at the view. */
export function goTo(view: AppView): void {
  location.hash = hashOf(view);
}

/** Which view a hash addresses; a hash the table does not name is the default view. */
export const viewOfHash = (hash: string): AppView =>
  APP_VIEWS.find((v) => hash === hashOf(v.id))?.id ?? DEFAULT_VIEW;

/** The address hash that opens set-up at the storage choice, for a tracker set up again or switched (excel PRD §6, §7.2). */
export const SETUP_HASH = "#setup";

/** Point the page at set-up (storage choice first); finishing set-up returns to the board. */
export function goToSetup(): void {
  location.hash = SETUP_HASH;
}
