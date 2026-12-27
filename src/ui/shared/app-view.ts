/** The page's address hashes and the view a hash addresses (board HLD §5.1). */

import {
  APP_VIEWS,
  DEFAULT_VIEW,
  SETTINGS_SECTIONS,
  hashFor,
  type AppView,
  type SettingsSection,
} from "@/platform/app-page";

export type { AppView, SettingsSection };

/** The address hash that shows the view. */
export const hashOf = (view: AppView): string => hashFor(view);

/** Point the page at the view. */
export function goTo(view: AppView): void {
  location.hash = hashOf(view);
}

/** Which view a hash addresses, a section after `/` aside; a hash the table does not name is the default view. */
export function viewOfHash(hash: string): AppView {
  const [view] = hash.split("/");
  return APP_VIEWS.find((v) => view === hashOf(v.id))?.id ?? DEFAULT_VIEW;
}

/** The section of Settings a hash names, if it names a known one. */
export const sectionOfHash = (hash: string): SettingsSection | undefined =>
  SETTINGS_SECTIONS.find((s) => hash === hashFor("settings", s));
