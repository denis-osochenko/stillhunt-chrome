/** The page's address hashes and the view a hash addresses (board HLD §5.1). */

import {
  APP_VIEWS,
  DEFAULT_VIEW,
  SETTINGS_SECTIONS,
  type AppView,
  type SettingsSection,
} from "@/platform/app-page";

export type { AppView };

/** The address hash that shows the view. */
export const hashOf = (view: AppView): string => `#${view}`;

/** Point the page at the view. */
export function goTo(view: AppView): void {
  location.hash = hashOf(view);
}

/** Which view the part of a hash before any `/` addresses; one the table does not name is the default view. */
export const viewOfHash = (hash: string): AppView =>
  APP_VIEWS.find((v) => hash.split("/")[0] === hashOf(v.id))?.id ??
  DEFAULT_VIEW;

/** The Settings section a hash names, if any (my-details HLD §9.4). */
export const sectionOfHash = (hash: string): SettingsSection | null =>
  SETTINGS_SECTIONS.find((s) => hash === `${hashOf("settings")}/${s}`) ?? null;
