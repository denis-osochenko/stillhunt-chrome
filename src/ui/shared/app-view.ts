/** The page's address hashes and what a hash addresses (board HLD §5.1, my-details HLD §10). */

import {
  APP_VIEWS,
  DEFAULT_VIEW,
  hashOf,
  SETTINGS_SECTIONS,
  type AppView,
  type SettingsSection,
} from "@/platform/app-page";

export { hashOf, type AppView, type SettingsSection };

/** Point the page at the view. */
export function goTo(view: AppView): void {
  location.hash = hashOf(view);
}

/** Which view a hash addresses, by the part before "/"; a hash the table does not name is the default view. */
export const viewOfHash = (hash: string): AppView =>
  APP_VIEWS.find((v) => hash.split("/")[0] === hashOf(v.id))?.id ??
  DEFAULT_VIEW;

/** The section of Settings a hash addresses; null for another view or an unknown name. */
export const sectionOfHash = (hash: string): SettingsSection | null =>
  SETTINGS_SECTIONS.find((s) => hash === hashOf("settings", s)) ?? null;
