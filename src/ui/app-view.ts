/** The page's views and their address hashes, named in one place (board HLD §5.1). */

export type AppView = "board" | "settings";

/** The address hash that shows the view. */
export const hashOf = (view: AppView): string => `#${view}`;

/** Point the page at the view. */
export function goTo(view: AppView): void {
  location.hash = hashOf(view);
}

/** Which view a hash addresses; anything but `#board` is the settings view. */
export const viewOfHash = (hash: string): AppView =>
  hash === hashOf("board") ? "board" : "settings";
