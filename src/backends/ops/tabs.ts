/** The tracker's tabs by title, shared by the backends (initial HLD §5). */
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { fold } from "@/tracker/keys";

export const MAIN_TITLE = "Tracker";
export const STATUSES_TITLE = "Statuses";
export const SETTINGS_TITLE = "Settings";

/** Every side tab; a missing one is added in this order. */
export const SIDE_TITLES = {
  statuses: STATUSES_TITLE,
  categories: CATEGORIES_TITLE,
  settings: SETTINGS_TITLE,
} as const;

export type SideTab = keyof typeof SIDE_TITLES;

export const SIDE_TABS = Object.keys(SIDE_TITLES) as readonly SideTab[];

export const sameTitle = (a: string, b: string): boolean => fold(a) === fold(b);

/** The tab named `Tracker` (any case), else the first tab. */
export function pickMain<T extends { title: string }>(
  tabs: readonly T[],
): T | undefined {
  return findTab(tabs, MAIN_TITLE) ?? tabs[0];
}

/** Finds a tab by title, ignoring case and surrounding spaces. */
export function findTab<T extends { title: string }>(
  tabs: readonly T[],
  title: string,
): T | undefined {
  return tabs.find((t) => sameTitle(t.title, title));
}

/** The side tabs that exist; the main tab is never one of them. */
export function sideTabs<T extends { title: string }>(
  tabs: readonly T[],
  main: T,
): Partial<Record<SideTab, T>> {
  const out: Partial<Record<SideTab, T>> = {};
  for (const name of SIDE_TABS) {
    const tab = findTab(tabs, SIDE_TITLES[name]);
    if (tab !== undefined && tab !== main) out[name] = tab;
  }
  return out;
}
