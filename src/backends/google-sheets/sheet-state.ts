import { CATEGORIES_TITLE, rgbToHex } from "@/tracker/categories";
import { DETAILS_TITLE } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";
import { typedCells } from "../ops/formula-cells";
import type { TrackerDocument } from "../ops/table-ops";
import type { SheetsClient } from "./client";
import {
  CATEGORY_FILL_FIELDS,
  META_FIELDS,
  ROW_CELLS_FIELDS,
  type CategoryFillsResponse,
  type Metadata,
  type RowCellsResponse,
} from "./api-types";
import {
  findSheet,
  pickMainSheet,
  quoteTitle,
  SETTINGS_TITLE,
  STATUSES_TITLE,
  tablesFromBatchGet,
  type BatchGetResponse,
  type SheetProperties,
  type ValueRange,
} from "./mapping";

export type SideTab = "statuses" | "settings" | "categories";

export const SIDE_TITLES: Record<SideTab, string> = {
  statuses: STATUSES_TITLE,
  settings: SETTINGS_TITLE,
  categories: CATEGORIES_TITLE,
};

/** A batchUpdate the API refused (Unknown); `retryStale` may run the write once more. */
class WriteRejected extends TrackerError {
  constructor(message: string, status: number | undefined) {
    super("Unknown", message, undefined, status);
  }
}

/** The My details tab as read for a change; `tab` and `table` are absent when there is none. */
export interface DetailsState {
  tab?: SheetProperties;
  table?: Cell[][];
  sheetIds: Set<number>;
}

/** One fresh read of the spreadsheet: tab ids plus the three tables. */
export interface State {
  main: SheetProperties;
  tabs: Partial<Record<SideTab, SheetProperties>>;
  /** Set when the read asked for details and the tab exists. */
  detailsTab?: SheetProperties;
  sheetIds: Set<number>;
  doc: TrackerDocument;
  /** Categories seed already queued in this batch. */
  categoriesSeeded?: boolean;
}

/** The My details tab; a main tab with that title is the job table (my-details HLD §13.6). */
function findDetailsTab(meta: Metadata): SheetProperties | undefined {
  const sheets = meta.sheets ?? [];
  const tab = findSheet(sheets, DETAILS_TITLE)?.properties;
  return tab?.sheetId === pickMainSheet(sheets)?.properties.sheetId
    ? undefined
    : tab;
}

const sheetIdsOf = (meta: Metadata): Set<number> =>
  new Set((meta.sheets ?? []).map((s) => s.properties.sheetId));

const isTyped = (c: Cell | undefined): boolean =>
  typeof c === "number" || typeof c === "boolean";

export const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** The spreadsheet's API path, client and metadata cache: reads and writes go through here. */
export class SheetSession {
  private meta: Metadata | undefined;

  constructor(
    readonly client: SheetsClient,
    private readonly spreadsheetId: string,
  ) {}

  get path(): string {
    return `spreadsheets/${encodeURIComponent(this.spreadsheetId)}`;
  }

  private async metadata(fresh: boolean): Promise<Metadata> {
    if (fresh || this.meta === undefined) {
      this.meta = await this.client.get<Metadata>(this.path, {
        fields: META_FIELDS,
      });
    }
    return this.meta;
  }

  /** Whether the metadata in hand will do; without a My details tab in it, one the user added since would be missed (my-details HLD §6). */
  private hasMeta(details: boolean): boolean {
    return (
      this.meta !== undefined &&
      (!details || findDetailsTab(this.meta) !== undefined)
    );
  }

  /**
   * Metadata (cached unless `freshMeta`) plus one values:batchGet of all tabs that exist.
   * With `formulas`, a FORMULA-render read of the main tab runs in parallel and fills `doc.formulas` (board HLD §8.3).
   * A failed formula read leaves the set empty, except with "strict" (writes): then the error fails the read, so no write can overwrite a formula.
   * With `typed`, user-column cells holding a number or boolean fill `doc.typed` with the text the sheet shows, read once more (FORMATTED_VALUE) only when such cells exist; a failed read falls back to the raw text (board HLD §8.3).
   * With `typed: "marks"`, `doc.typed` marks those cells with their raw text and the shown text is not read: a write needs only the marks.
   * With `details`, the My details tab rides in the batchGet and fills `detailsTab` and `doc.details` (my-details HLD §6).
   */
  async read(
    freshMeta = false,
    opts: {
      formulas?: boolean | "strict";
      typed?: boolean | "marks";
      details?: boolean;
    } = {},
  ): Promise<State> {
    const cached = !freshMeta && this.hasMeta(opts.details === true);
    const meta = await this.metadata(!cached);
    const sheets = meta.sheets ?? [];
    const main = pickMainSheet(sheets)?.properties;
    if (main === undefined)
      throw new TrackerError("SchemaInvalid", "The spreadsheet has no sheets.");
    const tabs: State["tabs"] = {};
    const statuses = findSheet(sheets, STATUSES_TITLE)?.properties;
    const settings = findSheet(sheets, SETTINGS_TITLE)?.properties;
    if (statuses && statuses.sheetId !== main.sheetId) tabs.statuses = statuses;
    const categories = findSheet(sheets, CATEGORIES_TITLE)?.properties;
    if (settings && settings.sheetId !== main.sheetId) tabs.settings = settings;
    if (categories && categories.sheetId !== main.sheetId)
      tabs.categories = categories;
    const detailsTab = opts.details ? findDetailsTab(meta) : undefined;
    const ranges = [
      main,
      tabs.statuses,
      tabs.settings,
      tabs.categories,
      detailsTab,
    ]
      .filter((s): s is SheetProperties => s !== undefined)
      .map((s) => quoteTitle(s.title));
    let resp: BatchGetResponse;
    let formulas: Set<string> | undefined;
    try {
      [resp, formulas] = await Promise.all([
        this.client.get<BatchGetResponse>(`${this.path}/values:batchGet`, {
          ranges,
          valueRenderOption: "UNFORMATTED_VALUE",
          dateTimeRenderOption: "SERIAL_NUMBER",
        }),
        opts.formulas
          ? this.readFormulas(main, opts.formulas === "strict")
          : undefined,
      ]);
    } catch (e) {
      // A tab renamed or deleted since the metadata was cached: refresh once.
      if (cached && e instanceof TrackerError && e.code === "Unknown")
        return this.read(true, opts);
      throw e;
    }
    const t = tablesFromBatchGet(resp);
    const typed = opts.typed ? typedCells(t.main) : undefined;
    if (typed && typed.size > 0 && opts.typed !== "marks")
      await this.readShown(main, typed);
    const categoryTable = t.categories ?? [];
    if (tabs.categories !== undefined)
      await this.applyCategoryFills(tabs.categories, categoryTable);
    const details =
      detailsTab && (await this.detailTexts(detailsTab, t.details ?? []));
    return {
      main,
      tabs,
      ...(detailsTab ? { detailsTab } : {}),
      sheetIds: sheetIdsOf(meta),
      doc: {
        tables: {
          main: t.main,
          statuses: t.statuses ?? [],
          settings: t.settings ?? [],
          categories: categoryTable,
        },
        rules: [],
        ...(formulas ? { formulas } : {}),
        ...(typed && typed.size > 0 ? { typed } : {}),
        ...(details ? { details } : {}),
      },
    };
  }

  /**
   * The My details tab alone, for a change to it (my-details HLD §6). The metadata is always read fresh: the
   * tab is read by title and written by sheet id, and a cached id can belong to a tab renamed since.
   */
  async readDetails(): Promise<DetailsState> {
    const meta = await this.metadata(true);
    const sheetIds = sheetIdsOf(meta);
    const tab = findDetailsTab(meta);
    if (tab === undefined) return { sheetIds };
    const table = await this.readValues(tab, "UNFORMATTED_VALUE");
    return { tab, table: await this.detailTexts(tab, table), sheetIds };
  }

  /** One row (1-based) as Google stores it, column A first; what `readDetails` returns has only the texts. */
  async readRowCells(
    tab: SheetProperties,
    row: number,
  ): Promise<Array<Record<string, unknown>>> {
    const resp = await this.client.get<RowCellsResponse>(this.path, {
      ranges: `${quoteTitle(tab.title)}!${row}:${row}`,
      fields: ROW_CELLS_FIELDS,
    });
    return resp.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values ?? [];
  }

  private async readValues(
    tab: SheetProperties,
    valueRenderOption: "UNFORMATTED_VALUE" | "FORMATTED_VALUE" | "FORMULA",
  ): Promise<Cell[][]> {
    const resp = await this.client.get<ValueRange>(
      `${this.path}/values/${encodeURIComponent(quoteTitle(tab.title))}`,
      { valueRenderOption },
    );
    return resp.values ?? [];
  }

  /**
   * `table` with every number and boolean as the text the sheet shows, read once more only when there is one;
   * a failed request gives the raw value as text (my-details HLD §6).
   */
  private async detailTexts(
    tab: SheetProperties,
    table: Cell[][],
  ): Promise<Cell[][]> {
    if (!table.some((row) => row.some(isTyped))) return table;
    let shown: Cell[][] = [];
    try {
      shown = await this.readValues(tab, "FORMATTED_VALUE");
    } catch (e) {
      console.warn("Could not read the displayed values of My details", e);
    }
    return table.map((row, r) =>
      row.map((c, i) => (isTyped(c) ? String(shown[r]?.[i] ?? c) : c)),
    );
  }

  /** Replaces the raw text of `typed` with what the main tab shows; a failed request keeps the raw text (board HLD §8.3). */
  private async readShown(
    main: SheetProperties,
    typed: Map<string, string>,
  ): Promise<void> {
    try {
      const values = await this.readValues(main, "FORMATTED_VALUE");
      for (const key of typed.keys()) {
        const [r, c] = key.split(":").map(Number);
        const shown = values[r as number]?.[c as number];
        if (shown !== undefined && shown !== null)
          typed.set(key, String(shown));
      }
    } catch (e) {
      console.warn("Could not read the sheet's displayed values", e);
    }
  }

  /** "row:col" of the main tab's formula cells; a failed request leaves the set empty (board HLD §8.3). */
  private async readFormulas(
    main: SheetProperties,
    strict: boolean,
  ): Promise<Set<string>> {
    const found = new Set<string>();
    try {
      const values = await this.readValues(main, "FORMULA");
      values.forEach((row, r) =>
        row.forEach((cell, c) => {
          if (typeof cell === "string" && cell.startsWith("="))
            found.add(`${r}:${c}`);
        }),
      );
    } catch (e) {
      if (strict) throw e;
      console.warn("Could not read the sheet formulas", e);
      found.clear();
    }
    return found;
  }

  /**
   * Replaces column B (rows 2..) of the in-memory Categories table with the
   * hex of each Color cell's fill; the cell text is never used or written back.
   */
  private async applyCategoryFills(
    tab: SheetProperties,
    table: Cell[][],
  ): Promise<void> {
    const resp = await this.client.get<CategoryFillsResponse>(this.path, {
      ranges: `${quoteTitle(tab.title)}!B2:B`,
      fields: CATEGORY_FILL_FIELDS,
    });
    const fills = resp.sheets?.[0]?.data?.[0]?.rowData ?? [];
    for (let i = 1; i < table.length; i++) {
      const row = (table[i] ??= []);
      while (row.length < 2) row.push(null);
      row[1] =
        rgbToHex(fills[i - 1]?.values?.[0]?.effectiveFormat?.backgroundColor) ??
        "";
    }
  }

  async batchUpdate(requests: object[], structural = false): Promise<void> {
    if (requests.length === 0) return;
    try {
      await this.client.post(`${this.path}:batchUpdate`, { requests });
    } catch (e) {
      if (e instanceof TrackerError && e.code === "Unknown")
        throw new WriteRejected(e.message, e.status);
      throw e;
    }
    if (structural) this.meta = undefined;
  }

  /**
   * Runs a write; if the batchUpdate is rejected (400, e.g. "No grid with id"
   * after a tab was deleted and recreated) while the metadata came from cache,
   * drops the cache and runs the whole write once more on a fresh read.
   */
  async retryStale<T>(op: () => Promise<T>): Promise<T> {
    const cached = this.meta !== undefined;
    try {
      return await op();
    } catch (e) {
      // Only a 400 can mean a stale sheetId; a 403 or other refusal will not change.
      if (!cached || !(e instanceof WriteRejected) || e.status !== 400) throw e;
      this.meta = undefined;
      return op();
    }
  }
}
