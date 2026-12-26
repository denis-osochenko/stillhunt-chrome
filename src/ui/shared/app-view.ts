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

/** The settings section a hash asks for; null when it names none. */
export const sectionOfHash = (hash: string): string | null => {
  const prefix = `${hashOf("settings")}/`;
  return hash.startsWith(prefix) ? hash.slice(prefix.length) || null : null;
};
