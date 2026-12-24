// The names of the tabs beside the main one (excel LLD §4.4).
import {
  findTitle,
  SETTINGS_TITLE,
  STATUSES_TITLE,
  type SideTab,
} from "../ops/tabs";
import type { Workbook } from "../ooxml/workbook";
import { CATEGORIES_TITLE } from "@/tracker/categories";

export const SIDE_TITLES: Record<SideTab, string> = {
  statuses: STATUSES_TITLE,
  categories: CATEGORIES_TITLE,
  settings: SETTINGS_TITLE,
};

/**
 * The name a side tab has in this workbook: its title, or "<title> (2)" when
 * the main tab or a chart sheet holds the title. Reading and adding both ask
 * here, so a tab that was added is found again.
 */
export function sideTitle(wb: Workbook, side: SideTab, main: string): string {
  const title = SIDE_TITLES[side];
  const others = wb.tabs.map((t) => t.name).filter((t) => t !== main);
  const held =
    findTitle(wb.sheetNames, title) !== undefined &&
    findTitle(others, title) === undefined;
  return held ? `${title} (2)` : title;
}
