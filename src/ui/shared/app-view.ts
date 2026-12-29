/** The page's address hashes and the view a hash addresses (board HLD §5.1). */

import {
  APP_SECTIONS,
  APP_VIEWS,
  DEFAULT_VIEW,
  pagePath,
  type AppSection,
  type AppView,
} from "@/platform/app-page";

export type { AppSection, AppView };

/** The address hash that shows the view, or a section in it. */
export const hashOf = (view: AppView, section?: AppSection): string =>
  `#${pagePath(view, section)}`;

/** Point the page at the view. */
export function goTo(view: AppView): void {
  location.hash = hashOf(view);
}

/** Which view a hash addresses; a hash the table does not name is the default view. */
export const viewOfHash = (hash: string): AppView =>
  APP_VIEWS.find((v) => hash === hashOf(v.id))?.id ?? DEFAULT_VIEW;

/** The Settings section a hash asks for (my-details HLD §3 D9); null without one. */
export const sectionOfHash = (hash: string): AppSection | null =>
  APP_SECTIONS.find((s) => hash === hashOf("settings", s)) ?? null;
