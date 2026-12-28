import { fold } from "@/tracker/keys";
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { DETAILS_TITLE } from "@/tracker/details";
import type { Cell, TrackerTables } from "@/tracker/parse";

export const MAIN_TITLE = "Tracker";
export const STATUSES_TITLE = "Statuses";
export const SETTINGS_TITLE = "Settings";

export interface SheetProperties {
  sheetId: number;
  title: string;
  gridProperties?: {
    rowCount?: number;
    columnCount?: number;
    /** Left out by the API when nothing is frozen. */
    frozenRowCount?: number;
  };
}

export interface ValueRange {
  range?: string;
  values?: Cell[][];
}

export interface BatchGetResponse {
  valueRanges?: ValueRange[];
}

const same = (a: string, b: string): boolean => fold(a) === fold(b);

/** The sheet named `Tracker` (any case), else the first sheet. */
export function pickMainSheet<T extends { properties: SheetProperties }>(
  sheets: readonly T[],
): T | undefined {
  return sheets.find((s) => same(s.properties.title, MAIN_TITLE)) ?? sheets[0];
}

/** Finds a tab by title, ignoring case and surrounding spaces. */
export function findSheet<T extends { properties: SheetProperties }>(
  sheets: readonly T[],
  title: string,
): T | undefined {
  return sheets.find((s) => same(s.properties.title, title));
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
 * `Statuses`, `Settings`, `Categories` and `My details` are recognized by title and left out when absent.
 */
export function tablesFromBatchGet(
  resp: BatchGetResponse,
): TrackerTables & { details?: Cell[][] } {
  const [main, ...rest] = resp.valueRanges ?? [];
  const tables: ReturnType<typeof tablesFromBatchGet> = {
    main: main?.values ?? [],
  };
  for (const vr of rest) {
    const title = rangeTitle(vr.range ?? "");
    if (same(title, STATUSES_TITLE)) tables.statuses = vr.values ?? [];
    else if (same(title, SETTINGS_TITLE)) tables.settings = vr.values ?? [];
    else if (same(title, CATEGORIES_TITLE)) tables.categories = vr.values ?? [];
    else if (same(title, DETAILS_TITLE)) tables.details = vr.values ?? [];
  }
  return tables;
}
