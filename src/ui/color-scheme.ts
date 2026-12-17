/**
 * add-page HLD §5: light or dark for every extension page. The user's choice is stored in
 * storage.sync (`sh:theme`) and mirrored in localStorage for a flash-free first paint; with no
 * choice the pages follow the OS setting. Pages show it through `data-theme` on <html>.
 *
 * Contract stub: `currentScheme` and `setScheme` keep these signatures; the implementation
 * (storage, mirror, following other pages and the OS) replaces the bodies.
 */
export type ColorScheme = "light" | "dark";

/** The scheme in effect on this page: the stored choice, else the OS setting. */
export function currentScheme(): ColorScheme {
  const set = document.documentElement.dataset["theme"];
  if (set === "light" || set === "dark") return set;
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/** Applies the choice to this page and stores it; other open extension pages follow. */
export async function setScheme(scheme: ColorScheme): Promise<void> {
  document.documentElement.dataset["theme"] = scheme;
  return Promise.resolve();
}

/** Call once in a page's entry before mounting: applies the choice and keeps following changes. */
export function initScheme(): void {
  // Stub: the page follows the OS until the implementation lands.
}
