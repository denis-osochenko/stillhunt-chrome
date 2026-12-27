/** The page's address hashes and the view a hash addresses (board HLD §5.1). */

import {
  APP_VIEWS,
  DEFAULT_VIEW,
  type AppView,
  type SettingsSection,
} from "@/platform/app-page";

export type { AppView, SettingsSection };

/** The address hash that shows the view. */
export const hashOf = (view: AppView): string => `#${view}`;

/** Point the page at the view. */
export function goTo(view: AppView): void {
  location.hash = hashOf(view);
}

/** Which view a hash addresses; a hash the table does not name is the default view. */
export const viewOfHash = (hash: string): AppView =>
  APP_VIEWS.find((v) => hash === hashOf(v.id))?.id ?? DEFAULT_VIEW;

/** Drops the section from the address without a hashchange. */
export function settleSection(): void {
  history.replaceState(history.state, "", hashOf(viewOfHash(location.hash)));
}

/** The Settings section a hash asks for (my-details HLD §7), or null. */
export const sectionOfHash = (hash: string): SettingsSection | null =>
  hash === `${hashOf("settings")}/my-details` ? "my-details" : null;
