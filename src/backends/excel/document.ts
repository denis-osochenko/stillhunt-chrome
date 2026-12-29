/** A workbook seen as the tables every backend works on (excel LLD §2). */
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import type { StandardColumn } from "@/tracker/types";
import { fileProblem } from "@/errors";
import { typedCells } from "../ops/formula-cells";
import type { TrackerDocument } from "../ops/table-ops";
import { formatNumber } from "./ooxml/number-format";
import type { Sheet } from "./ooxml/sheet";
import type { Workbook } from "./ooxml/workbook";

export const MAIN_TITLE = "Tracker";
export const SIDE_TITLES = {
  statuses: "Statuses",
  categories: CATEGORIES_TITLE,
  settings: "Settings",
} as const;
export type SideTab = keyof typeof SIDE_TITLES;

export interface TrackerTabs {
  main: Sheet;
  statuses?: Sheet;
  categories?: Sheet;
  settings?: Sheet;
}

/** The tab named "Tracker" in any case, else the first one; a side tab is never the main one. */
export function findTabs(wb: Workbook): TrackerTabs {
  const named = (title: string, not?: Sheet) =>
    wb.sheets.find((s) => s !== not && fold(s.title) === fold(title));
  const main = named(MAIN_TITLE) ?? wb.sheets[0];
  if (main === undefined) throw fileProblem("unreadable");
  const tabs: TrackerTabs = { main };
  for (const tab of Object.keys(SIDE_TITLES) as SideTab[]) {
    const found = named(SIDE_TITLES[tab], main);
    if (found) tabs[tab] = found;
  }
  return tabs;
}

/** The Categories tab, its colours read from the fills of column B. */
export function categoriesOf(sheet: Sheet | undefined): Cell[][] {
  if (sheet === undefined) return [];
  return sheet.values().map((row, i) => {
    if (i === 0 || row.length === 0) return row;
    const next = [...row];
    while (next.length < 2) next.push(null);
    next[1] = sheet.fillOf(i + 1, 1) ?? "";
    return next;
  });
}

/** The text Excel shows for the number and yes/no cells of the user's own columns (board HLD §8.3). */
function shownCells(main: Sheet, values: Cell[][]): Map<string, string> {
  const shown = new Map<string, string>();
  for (const key of typedCells(values).keys()) {
    const [r = 0, c = 0] = key.split(":").map(Number);
    const v = values[r]?.[c];
    shown.set(
      key,
      typeof v === "number"
        ? formatNumber(v, main.formatOf(r + 1, c))
        : String(v).toUpperCase(),
    );
  }
  return shown;
}

export function documentOf(tabs: TrackerTabs): TrackerDocument {
  const main = tabs.main.values();
  return {
    tables: {
      main,
      statuses: tabs.statuses?.values() ?? [],
      categories: categoriesOf(tabs.categories),
      settings: tabs.settings?.values() ?? [],
    },
    rules: [], // colour rules are layout.ts's
    formulas: tabs.main.formulaCells(),
    typed: shownCells(tabs.main, main),
  };
}

/**
 * What makes the last rows jobs. Below the jobs, a row without a status and a date stays where it is
 * when rows are sorted (tracker/sort.ts), so one with nothing but a Company may be a total.
 */
const JOB_COLUMNS: readonly StandardColumn[] = [
  "Title",
  "Status",
  "Updated on",
];

/** The last job row, 1-based; 1 when there is none (excel LLD §4, Rows). */
export function lastJobRow(main: Cell[][]): number {
  const { columns } = mapHeader(main[0] ?? []);
  const cols = JOB_COLUMNS.map((c) => columns[c]).filter(
    (i): i is number => i !== undefined,
  );
  for (let i = main.length - 1; i > 0; i--)
    if (cols.some((c) => String(main[i]?.[c] ?? "").trim() !== ""))
      return i + 1;
  return 1;
}
