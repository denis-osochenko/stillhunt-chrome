import { CATEGORIES_TITLE } from "@/tracker/categories";
import type { Cell, TrackerTables } from "@/tracker/parse";
import {
  findTab,
  pickMain,
  sameTitle as same,
  SETTINGS_TITLE,
  STATUSES_TITLE,
} from "../ops/tabs";

export interface SheetProperties {
  sheetId: number;
  title: string;
  gridProperties?: { rowCount?: number; columnCount?: number };
}

export interface ValueRange {
  range?: string;
  values?: Cell[][];
}

export interface BatchGetResponse {
  valueRanges?: ValueRange[];
}

const byProperties = <T extends { properties: SheetProperties }>(
  sheets: readonly T[],
  pick: (tabs: readonly SheetProperties[]) => SheetProperties | undefined,
): T | undefined => {
  const found = pick(sheets.map((s) => s.properties));
  return sheets.find((s) => s.properties === found);
};

/** The sheet named `Tracker` (any case), else the first sheet. */
export function pickMainSheet<T extends { properties: SheetProperties }>(
  sheets: readonly T[],
): T | undefined {
  return byProperties(sheets, pickMain);
}

/** Finds a tab by title, ignoring case and surrounding spaces. */
export function findSheet<T extends { properties: SheetProperties }>(
  sheets: readonly T[],
  title: string,
): T | undefined {
  return byProperties(sheets, (tabs) => findTab(tabs, title));
}

/** A1 sheet reference: always quoted, `'` doubled. */
export function quoteTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

/** Sheet title from an A1 range such as `'Bob''s Jobs!'!A1:Z9`, `'Tracker'` or `Tracker!A1`. */
export function rangeTitle(range: string): string {
  if (!range.startsWith("'")) {
    const bang = range.indexOf("!");
    return bang < 0 ? range : range.slice(0, bang);
  }
  let title = "";
  for (let i = 1; i < range.length; i++) {
    const ch = range[i] as string;
    if (ch !== "'") title += ch;
    else if (range[i + 1] === "'") {
      title += "'";
      i++;
    } else break;
  }
  return title;
}

/**
 * values:batchGet response → tables. The main tab is always the first range;
 * `Statuses`, `Settings` and `Categories` are recognized by title and left out when absent.
 */
export function tablesFromBatchGet(resp: BatchGetResponse): TrackerTables {
  const [main, ...rest] = resp.valueRanges ?? [];
  const tables: TrackerTables = { main: main?.values ?? [] };
  for (const vr of rest) {
    const title = rangeTitle(vr.range ?? "");
    if (same(title, STATUSES_TITLE)) tables.statuses = vr.values ?? [];
    else if (same(title, SETTINGS_TITLE)) tables.settings = vr.values ?? [];
    else if (same(title, CATEGORIES_TITLE)) tables.categories = vr.values ?? [];
  }
  return tables;
}
