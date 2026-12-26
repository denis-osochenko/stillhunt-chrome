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

const SECTIONS: readonly SettingsSection[] = ["my-details"];

/** The settings section a hash addresses (my-details HLD §5); null for a whole view. */
export const sectionOfHash = (hash: string): SettingsSection | null =>
  SECTIONS.find((s) => hash === `${hashOf("settings")}/${s}`) ?? null;
