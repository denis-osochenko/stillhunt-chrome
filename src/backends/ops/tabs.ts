// Tab titles and the choice of the main tab, which every backend shares.
import { fold } from "@/tracker/keys";

export const MAIN_TITLE = "Tracker";
export const STATUSES_TITLE = "Statuses";
export const SETTINGS_TITLE = "Settings";

/** The tabs beside the main one, as `TrackerTables` names them. */
export type SideTab = "statuses" | "categories" | "settings";

const same = (a: string, b: string): boolean => fold(a) === fold(b);

/** The tab named `Tracker` (any case), else the first. */
export function pickMain(titles: readonly string[]): string | undefined {
  return titles.find((t) => same(t, MAIN_TITLE)) ?? titles[0];
}

/** Finds a tab by title, ignoring case and surrounding spaces. */
export function findTitle(
  titles: readonly string[],
  title: string,
): string | undefined {
  return titles.find((t) => same(t, title));
}
